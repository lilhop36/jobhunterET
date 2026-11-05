import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ApplicationsService, ApplicationStage } from '../applications/applications.service';
import { resolveSubmissionChannel } from '../submissions/submission-channel';
import {
  ApplicationEventKind,
  CANDIDATE_RECORDABLE_KINDS,
  EMPLOYER_RESPONSE_KINDS,
  STAGE_FOR_EVENT,
  defaultEventTitle,
  deriveLifecycleStage,
  mayAdvanceStage,
} from './tracking.types';
import {
  AttachEvidenceDto,
  ConfirmWithdrawalDto,
  CreateFollowUpDto,
  CreateInterviewDto,
  RecordEventDto,
  UpdateInterviewDto,
} from './dto/tracking.dto';
import { decodeCursor, encodeCursor, keysetAfter, pageFrom, parseLimit } from '../../common/utils/keyset';

const DAY_MS = 86_400_000;
const FOLLOW_UP_STATUSES = ['OPEN', 'DONE', 'CANCELLED'] as const;
const FOLLOW_UP_DEFAULT_LIMIT = 50;
const FOLLOW_UP_MAX_LIMIT = 100;

type FollowUpStatus = (typeof FOLLOW_UP_STATUSES)[number];

/**
 * Candidate-controlled application tracking (Phase 10).
 *
 * The one rule this service exists to enforce: JobPilot records what the
 * candidate tells it. It never invents an employer response, an interview, an
 * offer or a rejection, and an imported proposal stays UNCONFIRMED — unable to
 * move the pipeline or count as an outcome — until the candidate confirms it.
 *
 * Withdrawal is deliberately a prepare-then-confirm flow rather than a status
 * flip: JobPilot cannot withdraw an application, so the candidate must actually
 * send it and then record that they did.
 */
