/**
 * Explicit backend-response mappers.
 *
 * Every mapper names the fields it copies. Nothing is passed through wholesale:
 * a new backend column cannot reach the model unless it is added here and in
 * `schemas.ts`. Text fields carry truncation metadata so a shortened value can
 * never be mistaken for a complete one.
 */

import { JobPilotError } from '../errors.js';
import { toIso, truncate } from '../format.js';

export const LIMITS = {
  jobDescription: 8_000,
  profileSummary: 2_000,
  experienceDescription: 2_000,
  projectDescription: 2_000,
  eventBody: 2_000,
  interviewNotes: 1_000,
  followUpNote: 1_000,
  evidenceNote: 1_000,
  jobSkills: 100,
  jobTags: 100,
  profileSkills: 200,
  timeline: 100,
  stageHistory: 50,
  interviews: 25,
  followUps: 50,
  evidence: 25,
  unconfirmed: 25,
  applications: 100,
  draftField: 40_000,
  draftScreeningAnswers: 50,
  draftRequirementMapping: 100,
  draftArtifacts: 25,
  draftDocuments: 25,
} as const;

export function requiredIso(value: unknown, field: string): string {
  const iso = toIso(value as string | Date | null | undefined);
  if (iso === null) {
    throw new JobPilotError('BAD_RESPONSE', `The backend response was missing a valid ${field}.`, {
      hint: 'Check the JobPilot backend version; this MCP build may be out of date.',
    });
  }
  return iso;
}

function stringArray(value: unknown, limit = Number.POSITIVE_INFINITY): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is string => typeof entry === 'string')
    .slice(0, limit);
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

export function mapJobSource(value: any) {
  return {
    id: String(value?.id ?? ''),
    name: String(value?.name ?? ''),
    tier: String(value?.tier ?? value?.priorityTier ?? 'UNKNOWN'),
  };
}

export function mapJobMatchBrief(value: any) {
  if (!value) return null;
  return {
    score: Number(value.score ?? 0),
    summary: stringOrNull(value.summary),
  };
}

export function mapJobSummary(job: any) {
  return {
    id: String(job.id),
    title: String(job.title),
    company: String(job.company),
    location: String(job.location),
    locationClass: String(job.locationClass),
    workPlace: String(job.workPlace),
    employmentType: String(job.employmentType),
    experienceLevel: String(job.experienceLevel),
    status: String(job.status),
    salary: numberOrNull(job.salary),
    currency: stringOrNull(job.currency),
    postedDate: requiredIso(job.postedDate, 'postedDate'),
    deadline: toIso(job.deadline ?? null),
    source: mapJobSource(job.source),
    tags: stringArray(job.tags, LIMITS.jobTags),
    skills: stringArray(job.skills, LIMITS.jobSkills),
    url: String(job.url),
    saved: Boolean(job.saved),
    application: job.application
      ? {
          stage: String(job.application.stage),
          stageSince: toIso(job.application.stageSince ?? null),
        }
      : null,
    match: mapJobMatchBrief(job.match),
  };
}

export function mapRequirementVerdict(value: any) {
  return {
    name: String(value?.name ?? ''),
    kind: String(value?.kind ?? 'UNKNOWN'),
    importance: String(value?.importance ?? 'UNKNOWN'),
    status: String(value?.status ?? 'UNKNOWN'),
    evidence: String(value?.evidence ?? ''),
  };
}

