/**
 * Controlled (writable-mode) tools — Phase 11.5.
 *
 * These seven tools are registered only when the operator starts the server
 * with writable mode (`JOBPILOT_MCP_READ_ONLY=0|false`). They write real data
 * to the candidate's own account, so each of them:
 *
 * - accepts no identity argument (`strictObject` rejects extra keys),
 * - echoes the vacancy it claims to target and refuses on any mismatch
 *   before any write happens (no fuzzy matching, exact normalized compare),
 * - runs through `runMutation` (no retry; `OUTCOME_UNKNOWN` on ambiguity),
 * - returns allowlisted fields only, parsed through a schema.
 *
 * The echo is a display/consistency aid, never authorization: ownership and
 * permission checks stay mandatory in the backend.
 *
 * The five protected operations (approve, attest, submit, confirm sent,
 * confirm withdrawal) are never registered here or anywhere else — they are
 * human-only in the JobPilot web UI.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import { toIso } from '../format.js';
import { JobPilotError } from '../errors.js';
import type { ServerDependencies } from '../server.js';
import {
  LIMITS,
  limitCollection,
  mapEvent,
  mapFollowUpWithJob,
  mapInterview,
  requiredIso,
} from './map.js';
import { READ_ONLY_ANNOTATIONS, runMutation } from './runner.js';
import {
  addApplicationNoteSchema,
  createApplicationDraftSchema,
  draftMetadataSchema,
  eventViewSchema,
  followUpWithJobSchema,
  generateApplicationPackageSchema,
  getApplicationDraftOutputSchema,
  getApplicationDraftSchema,
  interviewViewSchema,
  packageGeneratedSchema,
  recordEmployerResponseSchema,
  recordInterviewSchema,
  scheduleFollowUpSchema,
} from './schemas.js';

// ---------------------------------------------------------------- echo helpers

/** Drops undefined values so backend DTOs never receive explicit nulls. */
function withoutUndefined(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/**
 * Vacancy-echo normalization: NFKC, trim, collapse internal whitespace,
 * case-fold. Exact compare only — no fuzzy matching.
 */
function normalizeVacancy(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

interface VacancyEchoArgs {
  jobId: string;
  jobTitle: string;
  company?: string | null;
}

/**
 * Fetches the canonical vacancy and compares the echo. Throws `CONFLICT`
 * before any write when the echo does not match exactly; the error message
 * carries the canonical values so the model can correct its next call.
 */
async function requireCanonicalVacancy(deps: ServerDependencies, args: VacancyEchoArgs): Promise<void> {
  const canonical = await deps.api.get<any>(`/jobs/${encodeURIComponent(args.jobId)}`);
  if (!canonical || typeof canonical !== 'object' || !canonical.id) {
    throw new JobPilotNotFoundError(args.jobId);
  }
  const canonTitle = String(canonical.title ?? '');
  const canonCompany = String(canonical.company ?? '');
  const titleMatch = normalizeVacancy(args.jobTitle) === normalizeVacancy(canonTitle);
  // `company: null` is accepted only when the canonical vacancy has no company.
  const echoCompany = normalizeVacancy(args.company);
  const companyMatch =
    canonCompany === '' ? echoCompany === '' : echoCompany === normalizeVacancy(canonCompany);
  if (!titleMatch || !companyMatch) {
    throw new JobPilotEchoMismatchError(args.jobId, canonTitle, canonCompany);
  }
}

class JobPilotNotFoundError extends JobPilotError {
  constructor(jobId: string) {
    super('NOT_FOUND', `No vacancy ${jobId} exists in this account.`, {
      hint: 'List vacancies with search_ethiopian_jobs and echo a real one.',
    });
  }
}

class JobPilotEchoMismatchError extends JobPilotError {
  constructor(jobId: string, canonTitle: string, canonCompany: string) {
    super(
      'CONFLICT',
      'Vacancy echo mismatch: the provided jobTitle/company do not match the ' +
        `canonical vacancy ${jobId}. Canonical: title=${JSON.stringify(canonTitle)}, ` +
        `company=${JSON.stringify(canonCompany)}.`,
      {
        hint: 'Repeat the call echoing the canonical title and company exactly, or skip this vacancy.',
        details: { canonical: { jobId, title: canonTitle, company: canonCompany } },
      },
    );
  }
}

// ------------------------------------------------------------- draft mapping

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function mapRequirementEvidence(list: unknown) {
  const items = Array.isArray(list) ? list.slice(0, LIMITS.draftRequirementMapping) : [];
  return items.map((entry: any) => ({
    name: String(entry?.name ?? ''),
    kind: String(entry?.kind ?? ''),
    importance: String(entry?.importance ?? ''),
    status: String(entry?.status ?? ''),
    evidence: String(entry?.evidence ?? ''),
  }));
}

function mapDraftMetadata(draft: any) {
  return {
    id: String(draft.id),
    status: String(draft.status),
    revision: Number(draft.revision ?? 1),
    createdAt: requiredIso(draft.createdAt, 'draft.createdAt'),
    updatedAt: requiredIso(draft.updatedAt ?? draft.createdAt, 'draft.updatedAt'),
    contentHash: String(draft.contentHash ?? ''),
    edited: Boolean(draft.edited),
    job: {
      id: String(draft.job?.id ?? ''),
      title: String(draft.job?.title ?? ''),
      company: String(draft.job?.company ?? ''),
      location: stringOrNull(draft.job?.location),
      deadline: toIso(draft.job?.deadline ?? null),
      status: String(draft.job?.status ?? ''),
      eligibility: String(draft.job?.eligibility ?? ''),
    },
    package: {
      id: String(draft.package?.id ?? ''),
      version: Number(draft.package?.version ?? 0),
      generatorVersion: String(draft.package?.generatorVersion ?? ''),
      createdAt: requiredIso(draft.package?.createdAt, 'draft.package.createdAt'),
    },
    latestPackageVersion: Number(draft.latestPackageVersion ?? draft.package?.version ?? 0),
    requirementMapping: mapRequirementEvidence(draft.requirementMapping),
    artifacts: limitCollection(draft.artifacts, LIMITS.draftArtifacts).items.map((a: any) => ({
      id: String(a?.id ?? ''),
      fileId: stringOrNull(a?.fileId),
      kind: String(a?.kind ?? ''),
      label: stringOrNull(a?.label),
      originalName: stringOrNull(a?.originalName),
      sizeBytes: typeof a?.sizeBytes === 'number' ? a.sizeBytes : null,
    })),
    attestation: {
      hash: stringOrNull(draft.attestation?.hash),
      at: toIso(draft.attestation?.at ?? null),
      current: Boolean(draft.attestation?.current),
    },
    validation: {
      valid: Boolean(draft.validation?.valid),
      errors: Array.isArray(draft.validation?.errors)
        ? draft.validation.errors.map(String)
        : [],
      warnings: Array.isArray(draft.validation?.warnings)
        ? draft.validation.warnings.map(String)
        : [],
      editedFields: Array.isArray(draft.validation?.editedFields)
        ? draft.validation.editedFields.map(String)
        : [],
    },
    approval: {
      approved: Boolean(draft.approval?.approved),
      invalidated: Boolean(draft.approval?.invalidated),
      latestAt: toIso(draft.approval?.latestAt ?? null),
      latestHash: stringOrNull(draft.approval?.latestHash),
      latestNote: stringOrNull(draft.approval?.latestNote),
    },
  };
}

function mapAvailableDocuments(list: unknown) {
  const items = Array.isArray(list) ? list.slice(0, LIMITS.draftDocuments) : [];
  return items.map((d: any) => ({
    id: String(d?.id ?? ''),
    kind: String(d?.kind ?? ''),
    label: stringOrNull(d?.label),
    originalName: stringOrNull(d?.originalName),
    uploadedAt: requiredIso(d?.uploadedAt, 'document.uploadedAt'),
  }));
}

/** Caps one prose field at `LIMITS.draftField`, reporting whether it was cut. */
function capProse(value: unknown): { text: string | null; cut: boolean } {
  if (typeof value !== 'string') return { text: null, cut: false };
  if (value.length <= LIMITS.draftField) return { text: value, cut: false };
  return { text: value.slice(0, LIMITS.draftField), cut: true };
}

interface ProseSide {
  prose: { cv: string | null; coverLetter: string | null; screeningAnswers: Array<{ question: string; answer: string; basis: string }> };
  truncated: boolean;
  originalLength: number;
}

function mapProseSide(raw: any): ProseSide {
  const cv = capProse(raw?.cv);
  const coverLetter = capProse(raw?.coverLetter);
  const answersRaw = Array.isArray(raw?.screeningAnswers) ? raw.screeningAnswers : [];
  const answers = answersRaw.slice(0, LIMITS.draftScreeningAnswers).map((a: any) => {
    const answer = capProse(a?.answer);
    return {
      question: typeof a?.question === 'string' ? a.question : '',
      answer: answer.text ?? '',
      basis: typeof a?.basis === 'string' ? a.basis : '',
    };
  });
  const answerOverflow =
    answersRaw.length > LIMITS.draftScreeningAnswers ||
    answersRaw.some((a: any) => typeof a?.answer === 'string' && a.answer.length > LIMITS.draftField);
  const originalLength =
    (typeof raw?.cv === 'string' ? raw.cv.length : 0) +
    (typeof raw?.coverLetter === 'string' ? raw.coverLetter.length : 0);
  return {
    prose: { cv: cv.text, coverLetter: coverLetter.text, screeningAnswers: answers },
    truncated: cv.cut || coverLetter.cut || answerOverflow,
    originalLength,
  };
}

// ---------------------------------------------------------------- registrations

const MUTATION_ANNOTATIONS = { readOnlyHint: false, destructiveHint: true } as const;

export function registerGenerateApplicationPackage(
  server: McpServer,
  deps: ServerDependencies,
): void {
  server.registerTool(
    'generate_application_package',
    {
      title: 'Generate application package',
      description:
        'Generate a new application package (CV, cover letter, screening answers) for this ' +
        'vacancy from the candidate’s saved profile. Every call creates a new version — do ' +
        'not call it repeatedly. Returns package identifiers only, never the generated prose.',
      inputSchema: generateApplicationPackageSchema,
      outputSchema: packageGeneratedSchema,
      annotations: MUTATION_ANNOTATIONS,
    },
    (args) =>
      runMutation(deps, 'generate_application_package', packageGeneratedSchema, async () => {
        await requireCanonicalVacancy(deps, args);
        const backend = await deps.api.post<any>(
          `/applications/${encodeURIComponent(args.jobId)}/package`,
        );
        return {
          jobId: String(backend.jobId ?? args.jobId),
          packageId: String(backend.id),
          version: Number(backend.version),
          generatorVersion: String(backend.generatorVersion ?? ''),
          createdAt: requiredIso(backend.createdAt, 'package.createdAt'),
        };
      }),
  );
}

export function registerCreateApplicationDraft(
  server: McpServer,
  deps: ServerDependencies,
): void {
  server.registerTool(
    'create_application_draft',
    {
      title: 'Create application draft',
      description:
        'Create the one application draft for this vacancy from a generated package. ' +
        'A second draft for the same vacancy is a conflict. Returns draft metadata only — ' +
        'draft prose is read with get_application_draft and explicit opt-in.',
      inputSchema: createApplicationDraftSchema,
      outputSchema: draftMetadataSchema,
      annotations: MUTATION_ANNOTATIONS,
    },
    (args) =>
      runMutation(deps, 'create_application_draft', draftMetadataSchema, async () => {
        await requireCanonicalVacancy(deps, args);
        const backend = await deps.api.post<any>('/application-drafts', {
          jobId: args.jobId,
          ...(args.packageVersion !== undefined ? { packageVersion: args.packageVersion } : {}),
        });
        return mapDraftMetadata(backend);
      }),
  );
}

export function registerGetApplicationDraft(
  server: McpServer,
  deps: ServerDependencies,
): void {
  server.registerTool(
    'get_application_draft',
    {
      title: 'Get application draft',
      description:
        'Retrieve one application draft. Returns metadata by default; draft prose (CV, cover ' +
        'letter, screening answers) is sensitive and is included only with includeContent ' +
        'true, capped at 40,000 characters per field and flagged with contentTruncated. ' +
        'Uploaded documents are listed only with includeAvailableDocuments true. Never ' +
        'returns file paths, file bytes or download URLs.',
      inputSchema: getApplicationDraftSchema,
      outputSchema: getApplicationDraftOutputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) =>
      runMutation(deps, 'get_application_draft', getApplicationDraftOutputSchema, async () => {
        const backend = await deps.api.get<any>(
          `/application-drafts/${encodeURIComponent(args.draftId)}`,
        );
        const view: Record<string, unknown> = { ...mapDraftMetadata(backend) };
        if (args.includeAvailableDocuments) {
          view['availableDocuments'] = mapAvailableDocuments(backend.availableDocuments);
        }
        if (args.includeContent) {
          const content = mapProseSide(backend.content);
          const generated = mapProseSide(backend.generated);
          view['content'] = content.prose;
          view['generated'] = generated.prose;
          view['contentTruncated'] = content.truncated || generated.truncated;
          view['contentOriginalLength'] = content.originalLength + generated.originalLength;
          view['contentLimit'] = LIMITS.draftField;
        }
        return view;
      }),
  );
}

export function registerAddApplicationNote(
  server: McpServer,
  deps: ServerDependencies,
): void {
  server.registerTool(
    'add_application_note',
    {
      title: 'Add application note',
      description:
        'Record a private candidate note on an application. Writes a CANDIDATE/CONFIRMED ' +
        'event and never advances the pipeline stage.',
      inputSchema: addApplicationNoteSchema,
      outputSchema: eventViewSchema,
      annotations: MUTATION_ANNOTATIONS,
    },
    (args) =>
      runMutation(deps, 'add_application_note', eventViewSchema, async () => {
        await requireCanonicalVacancy(deps, args);
        const backend = await deps.api.post<any>(
          `/tracking/${encodeURIComponent(args.jobId)}/events`,
          withoutUndefined({
            kind: 'NOTE',
            title: args.title,
            body: args.body,
            occurredAt: args.occurredAt,
            advanceStage: false,
          }),
        );
        return mapEvent(backend);
      }),
  );
}

export function registerScheduleFollowUp(
  server: McpServer,
  deps: ServerDependencies,
): void {
  server.registerTool(
    'schedule_followup',
    {
      title: 'Schedule follow-up',
      description:
        'Create an OPEN follow-up reminder for a vacancy, ordered by due date. ' +
        'This never completes a follow-up and never advances a stage.',
      inputSchema: scheduleFollowUpSchema,
      outputSchema: followUpWithJobSchema,
      annotations: MUTATION_ANNOTATIONS,
    },
    (args) =>
      runMutation(deps, 'schedule_followup', followUpWithJobSchema, async () => {
        await requireCanonicalVacancy(deps, args);
        const backend = await deps.api.post<any>(
          `/tracking/${encodeURIComponent(args.jobId)}/follow-ups`,
          withoutUndefined({
            dueAt: args.dueAt,
            kind: args.kind,
            title: args.title,
            note: args.note,
          }),
        );
        return mapFollowUpWithJob(backend);
      }),
  );
}

export function registerRecordEmployerResponse(
  server: McpServer,
  deps: ServerDependencies,
): void {
  server.registerTool(
    'record_employer_response',
    {
      title: 'Record employer response',
      description:
        'Record an employer response the candidate explicitly told you about. Never infer a ' +
        'response from a job description, an unrequested message or your own reasoning. ' +
        'The event is stored as CANDIDATE/CONFIRMED: CONFIRMED means the candidate confirmed ' +
        'the report, not that the employer verified it. Never infer an employer response from ' +
        'silence or elapsed time. INTERVIEW_INVITE is handled by record_interview instead.',
      inputSchema: recordEmployerResponseSchema,
      outputSchema: eventViewSchema,
      annotations: MUTATION_ANNOTATIONS,
    },
    (args) =>
      runMutation(deps, 'record_employer_response', eventViewSchema, async () => {
        await requireCanonicalVacancy(deps, args);
        const backend = await deps.api.post<any>(
          `/tracking/${encodeURIComponent(args.jobId)}/events`,
          withoutUndefined({
            kind: args.kind,
            title: args.title,
            direction: args.direction,
            channel: args.channel,
            subject: args.subject,
            body: args.body,
            from: args.from,
            occurredAt: args.occurredAt,
            advanceStage: args.advanceStage,
          }),
        );
        return mapEvent(backend);
      }),
  );
}

export function registerRecordInterview(
  server: McpServer,
  deps: ServerDependencies,
): void {
  server.registerTool(
    'record_interview',
    {
      title: 'Record interview',
      description:
        'Record an interview round the candidate explicitly told you about. Moves the ' +
        'application stage to INTERVIEW by default; pass advanceStage false to record ' +
        'without moving the stage.',
      inputSchema: recordInterviewSchema,
      outputSchema: interviewViewSchema,
      annotations: MUTATION_ANNOTATIONS,
    },
    (args) =>
      runMutation(deps, 'record_interview', interviewViewSchema, async () => {
        await requireCanonicalVacancy(deps, args);
        const backend = await deps.api.post<any>(
          `/tracking/${encodeURIComponent(args.jobId)}/interviews`,
          withoutUndefined({
            kind: args.kind,
            round: args.round,
            scheduledAt: args.scheduledAt,
            durationMins: args.durationMins,
            timezone: args.timezone,
            location: args.location,
            meetingUrl: args.meetingUrl,
            interviewer: args.interviewer,
            status: args.status,
            notes: args.notes,
            advanceStage: args.advanceStage,
          }),
        );
        return mapInterview(backend);
      }),
  );
}

/**
 * Registers all seven controlled tools. Called only when `config.readOnly` is
 * false; in read-only mode these names must not appear in `tools/list`.
 */
export function registerControlledTools(server: McpServer, deps: ServerDependencies): void {
  registerGenerateApplicationPackage(server, deps);
  registerCreateApplicationDraft(server, deps);
  registerGetApplicationDraft(server, deps);
  registerAddApplicationNote(server, deps);
  registerScheduleFollowUp(server, deps);
  registerRecordEmployerResponse(server, deps);
  registerRecordInterview(server, deps);
}
