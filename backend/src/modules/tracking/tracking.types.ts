import { ApplicationStage } from '../applications/applications.service';

/**
 * Candidate-controlled application tracking (Phase 10).
 *
 * JobPilot is not the employer's system. It only knows what the candidate
 * records, plus what JobPilot itself did (a confirmed submission). These types
 * encode that rule so it is enforced in one place.
 */

/** Where an entry came from. */
export type EventSource = 'CANDIDATE' | 'SYSTEM' | 'INTEGRATION';

/**
 * CONFIRMED = the candidate (or an authorized integration acting for them) has
 * affirmed the fact. UNCONFIRMED = merely proposed by an import and awaiting
 * review. Only CONFIRMED events may move the pipeline or count as outcomes.
 */
export type EventConfidence = 'CONFIRMED' | 'UNCONFIRMED';

export type ApplicationEventKind =
  | 'STAGE_CHANGE'
  | 'SUBMITTED'
  | 'EMPLOYER_RESPONSE'
  | 'INTERVIEW_INVITE'
  | 'ASSESSMENT'
  | 'OFFER'
  | 'REJECTION'
  | 'WITHDRAWAL'
  | 'FOLLOW_UP'
  | 'EVIDENCE'
  | 'NOTE';

export const EVENT_KINDS: ApplicationEventKind[] = [
  'STAGE_CHANGE',
  'SUBMITTED',
  'EMPLOYER_RESPONSE',
  'INTERVIEW_INVITE',
  'ASSESSMENT',
  'OFFER',
  'REJECTION',
  'WITHDRAWAL',
  'FOLLOW_UP',
  'EVIDENCE',
  'NOTE',
];

/** Kinds a candidate may record directly through the API. */
export const CANDIDATE_RECORDABLE_KINDS: ApplicationEventKind[] = [
  'EMPLOYER_RESPONSE',
  'INTERVIEW_INVITE',
  'ASSESSMENT',
  'OFFER',
  'REJECTION',
  'NOTE',
];

/**
 * The stage an event implies, if any. Recording "I got an offer" means the
 * application is at OFFER; a private note or an employer acknowledgement does
 * not change the stage.
 */
export const STAGE_FOR_EVENT: Partial<Record<ApplicationEventKind, ApplicationStage>> = {
  INTERVIEW_INVITE: 'INTERVIEW',
  ASSESSMENT: 'ASSESSMENT',
  OFFER: 'OFFER',
  REJECTION: 'REJECTED',
  WITHDRAWAL: 'WITHDRAWN',
};

export const INTERVIEW_KINDS = ['PHONE', 'VIDEO', 'ONSITE', 'TECHNICAL', 'HR', 'PANEL', 'OTHER'] as const;
export const INTERVIEW_STATUSES = ['PROPOSED', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'RESCHEDULED', 'NO_SHOW'] as const;
export const INTERVIEW_OUTCOMES = ['PENDING', 'PASSED', 'FAILED', 'CANCELLED'] as const;

export const FOLLOW_UP_KINDS = ['FOLLOW_UP', 'THANK_YOU', 'DEADLINE', 'NUDGE', 'OTHER'] as const;
export const FOLLOW_UP_STATUSES = ['OPEN', 'DONE', 'CANCELLED'] as const;

export const EVIDENCE_KINDS = [
  'CV',
  'EMAIL_SCREENSHOT',
  'OFFER_LETTER',
  'INTERVIEW_NOTES',
  'RECEIPT',
  'LINK',
  'NOTE',
  'OTHER',
] as const;

export const RESPONSE_CHANNELS = ['EMAIL', 'WEB', 'PHONE', 'IN_PERSON', 'TELEGRAM', 'OTHER'] as const;
export const RESPONSE_DIRECTIONS = ['INBOUND', 'OUTBOUND'] as const;

/** Employer-response kinds: the communications that carry hiring news. */
export const EMPLOYER_RESPONSE_KINDS: ApplicationEventKind[] = [
  'EMPLOYER_RESPONSE',
  'INTERVIEW_INVITE',
  'ASSESSMENT',
  'OFFER',
  'REJECTION',
];

/**
 * The single invariant of this module: an event may move the application
 * forward only when it is CONFIRMED. An UNCONFIRMED import never does.
 */
export function mayAdvanceStage(kind: ApplicationEventKind, confidence: EventConfidence): boolean {
  return confidence === 'CONFIRMED' && STAGE_FOR_EVENT[kind] !== undefined;
}

/**
 * User-facing lifecycle stage. This is a *derived view* of the durable
 * `Application` row plus the draft approval and the confirmed submission, so
 * "Draft → Approved → Submitted → …" is shown without mutating anything.
 */
export type LifecycleStage =
  | 'DISCOVERED'
  | 'SAVED'
  | 'DRAFT'
  | 'APPROVED'
  | 'SUBMITTED'
  | 'UNDER_REVIEW'
  | 'ASSESSMENT'
  | 'INTERVIEW'
  | 'OFFER'
  | 'REJECTED'
  | 'WITHDRAWN';

export const LIFECYCLE_ORDER: LifecycleStage[] = [
  'DISCOVERED',
  'SAVED',
  'DRAFT',
  'APPROVED',
  'SUBMITTED',
  'UNDER_REVIEW',
  'ASSESSMENT',
  'INTERVIEW',
  'OFFER',
];

export function defaultEventTitle(kind: ApplicationEventKind): string {
  switch (kind) {
    case 'EMPLOYER_RESPONSE':
      return 'Employer response';
    case 'INTERVIEW_INVITE':
      return 'Interview';
    case 'ASSESSMENT':
      return 'Assessment';
    case 'OFFER':
      return 'Offer';
    case 'REJECTION':
      return 'Rejection';
    case 'WITHDRAWAL':
      return 'Withdrawal';
    case 'NOTE':
      return 'Note';
    case 'SUBMITTED':
      return 'Application submitted';
    case 'STAGE_CHANGE':
      return 'Stage changed';
    case 'FOLLOW_UP':
      return 'Follow-up scheduled';
    case 'EVIDENCE':
      return 'Evidence attached';
    default:
      return 'Event';
  }
}

const ADVANCED_STAGES: ApplicationStage[] = [
  'UNDER_REVIEW',
  'ASSESSMENT',
  'INTERVIEW',
  'OFFER',
  'REJECTED',
  'WITHDRAWN',
];

/**
 * Derive the user-facing lifecycle stage without mutating anything. The durable
 * `Application.stage` wins once it is past "applied"; otherwise the draft's
 * approval and the confirmed submission fill in Draft → Approved → Submitted.
 */
export function deriveLifecycleStage(
  application: { stage?: string | null } | null | undefined,
  draft: { approvals?: { contentHash: string }[]; revisions?: { contentHash: string }[] } | null | undefined,
  submission: { status?: string | null } | null | undefined,
): LifecycleStage {
  const stage = application?.stage as ApplicationStage | undefined;
  if (stage && ADVANCED_STAGES.includes(stage)) return stage as LifecycleStage;
  if (submission?.status === 'SUBMITTED') return 'SUBMITTED';
  if (stage === 'APPLIED') return 'SUBMITTED';

  const latestApproval = draft?.approvals?.[0];
  const latestRevision = draft?.revisions?.[0];
  const approved =
    !!latestApproval && !!latestRevision && latestApproval.contentHash === latestRevision.contentHash;
  if (approved) return 'APPROVED';
  if (draft) return 'DRAFT';
  if (stage === 'SAVED') return 'SAVED';
  return 'DISCOVERED';
}