@Injectable()
export class TrackingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly applications: ApplicationsService,
  ) {}

  // ── read ─────────────────────────────────────────────────────────────

  /** The full tracking view for one vacancy. */
  async view(userId: string, jobId: string) {
    await this.requireJob(jobId);

    const [application, events, interviews, followUps, evidence, submission, draft] =
      await Promise.all([
        this.prisma.application.findUnique({
          where: { userId_jobId: { userId, jobId } },
          include: { transitions: { orderBy: { transitionedAt: 'asc' } } },
        }),
        this.prisma.applicationEvent.findMany({
          where: { userId, jobId },
          orderBy: { occurredAt: 'desc' },
        }),
        this.prisma.interview.findMany({
          where: { userId, jobId },
          orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'asc' }],
        }),
        this.prisma.applicationFollowUp.findMany({
          where: { userId, jobId },
          orderBy: { dueAt: 'asc' },
        }),
        this.prisma.applicationEvidence.findMany({
          where: { userId, jobId },
          orderBy: { createdAt: 'desc' },
        }),
        this.prisma.applicationSubmission.findUnique({
          where: { userId_jobId: { userId, jobId } },
        }),
        this.prisma.applicationDraft.findUnique({
          where: { userId_jobId: { userId, jobId } },
          include: {
            approvals: { orderBy: { createdAt: 'desc' }, take: 1 },
            revisions: { orderBy: { version: 'desc' }, take: 1 },
          },
        }),
      ]);

    const timeline = [
      ...events.map((row) => this.eventView(row)),
      ...(this.submissionEntry(submission) ? [this.submissionEntry(submission)!] : []),
    ].sort((a, b) => +new Date(b.occurredAt) - +new Date(a.occurredAt));

    const lifecycle = deriveLifecycleStage(application, draft, submission);

    // A candidate can approve and submit a draft without ever touching the
    // pipeline board, so the durable Application row may not exist yet. A
    // confirmed submission still means the application was applied: report
    // APPLIED (not DISCOVERED) and expose the normal review transitions.
    const durableStage = (application?.stage as ApplicationStage | undefined) ?? null;
    const stage: ApplicationStage =
      durableStage && durableStage !== 'DISCOVERED'
        ? durableStage
        : submission?.status === 'SUBMITTED'
          ? 'APPLIED'
          : (durableStage ?? 'DISCOVERED');

    return {
      jobId,
      stage,
      stageSince:
        application?.stageSince ??
        (application ? null : submission?.confirmedAt ?? null),
      allowedTransitions: this.applications.allowedTransitions(stage),
      lifecycle,
      timeline,
      stageHistory: (application?.transitions ?? []).map((t) => ({
        id: t.id,
        fromStage: t.fromStage,
        toStage: t.toStage,
        transitionedAt: t.transitionedAt,
        source: 'SYSTEM',
        confidence: 'CONFIRMED',
      })),
      interviews: interviews.map((row) => this.interviewView(row)),
      followUps: followUps.map((row) => this.followUpView(row)),
      evidence: evidence.map((row) => this.evidenceView(row)),
      submission: this.submissionEntry(submission),
      unconfirmed: timeline.filter((e) => e.confidence === 'UNCONFIRMED'),
    };
  }

  /**
   * Paginated follow-ups across every application (MCP Phase 11.4).
   *
   * Order is `dueAt ASC, id ASC`; the cursor is the last row's `(dueAt, id)`.
   * `limit + 1` rows are fetched to detect a next page without an offset scan.
   * Ownership is never taken from the request: `userId` comes from the JWT.
   */
  async listFollowUps(
    userId: string,
    query: { status?: string; limit?: string; cursor?: string } = {},
  ) {
    const status = (query.status ?? 'OPEN').toUpperCase();
    if (!FOLLOW_UP_STATUSES.includes(status as FollowUpStatus)) {
      throw new BadRequestException(
        `status must be one of ${FOLLOW_UP_STATUSES.join(', ')}`,
      );
    }

    const limit = parseLimit(query.limit, FOLLOW_UP_DEFAULT_LIMIT, FOLLOW_UP_MAX_LIMIT);

    const where: Record<string, unknown> = { userId, status };
    if (query.cursor) {
      const cursor = decodeCursor(query.cursor);
      const dueAt = cursor?.['dueAt'];
      const id = cursor?.['id'];
      if (!cursor || !dueAt || !id || Number.isNaN(Date.parse(dueAt))) {
        throw new BadRequestException('Invalid cursor');
      }
      where['AND'] = [keysetAfter('dueAt', dueAt, id, 'asc')];
    }

    const rows = await this.prisma.applicationFollowUp.findMany({
      where,
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      include: { job: { select: { id: true, title: true, company: true } } },
    });

    const { items, nextCursor } = pageFrom(rows, limit, (last: any) =>
      encodeCursor({ dueAt: last.dueAt.toISOString(), id: last.id }),
    );

    return {
      items: items.map((row: any) => ({
        ...this.followUpView(row),
        job: {
          id: row.job.id,
          title: row.job.title,
          company: row.job.company,
        },
      })),
      nextCursor,
      hasMore: nextCursor !== null,
    };
  }

  /** Dashboard + analytics across every tracked application. */
  async overview(userId: string) {
    const [apps, submissions, events, interviews, followUps] = await Promise.all([
      this.prisma.application.findMany({ where: { userId } }),
      this.prisma.applicationSubmission.findMany({ where: { userId } }),
      this.prisma.applicationEvent.findMany({ where: { userId } }),
      this.prisma.interview.findMany({ where: { userId } }),
      this.prisma.applicationFollowUp.findMany({ where: { userId } }),
    ]);

    const appliedJobs = new Set<string>();
    for (const a of apps) {
      if (a.stage !== 'DISCOVERED' && a.stage !== 'SAVED') appliedJobs.add(a.jobId);
    }
    for (const s of submissions) {
      if (s.status === 'SUBMITTED') appliedJobs.add(s.jobId);
    }
    const applied = appliedJobs.size;

    // Only CONFIRMED events count. An UNCONFIRMED import is not evidence that
    // anything happened, so it can never inflate a rate.
    const confirmed = events.filter((e) => e.confidence === 'CONFIRMED');
    const respondedJobs = new Set(
      confirmed
        .filter((e) => EMPLOYER_RESPONSE_KINDS.includes(e.kind as ApplicationEventKind))
        .map((e) => e.jobId),
    );

    const interviewedJobs = new Set(
      apps.filter((a) => a.stage === 'INTERVIEW' || a.stage === 'OFFER').map((a) => a.jobId),
    );
    for (const i of interviews) {
      if (i.confidence === 'CONFIRMED') interviewedJobs.add(i.jobId);
    }

    const offers = apps.filter((a) => a.stage === 'OFFER').length;
    const rejected = apps.filter((a) => a.stage === 'REJECTED').length;
    const withdrawn = apps.filter((a) => a.stage === 'WITHDRAWN').length;
    const outcomes = offers + rejected + withdrawn;

    const stageCounts: Record<string, number> = {};
    for (const a of apps) stageCounts[a.stage] = (stageCounts[a.stage] ?? 0) + 1;

    const now = Date.now();
    const upcomingInterviews = interviews
      .filter(
        (i) =>
          i.confidence === 'CONFIRMED' &&
          i.scheduledAt &&
          i.scheduledAt.getTime() >= now &&
          !['CANCELLED', 'COMPLETED', 'NO_SHOW'].includes(i.status),
      )
      .sort((a, b) => +a.scheduledAt! - +b.scheduledAt!)
      .slice(0, 10)
      .map((row) => this.interviewView(row));

    const openFollowUps = followUps.filter((f) => f.status === 'OPEN');
    const dueFollowUps = openFollowUps
      .filter((f) => f.dueAt.getTime() <= now + DAY_MS)
      .sort((a, b) => +a.dueAt - +b.dueAt)
      .map((row) => this.followUpView(row));

    const unconfirmedCount = events.filter((e) => e.confidence === 'UNCONFIRMED').length;

    return {
      applied,
      analytics: {
        submitted: applied,
        responded: respondedJobs.size,
        interviewed: interviewedJobs.size,
        offers,
        rejected,
        withdrawn,
        outcomes,
        responseRate: ratio(respondedJobs.size, applied),
        interviewRate: ratio(interviewedJobs.size, applied),
        offerRate: ratio(offers, applied),
        outcomeRate: ratio(outcomes, applied),
      },
      stageCounts,
      upcomingInterviews,
      openFollowUps: openFollowUps.length,
      dueFollowUps,
      unconfirmedCount,
    };
  }

  /** Imported proposals awaiting the candidate's review (future integrations). */
  async listUnconfirmed(userId: string) {
    const rows = await this.prisma.applicationEvent.findMany({
      where: { userId, confidence: 'UNCONFIRMED' },
      orderBy: { occurredAt: 'desc' },
    });
    return rows.map((row) => this.eventView(row));
  }

  // ── candidate-recorded timeline ──────────────────────────────────────

  /** Record an employer response, assessment, offer, rejection, or note. */
  async recordEvent(userId: string, jobId: string, dto: RecordEventDto) {
    await this.requireJob(jobId);
    if (!CANDIDATE_RECORDABLE_KINDS.includes(dto.kind as ApplicationEventKind)) {
      throw new BadRequestException(`Unsupported event kind: ${dto.kind}`);
    }

    const kind = dto.kind as ApplicationEventKind;
    const target = STAGE_FOR_EVENT[kind];
    let stage: string | null = null;
    let applicationId: string | null = null;

    if (target && dto.advanceStage !== false) {
      const result = await this.advanceTo(userId, jobId, target);
      stage = result.stage;
      applicationId = result.applicationId;
    } else {
      const app = await this.findApplication(userId, jobId);
      applicationId = app?.id ?? null;
    }

    const occurredAt = dto.occurredAt ? new Date(dto.occurredAt) : new Date();
    if (Number.isNaN(occurredAt.getTime())) {
      throw new BadRequestException('occurredAt is not a valid date');
    }

    const detail: Record<string, unknown> = {};
    if (dto.direction) detail.direction = dto.direction;
    if (dto.channel) detail.channel = dto.channel;
    if (dto.subject) detail.subject = dto.subject;
    if (dto.body) detail.body = dto.body;
    if (dto.from) detail.from = dto.from;

    const row = await this.prisma.applicationEvent.create({
      data: {
        userId,
        jobId,
        applicationId,
        kind,
        stage,
        title: dto.title ?? defaultEventTitle(kind),
        detail: JSON.stringify(detail),
        source: 'CANDIDATE',
        confidence: 'CONFIRMED',
        occurredAt,
        confirmedAt: new Date(),
        evidenceId: dto.evidenceId ?? null,
      },
    });
    return this.eventView(row);
  }

  /**
   * The record of a confirmed submission, surfaced on the timeline. This is a
   * fact JobPilot itself observed (the candidate confirmed they sent it), so it
   * is CONFIRMED — but it is not an employer response.
   */
  private submissionEntry(submission: any) {
    if (!submission || submission.status !== 'SUBMITTED') return null;
    const receipt = submission.receipt ? this.prisma.parseJson(submission.receipt) : null;
    return {
      id: `submission:${submission.id}`,
      kind: 'SUBMITTED' as ApplicationEventKind,
      title: 'Application submitted',
      detail: {
        reference: receipt?.reference ?? null,
        mode: submission.mode,
        channel: submission.channel,
      },
      source: submission.mode === 'AUTOMATED' ? 'SYSTEM' : 'CANDIDATE',
      confidence: 'CONFIRMED' as const,
      stage: null,
      evidenceId: null,
      occurredAt: submission.confirmedAt ?? submission.submittedAt ?? submission.createdAt,
      system: true,
    };
  }

  // ── interviews ───────────────────────────────────────────────────────

  async addInterview(userId: string, jobId: string, dto: CreateInterviewDto) {
    await this.requireJob(jobId);

    let stage: string | null = null;
    if (dto.advanceStage !== false) {
      const result = await this.advanceTo(userId, jobId, 'INTERVIEW');
      stage = result.stage;
    }
    const app = await this.findApplication(userId, jobId);

    const row = await this.prisma.interview.create({
      data: {
        userId,
        jobId,
        applicationId: app?.id ?? null,
        round: dto.round ?? 1,
        kind: dto.kind,
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null,
        durationMins: dto.durationMins ?? null,
        timezone: dto.timezone ?? null,
        location: dto.location ?? null,
        meetingUrl: dto.meetingUrl ?? null,
        interviewer: dto.interviewer ?? null,
        // A candidate-entered interview is confirmed by definition; `status`
        // tracks the interview's own lifecycle (proposed → confirmed → done).
        status: dto.status ?? 'CONFIRMED',
        notes: dto.notes ?? null,
        source: 'CANDIDATE',
        confidence: 'CONFIRMED',
        confirmedAt: new Date(),
      },
    });

    await this.prisma.applicationEvent.create({
      data: {
        userId,
        jobId,
        applicationId: app?.id ?? null,
        kind: 'INTERVIEW_INVITE',
        stage,
        title: `Interview round ${row.round}`,
        detail: JSON.stringify({
          interviewId: row.id,
          kind: row.kind,
          scheduledAt: row.scheduledAt,
          location: row.location,
          meetingUrl: row.meetingUrl,
        }),
        source: 'CANDIDATE',
        confidence: 'CONFIRMED',
        confirmedAt: new Date(),
      },
    });

    return this.interviewView(row);
  }

  async updateInterview(userId: string, interviewId: string, dto: UpdateInterviewDto) {
    const existing = await this.prisma.interview.findFirst({
      where: { id: interviewId, userId },
    });
    if (!existing) throw new NotFoundException('Interview not found.');

    const data: Record<string, unknown> = {};
    if (dto.scheduledAt !== undefined) data.scheduledAt = new Date(dto.scheduledAt);
    if (dto.durationMins !== undefined) data.durationMins = dto.durationMins;
    if (dto.timezone !== undefined) data.timezone = dto.timezone;
    if (dto.location !== undefined) data.location = dto.location;
    if (dto.meetingUrl !== undefined) data.meetingUrl = dto.meetingUrl;
    if (dto.interviewer !== undefined) data.interviewer = dto.interviewer;
    if (dto.status !== undefined) data.status = dto.status;
    if (dto.outcome !== undefined) data.outcome = dto.outcome;
    if (dto.notes !== undefined) data.notes = dto.notes;

    const row = await this.prisma.interview.update({ where: { id: existing.id }, data });
    return this.interviewView(row);
  }

  async removeInterview(userId: string, interviewId: string) {
    const existing = await this.prisma.interview.findFirst({
      where: { id: interviewId, userId },
    });
    if (!existing) throw new NotFoundException('Interview not found.');
    await this.prisma.interview.delete({ where: { id: existing.id } });
    return { removed: true };
  }

  // ── follow-ups ───────────────────────────────────────────────────────

  async addFollowUp(userId: string, jobId: string, dto: CreateFollowUpDto) {
    await this.requireJob(jobId);
    const dueAt = new Date(dto.dueAt);
    if (Number.isNaN(dueAt.getTime())) {
      throw new BadRequestException('dueAt is not a valid date');
    }
    const app = await this.findApplication(userId, jobId);

    const row = await this.prisma.applicationFollowUp.create({
      data: {
        userId,
        jobId,
        applicationId: app?.id ?? null,
        kind: dto.kind ?? 'FOLLOW_UP',
        title: dto.title ?? null,
        note: dto.note ?? null,
        dueAt,
        status: 'OPEN',
        source: 'CANDIDATE',
      },
    });

    await this.prisma.applicationEvent.create({
      data: {
        userId,
        jobId,
        applicationId: app?.id ?? null,
        kind: 'FOLLOW_UP',
        title: dto.title ?? 'Follow-up scheduled',
        detail: JSON.stringify({ followUpId: row.id, dueAt, kind: row.kind }),
        source: 'CANDIDATE',
        confidence: 'CONFIRMED',
        confirmedAt: new Date(),
      },
    });

    return this.followUpView(row);
  }

  async completeFollowUp(userId: string, followUpId: string) {
    const existing = await this.prisma.applicationFollowUp.findFirst({
      where: { id: followUpId, userId },
    });
    if (!existing) throw new NotFoundException('Follow-up not found.');
    if (existing.status !== 'OPEN') {
      throw new ConflictException('This follow-up is no longer open.');
    }
    const row = await this.prisma.applicationFollowUp.update({
      where: { id: existing.id },
      data: { status: 'DONE', completedAt: new Date() },
    });
    return this.followUpView(row);
  }

  async cancelFollowUp(userId: string, followUpId: string) {
    const existing = await this.prisma.applicationFollowUp.findFirst({
      where: { id: followUpId, userId },
    });
    if (!existing) throw new NotFoundException('Follow-up not found.');
    const row = await this.prisma.applicationFollowUp.update({
      where: { id: existing.id },
      data: { status: 'CANCELLED', completedAt: new Date() },
    });
    return this.followUpView(row);
  }

  // ── evidence ─────────────────────────────────────────────────────────

  async attachEvidence(userId: string, jobId: string, dto: AttachEvidenceDto) {
    await this.requireJob(jobId);
    if (!dto.fileId && !dto.externalUrl && !dto.note) {
      throw new BadRequestException('Attach a file, a link, or a note.');
    }
    if (dto.fileId) {
      const file = await this.prisma.cvFile.findFirst({
        where: { id: dto.fileId, userId },
        select: { id: true },
      });
      if (!file) throw new NotFoundException('File not found.');
    }
    const app = await this.findApplication(userId, jobId);

    const row = await this.prisma.applicationEvidence.create({
      data: {
        userId,
        jobId,
        applicationId: app?.id ?? null,
        kind: dto.kind,
        label: dto.label ?? null,
        fileId: dto.fileId ?? null,
        externalUrl: dto.externalUrl ?? null,
        note: dto.note ?? null,
        source: 'CANDIDATE',
        confidence: 'CONFIRMED',
      },
    });

    await this.prisma.applicationEvent.create({
      data: {
        userId,
        jobId,
        applicationId: app?.id ?? null,
        kind: 'EVIDENCE',
        title: dto.label ?? 'Evidence attached',
        detail: JSON.stringify({ evidenceId: row.id, kind: row.kind }),
        source: 'CANDIDATE',
        confidence: 'CONFIRMED',
        confirmedAt: new Date(),
        evidenceId: row.id,
      },
    });

    return this.evidenceView(row);
  }

  async removeEvidence(userId: string, evidenceId: string) {
    const existing = await this.prisma.applicationEvidence.findFirst({
      where: { id: evidenceId, userId },
    });
    if (!existing) throw new NotFoundException('Evidence not found.');
    await this.prisma.applicationEvidence.delete({ where: { id: existing.id } });
    return { removed: true };
  }

  // ── withdrawal (prepare → send yourself → confirm) ───────────────────

  /**
   * Explain how to withdraw and offer a suggested message. Nothing is recorded
   * and no status changes: JobPilot cannot withdraw on the candidate's behalf.
   */
  async prepareWithdrawal(userId: string, jobId: string) {
    const job = await this.prisma.job.findUnique({
      where: { id: jobId },
      select: {
        id: true,
        title: true,
        company: true,
        url: true,
        finalUrl: true,
        applyUrl: true,
        applyEmail: true,
        applyMethod: true,
        source: { select: { type: true, name: true } },
      },
    });
    if (!job) throw new NotFoundException('Job not found.');

    const profile = await this.prisma.candidateProfile.findUnique({
      where: { userId },
      select: { fullName: true },
    });
    const channel = resolveSubmissionChannel(job);
    const name = profile?.fullName?.trim() || '[Your name]';
    const suggestedMessage =
      `Dear Hiring Team,\n\n` +
      `I would like to withdraw my application for the ${job.title} role at ${job.company}. ` +
      `Please disregard my earlier application. Thank you for your time.\n\n` +
      `Sincerely,\n${name}`;

    return {
      jobId,
      title: job.title,
      company: job.company,
      channel,
      canPrepare: channel.type !== 'UNKNOWN',
      suggestedMessage,
      note:
        'JobPilot cannot withdraw an application for you. Send the withdrawal yourself through ' +
        'the official channel, then confirm it here so it is recorded honestly.',
    };
  }

  /**
   * Record a withdrawal the candidate has actually sent. Requires the explicit
   * `sent` attestation; then moves the stage to WITHDRAWN and writes the entry.
   */
  async confirmWithdrawal(userId: string, jobId: string, dto: ConfirmWithdrawalDto) {
    if (dto.sent !== true) {
      throw new BadRequestException(
        'Confirm that you actually sent the withdrawal yourself before it is recorded.',
      );
    }
    await this.requireJob(jobId);
    const result = await this.advanceTo(userId, jobId, 'WITHDRAWN');
    const app = await this.findApplication(userId, jobId);

    const row = await this.prisma.applicationEvent.create({
      data: {
        userId,
        jobId,
        applicationId: app?.id ?? result.applicationId,
        kind: 'WITHDRAWAL',
        stage: 'WITHDRAWN',
        title: 'Application withdrawn by you',
        detail: JSON.stringify({
          note: dto.note ?? null,
          reference: dto.reference ?? null,
          sentByCandidate: true,
        }),
        source: 'CANDIDATE',
        confidence: 'CONFIRMED',
        confirmedAt: new Date(),
      },
    });
    return this.eventView(row);
  }

  // ── confirmation of imported proposals ───────────────────────────────

  /**
   * The candidate reviews an imported (UNCONFIRMED) proposal. Only now may it
   * affect the pipeline. This is the seam a future email integration plugs into;
   * Phase 10 itself never creates such a row.
   */
  async confirmEvent(userId: string, eventId: string) {
    const event = await this.prisma.applicationEvent.findFirst({
      where: { id: eventId, userId },
    });
    if (!event) throw new NotFoundException('Event not found.');
    if (event.confidence === 'CONFIRMED') return this.eventView(event);

    const kind = event.kind as ApplicationEventKind;
    let stage: string | null = event.stage;
    if (mayAdvanceStage(kind, 'CONFIRMED')) {
      const result = await this.advanceTo(userId, event.jobId, STAGE_FOR_EVENT[kind]!);
      stage = result.stage;
    }
    const row = await this.prisma.applicationEvent.update({
      where: { id: event.id },
      data: { confidence: 'CONFIRMED', confirmedAt: new Date(), stage },
    });
    return this.eventView(row);
  }

  /**
   * Reserved for a future, authorized import (e.g. a Gmail integration). It
   * records a proposal as UNCONFIRMED so it can never advance the pipeline until
   * `confirmEvent` is called. Deliberately not exposed by the Phase 10 API.
   */
  async recordImportedEvent(
    userId: string,
    jobId: string,
    input: {
      kind: ApplicationEventKind;
      title?: string;
      detail?: Record<string, unknown>;
      occurredAt?: Date;
      evidenceId?: string;
    },
  ) {
    await this.requireJob(jobId);
    const app = await this.findApplication(userId, jobId);
    const row = await this.prisma.applicationEvent.create({
      data: {
        userId,
        jobId,
        applicationId: app?.id ?? null,
        kind: input.kind,
        stage: null,
        title: input.title ?? defaultEventTitle(input.kind),
        detail: JSON.stringify(input.detail ?? {}),
        source: 'INTEGRATION',
        confidence: 'UNCONFIRMED',
        occurredAt: input.occurredAt ?? new Date(),
        confirmedAt: null,
        evidenceId: input.evidenceId ?? null,
      },
    });
    return this.eventView(row);
  }

  // ── internals ────────────────────────────────────────────────────────

  private async requireJob(jobId: string) {
    const job = await this.prisma.job.findUnique({ where: { id: jobId }, select: { id: true } });
    if (!job) throw new NotFoundException('Job not found.');
    return job;
  }

  private async findApplication(userId: string, jobId: string) {
    return this.prisma.application.findUnique({ where: { userId_jobId: { userId, jobId } } });
  }

  /**
   * Move the durable application to `target`, going through APPLIED when needed
   * so the stage graph stays valid. All moves go through ApplicationsService, so
   * the transition history and SSE events stay consistent.
   */
  private async advanceTo(userId: string, jobId: string, target: ApplicationStage) {
    let app = await this.findApplication(userId, jobId);
    let current: ApplicationStage = (app?.stage as ApplicationStage) ?? 'DISCOVERED';

    if (current === target) {
      return { stage: current, advanced: false, applicationId: app?.id ?? null };
    }

    if (!this.applications.allowedTransitions(current).includes(target)) {
      if (!app || current === 'DISCOVERED' || current === 'SAVED') {
        await this.applications.transition(userId, jobId, 'APPLIED');
        app = await this.findApplication(userId, jobId);
        current = (app?.stage as ApplicationStage) ?? 'APPLIED';
      }
      if (current === target) {
        return { stage: current, advanced: false, applicationId: app?.id ?? null };
      }
      if (!this.applications.allowedTransitions(current).includes(target)) {
        throw new ConflictException(
          `Cannot move this application from ${current} to ${target}. Correct its current stage first.`,
        );
      }
    }

    await this.applications.transition(userId, jobId, target);
    app = await this.findApplication(userId, jobId);
    return { stage: target, advanced: true, applicationId: app?.id ?? null };
  }

  private eventView(row: any) {
    return {
      id: row.id,
      kind: row.kind,
      title: row.title ?? defaultEventTitle(row.kind),
      detail: row.detail ? this.prisma.parseJson(row.detail) : {},
      stage: row.stage ?? null,
      source: row.source,
      confidence: row.confidence,
      occurredAt: row.occurredAt,
      recordedAt: row.recordedAt,
      confirmedAt: row.confirmedAt ?? null,
      evidenceId: row.evidenceId ?? null,
      system: !!row.system,
    };
  }

  private interviewView(row: any) {
    return {
      id: row.id,
      jobId: row.jobId,
      round: row.round,
      kind: row.kind,
      scheduledAt: row.scheduledAt ?? null,
      durationMins: row.durationMins ?? null,
      timezone: row.timezone ?? null,
      location: row.location ?? null,
      meetingUrl: row.meetingUrl ?? null,
      interviewer: row.interviewer ?? null,
      status: row.status,
      outcome: row.outcome ?? null,
      notes: row.notes ?? null,
      source: row.source,
      confidence: row.confidence,
      confirmedAt: row.confirmedAt ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private followUpView(row: any) {
    return {
      id: row.id,
      jobId: row.jobId,
      kind: row.kind,
      title: row.title ?? null,
      note: row.note ?? null,
      dueAt: row.dueAt,
      status: row.status,
      completedAt: row.completedAt ?? null,
      source: row.source,
      createdAt: row.createdAt,
    };
  }

  private evidenceView(row: any) {
    return {
      id: row.id,
      jobId: row.jobId,
      kind: row.kind,
      label: row.label ?? null,
      fileId: row.fileId ?? null,
      externalUrl: row.externalUrl ?? null,
      note: row.note ?? null,
      source: row.source,
      confidence: row.confidence,
      createdAt: row.createdAt,
    };
  }
}

function ratio(n: number, d: number): number {
  return d > 0 ? n / d : 0;
}