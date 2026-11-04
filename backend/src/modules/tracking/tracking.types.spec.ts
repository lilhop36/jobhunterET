import {
  CANDIDATE_RECORDABLE_KINDS,
  STAGE_FOR_EVENT,
  deriveLifecycleStage,
  defaultEventTitle,
  mayAdvanceStage,
} from './tracking.types';

/**
 * Phase 10: candidate-controlled tracking.
 *
 * The rule under test is deliberately small and absolute: only a CONFIRMED
 * event may move the pipeline. An UNCONFIRMED import is a suggestion, not a
 * fact, and can never be treated as an outcome.
 */
describe('tracking.types — confirmed vs unconfirmed', () => {
  it('lets a confirmed offer move the stage', () => {
    expect(mayAdvanceStage('OFFER', 'CONFIRMED')).toBe(true);
    expect(mayAdvanceStage('REJECTION', 'CONFIRMED')).toBe(true);
    expect(mayAdvanceStage('WITHDRAWAL', 'CONFIRMED')).toBe(true);
    expect(mayAdvanceStage('INTERVIEW_INVITE', 'CONFIRMED')).toBe(true);
  });

  it('never lets an unconfirmed import move the stage', () => {
    expect(mayAdvanceStage('OFFER', 'UNCONFIRMED')).toBe(false);
    expect(mayAdvanceStage('REJECTION', 'UNCONFIRMED')).toBe(false);
    expect(mayAdvanceStage('INTERVIEW_INVITE', 'UNCONFIRMED')).toBe(false);
  });

  it('does not move the stage for notes or employer acknowledgements', () => {
    expect(mayAdvanceStage('NOTE', 'CONFIRMED')).toBe(false);
    expect(mayAdvanceStage('EMPLOYER_RESPONSE', 'CONFIRMED')).toBe(false);
    expect(mayAdvanceStage('FOLLOW_UP', 'CONFIRMED')).toBe(false);
  });

  it('maps each outcome kind to exactly one stage', () => {
    expect(STAGE_FOR_EVENT.OFFER).toBe('OFFER');
    expect(STAGE_FOR_EVENT.REJECTION).toBe('REJECTED');
    expect(STAGE_FOR_EVENT.ASSESSMENT).toBe('ASSESSMENT');
    expect(STAGE_FOR_EVENT.INTERVIEW_INVITE).toBe('INTERVIEW');
    expect(STAGE_FOR_EVENT.WITHDRAWAL).toBe('WITHDRAWN');
  });

  it('does not let a candidate record system/derived kinds directly', () => {
    expect(CANDIDATE_RECORDABLE_KINDS).not.toContain('SUBMITTED');
    expect(CANDIDATE_RECORDABLE_KINDS).not.toContain('STAGE_CHANGE');
    expect(CANDIDATE_RECORDABLE_KINDS).not.toContain('EVIDENCE');
  });

  it('gives every event kind a readable title', () => {
    expect(defaultEventTitle('EMPLOYER_RESPONSE')).toBe('Employer response');
    expect(defaultEventTitle('NOTE')).toBe('Note');
    expect(defaultEventTitle('WITHDRAWAL')).toBe('Withdrawal');
  });
});

describe('tracking.types — derived lifecycle', () => {
  it('starts at DISCOVERED when nothing exists', () => {
    expect(deriveLifecycleStage(null, null, null)).toBe('DISCOVERED');
  });

  it('maps SAVED before any draft exists', () => {
    expect(deriveLifecycleStage({ stage: 'SAVED' }, null, null)).toBe('SAVED');
  });

  it('reports DRAFT for an unapproved draft', () => {
    expect(
      deriveLifecycleStage(null, { approvals: [], revisions: [{ contentHash: 'h1' }] }, null),
    ).toBe('DRAFT');
  });

  it('reports APPROVED only when the latest approval covers the latest revision', () => {
    expect(
      deriveLifecycleStage(
        null,
        { approvals: [{ contentHash: 'h1' }], revisions: [{ contentHash: 'h1' }] },
        null,
      ),
    ).toBe('APPROVED');
    // A later edit invalidates the approval.
    expect(
      deriveLifecycleStage(
        null,
        { approvals: [{ contentHash: 'h1' }], revisions: [{ contentHash: 'h2' }] },
        null,
      ),
    ).toBe('DRAFT');
  });

  it('reports SUBMITTED from a confirmed submission even with no Application row', () => {
    expect(deriveLifecycleStage(null, null, { status: 'SUBMITTED' })).toBe('SUBMITTED');
    expect(deriveLifecycleStage({ stage: 'APPLIED' }, null, null)).toBe('SUBMITTED');
  });

  it('lets an advanced durable stage win over the draft/submission view', () => {
    expect(deriveLifecycleStage({ stage: 'INTERVIEW' }, null, { status: 'SUBMITTED' })).toBe('INTERVIEW');
    expect(deriveLifecycleStage({ stage: 'UNDER_REVIEW' }, null, { status: 'SUBMITTED' })).toBe('UNDER_REVIEW');
    expect(deriveLifecycleStage({ stage: 'OFFER' }, null, null)).toBe('OFFER');
    expect(deriveLifecycleStage({ stage: 'REJECTED' }, null, null)).toBe('REJECTED');
    expect(deriveLifecycleStage({ stage: 'WITHDRAWN' }, null, null)).toBe('WITHDRAWN');
  });
});