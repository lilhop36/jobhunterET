import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { TrackingService } from './tracking.service';
import { VALID_TRANSITIONS } from '../applications/applications.service';

/**
 * Phase 10: candidate-controlled application tracking.
 *
 * These tests pin the product rule: JobPilot records what the candidate tells it
 * and never manufactures an employer event. Imported proposals stay UNCONFIRMED
 * and cannot move the pipeline or count in analytics until confirmed.
 */
function makeHarness(opts: any = {}) {
  const state: any = {
    appRow: opts.appRow ?? null,
    events: opts.events ?? [],
    interviews: opts.interviews ?? [],
    followUps: opts.followUps ?? [],
    evidence: opts.evidence ?? [],
    submission: opts.submission ?? null,
    draft: opts.draft ?? null,
    transitions: [],
  };

  const applications: any = {
    allowedTransitions: (stage: string | null) =>
      VALID_TRANSITIONS[(stage ?? 'DISCOVERED') as keyof typeof VALID_TRANSITIONS],
    transition: jest.fn(async (_userId: string, _jobId: string, to: string) => {
      const from = state.appRow?.stage ?? 'DISCOVERED';
      state.appRow = {
        id: 'app-1',
        stage: to,
        stageSince: new Date(),
        version: (state.appRow?.version ?? 0) + 1,
      };
      state.transitions.push({ fromStage: from, toStage: to, transitionedAt: new Date() });
      return state.appRow;
    }),
  };

  const applicationFindUnique = jest.fn(async () =>
    state.appRow ? { ...state.appRow, transitions: state.transitions } : null,
  );

  const prisma: any = {
    parseJson: (v: any) => (typeof v === 'string' ? JSON.parse(v) : v),
    job: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'job-1',
        title: 'Junior Chemist',
        company: 'ACME',
        url: 'https://posting.example/1',
        finalUrl: null,
        applyUrl: 'https://apply.example/1',
        applyEmail: null,
        applyMethod: 'ONLINE_URL',
        source: { type: 'HTML', name: 'EthioJobs' },
      }),
    },
    candidateProfile: { findUnique: jest.fn().mockResolvedValue({ fullName: 'Abdi' }) },
    application: { findUnique: applicationFindUnique, findMany: jest.fn().mockResolvedValue(opts.apps ?? []) },
    applicationDraft: { findUnique: jest.fn(async () => state.draft) },
    applicationSubmission: {
      findUnique: jest.fn(async () => state.submission),
      findMany: jest.fn().mockResolvedValue(opts.submissions ?? []),
    },
    applicationEvent: {
      findMany: jest.fn(async () => state.events),
      findFirst: jest.fn(async ({ where }: any) =>
        state.events.find((e: any) => e.id === where.id) ?? null,
      ),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: `evt-${state.events.length + 1}`, recordedAt: new Date(), ...data };
        state.events.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const row = state.events.find((e: any) => e.id === where.id);
        Object.assign(row, data);
        return row;
      }),
    },
    interview: {
      findMany: jest.fn(async () => state.interviews),
      findFirst: jest.fn(async ({ where }: any) =>
        state.interviews.find((i: any) => i.id === where.id) ?? null,
      ),
      create: jest.fn(async ({ data }: any) => {
        const row = {
          id: `int-${state.interviews.length + 1}`,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        state.interviews.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const row = state.interviews.find((i: any) => i.id === where.id);
        Object.assign(row, data);
        return row;
      }),
      delete: jest.fn(async ({ where }: any) => {
        const idx = state.interviews.findIndex((i: any) => i.id === where.id);
        return state.interviews.splice(idx, 1)[0];
      }),
    },
    applicationFollowUp: {
      findMany: jest.fn(async () => state.followUps),
      findFirst: jest.fn(async ({ where }: any) =>
        state.followUps.find((f: any) => f.id === where.id) ?? null,
      ),
      create: jest.fn(async ({ data }: any) => {
        const row = {
          id: `fol-${state.followUps.length + 1}`,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        state.followUps.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const row = state.followUps.find((f: any) => f.id === where.id);
        Object.assign(row, data);
        return row;
      }),
    },
    applicationEvidence: {
      findMany: jest.fn(async () => state.evidence),
      findFirst: jest.fn(async ({ where }: any) =>
        state.evidence.find((e: any) => e.id === where.id) ?? null,
      ),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: `ev-${state.evidence.length + 1}`, createdAt: new Date(), ...data };
        state.evidence.push(row);
        return row;
      }),
      delete: jest.fn(async ({ where }: any) => {
        const idx = state.evidence.findIndex((e: any) => e.id === where.id);
        return state.evidence.splice(idx, 1)[0];
      }),
    },
    cvFile: { findFirst: jest.fn().mockResolvedValue({ id: 'file-1' }) },
  };

  const service = new TrackingService(prisma, applications);
  return { service, prisma, applications, state };
}