export function mapMatchExplanation(match: any) {
  const parts = match?.parts ?? {};
  return {
    score: Number(match.score ?? 0),
    matchedSkills: stringArray(match.matchedSkills),
    relatedSkills: stringArray(match.relatedSkills),
    missingSkills: stringArray(match.missingSkills),
    reasons: stringArray(match.reasons),
    summary: stringOrNull(match.summary),
    requiredRequirements: Array.isArray(match.requiredRequirements)
      ? match.requiredRequirements.map(mapRequirementVerdict)
      : [],
    preferredRequirements: Array.isArray(match.preferredRequirements)
      ? match.preferredRequirements.map(mapRequirementVerdict)
      : [],
    missingRequirements: stringArray(match.missingRequirements),
    unknownRequirements: stringArray(match.unknownRequirements),
    evidence: stringArray(match.evidence),
    vacancyRisk: String(match.vacancyRisk ?? 'OK'),
    matcherVersion: stringOrNull(match.matcherVersion),
    parts: {
      role: numberOrNull(parts.role),
      skill: numberOrNull(parts.skill),
      experience: numberOrNull(parts.experience),
      location: numberOrNull(parts.location),
      employment: numberOrNull(parts.employment),
      freshness: numberOrNull(parts.freshness),
      salary: numberOrNull(parts.salary),
    },
  };
}

export function mapSalaryBenchmark(value: any) {
  if (!value) return null;
  return {
    hasSalary: Boolean(value.hasSalary),
    ...(typeof value.salary === 'number' ? { salary: value.salary } : {}),
    ...(typeof value.currency === 'string' ? { currency: value.currency } : {}),
    benchmark: value.benchmark
      ? {
          role: String(value.benchmark.role),
          level: String(value.benchmark.level),
          etb: mapSalaryRange(value.benchmark.etb),
          usd: mapSalaryRange(value.benchmark.usd),
          ...(typeof value.benchmark.notes === 'string'
            ? { notes: value.benchmark.notes }
            : {}),
        }
      : null,
    percentile: numberOrNull(value.percentile),
    comparison: value.comparison === null ? null : stringOrNull(value.comparison),
    percentAboveMedian: numberOrNull(value.percentAboveMedian),
  };
}

function mapSalaryRange(value: any) {
  return {
    min: Number(value?.min ?? 0),
    median: Number(value?.median ?? 0),
    max: Number(value?.max ?? 0),
    currency: String(value?.currency ?? ''),
  };
}

export function mapJobDetail(job: any) {
  const description = truncate(job.description ?? null, LIMITS.jobDescription);
  const descriptionOriginalLength =
    typeof job.description === 'string' ? job.description.length : 0;

  return {
    ...mapJobSummary(job),
    description: description.value,
    descriptionTruncated: description.truncated,
    descriptionOriginalLength,
    descriptionLimit: LIMITS.jobDescription,
    listings: Array.isArray(job.listings)
      ? job.listings.map((listing: any) => ({
          sourceId: String(listing.sourceId),
          sourceName: stringOrNull(listing.sourceName),
          url: String(listing.url),
          firstSeenAt: requiredIso(listing.firstSeenAt, 'listing.firstSeenAt'),
          lastSeenAt: requiredIso(listing.lastSeenAt, 'listing.lastSeenAt'),
        }))
      : [],
    parseConfidence: Number(job.parseConfidence ?? 0),
    applyMethod: String(job.applyMethod ?? 'ONLINE_URL'),
    applyUrl: String(job.applyUrl ?? job.url),
    applyEmail: stringOrNull(job.applyEmail),
    urlStatus: stringOrNull(job.urlStatus),
    firstSeenAt: requiredIso(job.firstSeenAt, 'firstSeenAt'),
    lastSeenAt: requiredIso(job.lastSeenAt, 'lastSeenAt'),
    match: job.match ? mapMatchExplanation(job.match) : null,
    salaryBenchmark: mapSalaryBenchmark(job.salaryBenchmark),
  };
}

export function mapRecommendation(match: any) {
  const job = match.job ?? {};
  return {
    jobId: String(match.jobId),
    score: Number(match.score ?? 0),
    matchedSkills: stringArray(match.matchedSkills),
    relatedSkills: stringArray(match.relatedSkills),
    missingSkills: stringArray(match.missingSkills),
    reasons: stringArray(match.reasons),
    summary: stringOrNull(match.summary),
    requiredRequirements: Array.isArray(match.requiredRequirements)
      ? match.requiredRequirements.map(mapRequirementVerdict)
      : [],
    preferredRequirements: Array.isArray(match.preferredRequirements)
      ? match.preferredRequirements.map(mapRequirementVerdict)
      : [],
    missingRequirements: stringArray(match.missingRequirements),
    unknownRequirements: stringArray(match.unknownRequirements),
    evidence: stringArray(match.evidence),
    vacancyRisk: String(match.vacancyRisk ?? 'OK'),
    matcherVersion: stringOrNull(match.matcherVersion),
    job: {
      id: String(job.id),
      title: String(job.title),
      company: String(job.company),
      location: String(job.location),
      locationClass: String(job.locationClass),
      employmentType: String(job.employmentType),
      experienceLevel: String(job.experienceLevel),
      url: String(job.url),
      postedDate: requiredIso(job.postedDate, 'job.postedDate'),
      status: String(job.status),
      source: String(job.source ?? ''),
      skills: stringArray(job.skills, LIMITS.jobSkills),
    },
  };
}

// ---------------------------------------------------------------- tracking

function mapEventDetail(value: any) {
  const detail = value && typeof value === 'object' ? value : {};
  const body = typeof detail.body === 'string' ? detail.body : null;
  const bodyText = truncate(body, LIMITS.eventBody);

  const mapped: Record<string, unknown> = {};
  for (const key of ['direction', 'channel', 'subject', 'from'] as const) {
    const entry = detail[key];
    if (typeof entry === 'string' && entry !== '') mapped[key] = entry;
  }
  if (bodyText.value !== null && body !== null) {
    mapped['body'] = bodyText.value;
    mapped['bodyTruncated'] = bodyText.truncated;
    mapped['bodyOriginalLength'] = body.length;
    mapped['bodyLimit'] = LIMITS.eventBody;
  }
  if ('reference' in detail) {
    mapped['reference'] = stringOrNull(detail.reference);
  }
  if (typeof detail.mode === 'string' && detail.mode !== '') {
    mapped['mode'] = detail.mode;
  }
  return mapped;
}

export function mapEvent(event: any) {
  return {
    id: String(event.id),
    kind: String(event.kind),
    title: String(event.title ?? event.kind ?? 'Event'),
    detail: mapEventDetail(event.detail),
    stage: stringOrNull(event.stage),
    source: String(event.source ?? 'CANDIDATE'),
    confidence: String(event.confidence ?? 'CONFIRMED'),
    occurredAt: requiredIso(event.occurredAt, 'event.occurredAt'),
    recordedAt: requiredIso(event.recordedAt ?? event.occurredAt, 'event.recordedAt'),
    confirmedAt: toIso(event.confirmedAt ?? null),
    evidenceId: stringOrNull(event.evidenceId),
    system: Boolean(event.system),
  };
}

export function mapInterview(interview: any) {
  const notes = typeof interview.notes === 'string' ? interview.notes : null;
  const notesText = truncate(notes, LIMITS.interviewNotes);
  return {
    id: String(interview.id),
    jobId: String(interview.jobId),
    round: Number(interview.round ?? 1),
    kind: String(interview.kind),
    scheduledAt: toIso(interview.scheduledAt ?? null),
    durationMins: numberOrNull(interview.durationMins),
    timezone: stringOrNull(interview.timezone),
    location: stringOrNull(interview.location),
    meetingUrl: stringOrNull(interview.meetingUrl),
    interviewer: stringOrNull(interview.interviewer),
    status: String(interview.status),
    outcome: stringOrNull(interview.outcome),
    notes: notesText.value,
    notesTruncated: notesText.truncated,
    notesOriginalLength: notes?.length ?? 0,
    notesLimit: LIMITS.interviewNotes,
    source: String(interview.source ?? 'CANDIDATE'),
    confidence: String(interview.confidence ?? 'CONFIRMED'),
    confirmedAt: toIso(interview.confirmedAt ?? null),
    createdAt: requiredIso(interview.createdAt, 'interview.createdAt'),
    updatedAt: requiredIso(interview.updatedAt ?? interview.createdAt, 'interview.updatedAt'),
  };
}