describe('TrackingService — candidate-recorded events', () => {
  it('records an offer as a candidate-entered, confirmed event and advances the stage', async () => {
    const h = makeHarness();
    const res = await h.service.recordEvent('user-1', 'job-1', {
      kind: 'OFFER',
      title: 'Offer received',
      body: 'We are pleased to offer you the role.',
    });

    expect(h.applications.transition).toHaveBeenNthCalledWith(1, 'user-1', 'job-1', 'APPLIED');
    expect(h.applications.transition).toHaveBeenNthCalledWith(2, 'user-1', 'job-1', 'OFFER');
    expect(res).toMatchObject({
      kind: 'OFFER',
      title: 'Offer received',
      source: 'CANDIDATE',
      confidence: 'CONFIRMED',
      stage: 'OFFER',
    });
    expect(res.confirmedAt).toBeTruthy();
  });

  it('records an employer response without changing the stage', async () => {
    const h = makeHarness({ appRow: { id: 'app-1', stage: 'APPLIED' } });
    const res = await h.service.recordEvent('user-1', 'job-1', {
      kind: 'EMPLOYER_RESPONSE',
      direction: 'INBOUND',
      channel: 'EMAIL',
      subject: 'We received your application',
      body: 'Thanks for applying.',
      from: 'hr@acme.example',
    });

    expect(h.applications.transition).not.toHaveBeenCalled();
    expect(res.stage).toBeNull();
    expect(res.detail).toMatchObject({ subject: 'We received your application', from: 'hr@acme.example' });
    expect(res.confidence).toBe('CONFIRMED');
  });

  it('can record an outcome as history without moving the stage', async () => {
    const h = makeHarness({ appRow: { id: 'app-1', stage: 'APPLIED' } });
    const res = await h.service.recordEvent('user-1', 'job-1', {
      kind: 'OFFER',
      advanceStage: false,
    });
    expect(h.applications.transition).not.toHaveBeenCalled();
    expect(res.stage).toBeNull();
  });

  it('rejects system/derived kinds through the candidate API', async () => {
    const h = makeHarness();
    await expect(
      h.service.recordEvent('user-1', 'job-1', { kind: 'SUBMITTED' as any }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses an impossible stage move instead of silently recording it', async () => {
    const h = makeHarness({ appRow: { id: 'app-1', stage: 'REJECTED' } });
    await expect(
      h.service.recordEvent('user-1', 'job-1', { kind: 'OFFER' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('TrackingService — imported proposals stay unconfirmed', () => {
  it('records an import as UNCONFIRMED and does not move the stage', async () => {
    const h = makeHarness({ appRow: { id: 'app-1', stage: 'APPLIED' } });
    const imported = await h.service.recordImportedEvent('user-1', 'job-1', {
      kind: 'INTERVIEW_INVITE',
      title: 'Possible interview invitation',
      detail: { from: 'hr@acme.example' },
    });

    expect(imported).toMatchObject({ source: 'INTEGRATION', confidence: 'UNCONFIRMED', stage: null });
    expect(imported.confirmedAt).toBeNull();
    expect(h.applications.transition).not.toHaveBeenCalled();
  });

  it('only advances the stage when the candidate confirms the proposal', async () => {
    const h = makeHarness({ appRow: { id: 'app-1', stage: 'APPLIED' } });
    const imported = await h.service.recordImportedEvent('user-1', 'job-1', {
      kind: 'INTERVIEW_INVITE',
      title: 'Possible interview invitation',
    });
    expect(h.applications.transition).not.toHaveBeenCalled();

    const confirmed = await h.service.confirmEvent('user-1', imported.id);

    expect(h.applications.transition).toHaveBeenCalledTimes(1);
    expect(h.applications.transition).toHaveBeenCalledWith('user-1', 'job-1', 'INTERVIEW');
    expect(confirmed).toMatchObject({ confidence: 'CONFIRMED', stage: 'INTERVIEW' });
    expect(confirmed.confirmedAt).toBeTruthy();
  });
});

describe('TrackingService — analytics count confirmed facts only', () => {
  it('ignores unconfirmed imports when computing rates', async () => {
    const h = makeHarness({
      apps: [
        { jobId: 'a', stage: 'INTERVIEW' },
        { jobId: 'b', stage: 'APPLIED' },
      ],
      submissions: [{ jobId: 'b', status: 'SUBMITTED' }],
      events: [
        { id: 'e1', jobId: 'a', kind: 'INTERVIEW_INVITE', confidence: 'CONFIRMED', occurredAt: new Date() },
        { id: 'e2', jobId: 'b', kind: 'OFFER', confidence: 'UNCONFIRMED', occurredAt: new Date() },
      ],
    });

    const overview = await h.service.overview('user-1');

    expect(overview.applied).toBe(2);
    expect(overview.analytics.responded).toBe(1);
    expect(overview.analytics.responseRate).toBe(0.5);
    expect(overview.analytics.interviewed).toBe(1);
    expect(overview.analytics.offers).toBe(0);
    expect(overview.unconfirmedCount).toBe(1);
  });

  it('surfaces upcoming interviews and due follow-ups', async () => {
    const soon = new Date(Date.now() + 3_600_000);
    const past = new Date(Date.now() - 3_600_000);
    const h = makeHarness({
      apps: [{ jobId: 'a', stage: 'INTERVIEW' }],
      interviews: [
        { id: 'i1', jobId: 'a', round: 1, kind: 'VIDEO', status: 'CONFIRMED', confidence: 'CONFIRMED', scheduledAt: soon, createdAt: new Date(), updatedAt: new Date() },
      ],
      followUps: [
        { id: 'f1', jobId: 'a', kind: 'FOLLOW_UP', status: 'OPEN', dueAt: past, createdAt: new Date() },
      ],
    });

    const overview = await h.service.overview('user-1');
    expect(overview.upcomingInterviews).toHaveLength(1);
    expect(overview.dueFollowUps).toHaveLength(1);
    expect(overview.openFollowUps).toBe(1);
  });
});

describe('TrackingService — withdrawal is prepare, send yourself, confirm', () => {
  it('prepares a suggested message and channel without recording anything', async () => {
    const h = makeHarness();
    const plan = await h.service.prepareWithdrawal('user-1', 'job-1');

    expect(plan.canPrepare).toBe(true);
    expect(plan.channel.type).toBe('WEB');
    expect(plan.suggestedMessage).toContain('Junior Chemist');
    expect(plan.suggestedMessage).toContain('Abdi');
    expect(plan.note).toMatch(/cannot withdraw/i);
    expect(h.applications.transition).not.toHaveBeenCalled();
    expect(h.prisma.applicationEvent.create).not.toHaveBeenCalled();
  });

  it('refuses to record a withdrawal the candidate has not attested to sending', async () => {
    const h = makeHarness({ appRow: { id: 'app-1', stage: 'APPLIED' } });
    await expect(
      h.service.confirmWithdrawal('user-1', 'job-1', { sent: false }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(h.applications.transition).not.toHaveBeenCalled();
  });

  it('records a confirmed withdrawal and moves the stage to WITHDRAWN', async () => {
    const h = makeHarness({ appRow: { id: 'app-1', stage: 'INTERVIEW' } });
    const event = await h.service.confirmWithdrawal('user-1', 'job-1', {
      sent: true,
      note: 'Sent by email',
      reference: 'W-1',
    });

    expect(h.applications.transition).toHaveBeenCalledWith('user-1', 'job-1', 'WITHDRAWN');
    expect(event).toMatchObject({ kind: 'WITHDRAWAL', stage: 'WITHDRAWN', confidence: 'CONFIRMED' });
    expect(event.detail).toMatchObject({ sentByCandidate: true, reference: 'W-1' });
  });
});

describe('TrackingService — interviews, follow-ups, evidence', () => {
  it('records an interview and advances to INTERVIEW', async () => {
    const h = makeHarness({ appRow: { id: 'app-1', stage: 'APPLIED' } });
    const interview = await h.service.addInterview('user-1', 'job-1', {
      kind: 'VIDEO',
      scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
      round: 1,
    });

    expect(h.applications.transition).toHaveBeenCalledWith('user-1', 'job-1', 'INTERVIEW');
    expect(interview.status).toBe('CONFIRMED');
    expect(interview.confidence).toBe('CONFIRMED');
    expect(h.state.events.some((e: any) => e.kind === 'INTERVIEW_INVITE')).toBe(true);
  });

  it('creates and completes a follow-up', async () => {
    const h = makeHarness({ appRow: { id: 'app-1', stage: 'APPLIED' } });
    const followUp = await h.service.addFollowUp('user-1', 'job-1', {
      dueAt: new Date(Date.now() + 86_400_000).toISOString(),
      title: 'Nudge the recruiter',
    });
    expect(followUp.status).toBe('OPEN');

    const done = await h.service.completeFollowUp('user-1', followUp.id);
    expect(done.status).toBe('DONE');
    expect(done.completedAt).toBeTruthy();
  });

  it('requires evidence content and checks file ownership', async () => {
    const h = makeHarness({ appRow: { id: 'app-1', stage: 'APPLIED' } });
    await expect(
      h.service.attachEvidence('user-1', 'job-1', { kind: 'NOTE' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    h.prisma.cvFile.findFirst.mockResolvedValue(null);
    await expect(
      h.service.attachEvidence('user-1', 'job-1', { kind: 'CV', fileId: 'someone-elses-file' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('attaches a note as evidence and writes an EVIDENCE event', async () => {
    const h = makeHarness({ appRow: { id: 'app-1', stage: 'APPLIED' } });
    const evidence = await h.service.attachEvidence('user-1', 'job-1', {
      kind: 'NOTE',
      label: 'Phone screen notes',
      note: 'Discussed the role.',
    });
    expect(evidence.label).toBe('Phone screen notes');
    expect(h.state.events.some((e: any) => e.kind === 'EVIDENCE')).toBe(true);
  });
});

describe('TrackingService — account isolation', () => {
  it('cannot update or read another account’s records', async () => {
    const h = makeHarness();
    await expect(
      h.service.updateInterview('user-1', 'missing', {}),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.service.removeEvidence('user-1', 'missing')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.service.completeFollowUp('user-1', 'missing')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.service.confirmEvent('user-1', 'missing')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('TrackingService — timeline view', () => {
  it('merges events with the confirmed submission and derives the lifecycle', async () => {
    const confirmedAt = new Date('2026-01-02T10:00:00Z');
    const h = makeHarness({
      appRow: { id: 'app-1', stage: 'INTERVIEW' },
      submission: {
        id: 'sub-1',
        status: 'SUBMITTED',
        mode: 'MANUAL',
        channel: 'WEB',
        receipt: JSON.stringify({ reference: 'REF-1' }),
        confirmedAt,
        submittedAt: confirmedAt,
        createdAt: confirmedAt,
      },
      events: [
        {
          id: 'e1',
          jobId: 'job-1',
          kind: 'INTERVIEW_INVITE',
          title: 'Interview',
          detail: '{}',
          source: 'CANDIDATE',
          confidence: 'CONFIRMED',
          stage: 'INTERVIEW',
          occurredAt: new Date('2026-01-03T10:00:00Z'),
          recordedAt: new Date('2026-01-03T10:00:00Z'),
          confirmedAt: new Date('2026-01-03T10:00:00Z'),
        },
      ],
    });

    const view = await h.service.view('user-1', 'job-1');

    expect(view.lifecycle).toBe('INTERVIEW');
    expect(view.stage).toBe('INTERVIEW');
    expect(view.timeline[0]).toMatchObject({ kind: 'INTERVIEW_INVITE', source: 'CANDIDATE' });
    const submissionEntry = view.timeline.find((t: any) => t.kind === 'SUBMITTED');
    expect(submissionEntry).toMatchObject({ confidence: 'CONFIRMED', source: 'CANDIDATE' });
    expect(submissionEntry!.detail.reference).toBe('REF-1');
  });

  it('reports APPLIED and exposes UNDER_REVIEW after a confirmed submission with no pipeline row', async () => {
    const confirmedAt = new Date('2026-01-02T10:00:00Z');
    const h = makeHarness({
      appRow: null,
      submission: {
        id: 'sub-1',
        status: 'SUBMITTED',
        mode: 'MANUAL',
        channel: 'WEB',
        receipt: JSON.stringify({ reference: 'REF-1' }),
        confirmedAt,
        submittedAt: confirmedAt,
        createdAt: confirmedAt,
      },
    });

    const view = await h.service.view('user-1', 'job-1');

    expect(view.lifecycle).toBe('SUBMITTED');
    // The candidate did apply, so the durable view must never say DISCOVERED.
    expect(view.stage).toBe('APPLIED');
    expect(view.stageSince).toEqual(confirmedAt);
    expect(view.allowedTransitions).toContain('UNDER_REVIEW');
  });
});