export function mapFollowUp(followUp: any) {
  const note = typeof followUp.note === 'string' ? followUp.note : null;
  const noteText = truncate(note, LIMITS.followUpNote);
  return {
    id: String(followUp.id),
    jobId: String(followUp.jobId),
    kind: String(followUp.kind),
    title: stringOrNull(followUp.title),
    note: noteText.value,
    noteTruncated: noteText.truncated,
    noteOriginalLength: note?.length ?? 0,
    noteLimit: LIMITS.followUpNote,
    dueAt: requiredIso(followUp.dueAt, 'followUp.dueAt'),
    status: String(followUp.status),
    completedAt: toIso(followUp.completedAt ?? null),
    source: String(followUp.source ?? 'CANDIDATE'),
    createdAt: requiredIso(followUp.createdAt, 'followUp.createdAt'),
  };
}

export function mapFollowUpWithJob(followUp: any) {
  return {
    ...mapFollowUp(followUp),
    job: {
      id: String(followUp.job?.id ?? followUp.jobId),
      title: String(followUp.job?.title ?? ''),
      company: String(followUp.job?.company ?? ''),
    },
  };
}

export function mapEvidence(evidence: any) {
  const note = typeof evidence.note === 'string' ? evidence.note : null;
  const noteText = truncate(note, LIMITS.evidenceNote);
  return {
    id: String(evidence.id),
    jobId: String(evidence.jobId),
    kind: String(evidence.kind),
    label: stringOrNull(evidence.label),
    fileId: stringOrNull(evidence.fileId),
    externalUrl: stringOrNull(evidence.externalUrl),
    note: noteText.value,
    noteTruncated: noteText.truncated,
    noteOriginalLength: note?.length ?? 0,
    noteLimit: LIMITS.evidenceNote,
    source: String(evidence.source ?? 'CANDIDATE'),
    confidence: String(evidence.confidence ?? 'CONFIRMED'),
    createdAt: requiredIso(evidence.createdAt, 'evidence.createdAt'),
  };
}

export function mapSubmission(submission: any) {
  if (!submission) return null;
  const detail = submission.detail ?? {};
  return {
    id: String(submission.id),
    kind: 'SUBMITTED' as const,
    title: String(submission.title ?? 'Application submitted'),
    detail: {
      reference: stringOrNull(detail.reference),
      mode: String(detail.mode ?? 'UNKNOWN'),
      channel: String(detail.channel ?? 'UNKNOWN'),
    },
    source: String(submission.source ?? 'CANDIDATE'),
    confidence: 'CONFIRMED' as const,
    stage: null,
    evidenceId: null,
    occurredAt: requiredIso(submission.occurredAt, 'submission.occurredAt'),
    system: Boolean(submission.system),
  };
}

export function mapStageHistory(entry: any) {
  return {
    id: String(entry.id),
    fromStage: stringOrNull(entry.fromStage),
    toStage: String(entry.toStage),
    transitionedAt: requiredIso(entry.transitionedAt, 'stage.transitionedAt'),
    source: String(entry.source ?? 'SYSTEM'),
    confidence: String(entry.confidence ?? 'CONFIRMED'),
  };
}

/**
 * Caps a collection and reports both the original size and whether anything
 * was dropped, so a partial result cannot look complete.
 */
export function limitCollection<T>(value: T[] | undefined, max: number) {
  const list = Array.isArray(value) ? value : [];
  const items = list.slice(0, max);
  return {
    items,
    total: list.length,
    returned: items.length,
    truncated: list.length > max,
  };
}
