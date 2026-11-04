'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Loader2,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../lib/auth';
import { ErrorBox } from '../lib/ui';

/**
 * Candidate-controlled application tracking (Phase 10).
 *
 * The employer does not know JobPilot exists, so this panel never pretends to
 * know what happened outside the system. Every employer response, interview,
 * offer, rejection and withdrawal on the timeline is there because the
 * candidate recorded it (or confirmed an import). Nothing here changes an
 * outcome on its own.
 */

type Api = (path: string, opts?: { method?: string; body?: string }) => Promise<any>;

type Origin = 'CANDIDATE' | 'SYSTEM' | 'INTEGRATION';
type Confidence = 'CONFIRMED' | 'UNCONFIRMED';

interface TimelineEvent {
  id: string;
  kind: string;
  title: string;
  detail: any;
  stage: string | null;
  source: Origin;
  confidence: Confidence;
  occurredAt: string;
  recordedAt: string;
  confirmedAt: string | null;
  evidenceId: string | null;
  system?: boolean;
}

interface InterviewRow {
  id: string;
  round: number;
  kind: string;
  scheduledAt: string | null;
  durationMins: number | null;
  timezone: string | null;
  location: string | null;
  meetingUrl: string | null;
  interviewer: string | null;
  status: string;
  outcome: string | null;
  notes: string | null;
  source: Origin;
  confidence: Confidence;
}

interface FollowUpRow {
  id: string;
  kind: string;
  title: string | null;
  note: string | null;
  dueAt: string;
  status: string;
  completedAt: string | null;
}

interface EvidenceRow {
  id: string;
  kind: string;
  label: string | null;
  fileId: string | null;
  externalUrl: string | null;
  note: string | null;
  source: Origin;
  confidence: Confidence;
  createdAt: string;
}

interface TrackingView {
  jobId: string;
  stage: string;
  stageSince: string | null;
  lifecycle: string;
  allowedTransitions: string[];
  timeline: TimelineEvent[];
  interviews: InterviewRow[];
  followUps: FollowUpRow[];
  evidence: EvidenceRow[];
  unconfirmed: TimelineEvent[];
}

interface WithdrawalPlan {
  title: string;
  company: string;
  channel: { type: string; url: string | null; email: string | null; reason?: string };
  canPrepare: boolean;
  suggestedMessage: string;
  note: string;
}

type ActionKind =
  | 'RESPONSE'
  | 'INTERVIEW'
  | 'ASSESSMENT'
  | 'OFFER'
  | 'REJECTION'
  | 'WITHDRAWAL'
  | 'NOTE'
  | 'FOLLOW_UP'
  | 'EVIDENCE';

type SubmitFn = (path: string, body: any, msg: string) => Promise<boolean>;

const ORIGIN: Record<Origin, { label: string; chip: string }> = {
  CANDIDATE: { label: 'Candidate-entered', chip: 'chip' },
  SYSTEM: { label: 'System-generated', chip: 'chip related' },
  INTEGRATION: { label: 'Imported', chip: 'chip miss' },
};

const STAGE_FOR_ACTION: Partial<Record<ActionKind, string>> = {
  INTERVIEW: 'INTERVIEW',
  ASSESSMENT: 'ASSESSMENT',
  OFFER: 'OFFER',
  REJECTION: 'REJECTED',
};

const fmt = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString() : '—');
const label = (value: string | null | undefined) =>
  value ? value.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) : '—';

/** `datetime-local` wants a local, minute-precision string. */
function toLocalInput(date: Date = new Date()): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function isoOrUndefined(value: string): string | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function summary(event: TimelineEvent): string | null {
  const d = event.detail ?? {};
  if (d.note) return String(d.note);
  if (d.body) return String(d.body);
  if (d.subject) return String(d.subject);
  if (d.reference) return `Reference: ${d.reference}`;
  if (d.dueAt) return `Due ${fmt(d.dueAt)}`;
  if (d.scheduledAt) return `Scheduled ${fmt(d.scheduledAt)}`;
  return null;
}

export function TrackingPanel({ jobId }: { jobId: string }) {
  const { api } = useAuth();
  const [view, setView] = useState<TrackingView | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [action, setAction] = useState<ActionKind | null>(null);
  const [withdrawal, setWithdrawal] = useState<WithdrawalPlan | null>(null);

  const load = useCallback(async () => {
    const data = (await api(`/api/tracking/${jobId}`)) as TrackingView;
    setView(data);
    return data;
  }, [api, jobId]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    load()
      .catch((e: any) => {
        if (!cancelled) setErr(e?.message ?? 'Could not load application tracking');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [load]);

  const submit: SubmitFn = async (path, body, msg) => {
    setBusy(true);
    setErr(null);
    setFlash(null);
    try {
      await api(path, { method: 'POST', body: JSON.stringify(body) });
      await load();
      setFlash(msg);
      setAction(null);
      return true;
    } catch (e: any) {
      setErr(e?.message ?? 'Could not record that');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const remove = async (path: string, msg: string) => {
    setBusy(true);
    setErr(null);
    setFlash(null);
    try {
      await api(path, { method: 'DELETE' });
      await load();
      setFlash(msg);
    } catch (e: any) {
      setErr(e?.message ?? 'Could not remove that');
    } finally {
      setBusy(false);
    }
  };

  const openWithdrawal = async () => {
    setBusy(true);
    setErr(null);
    setFlash(null);
    try {
      const plan = (await api(`/api/tracking/${jobId}/withdrawal/prepare`, {
        method: 'POST',
      })) as WithdrawalPlan;
      setWithdrawal(plan);
      setAction('WITHDRAWAL');
    } catch (e: any) {
      setErr(e?.message ?? 'Could not prepare a withdrawal');
    } finally {
      setBusy(false);
    }
  };

  const start = (next: ActionKind) => {
    setFlash(null);
    setErr(null);
    if (next === 'WITHDRAWAL') {
      openWithdrawal();
      return;
    }
    setAction((current) => (current === next ? null : next));
  };

  return (
    <div id="application-tracking" className="card" style={{ marginBottom: 16 }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
          alignItems: 'flex-start',
        }}
      >
        <div>
          <h2 style={{ margin: 0 }}>Application tracking</h2>
          <p className="muted" style={{ margin: '4px 0 0', maxWidth: 720 }}>
            JobPilot is not the employer&apos;s system. It only knows what you record here. It never
            guesses that you were invited, offered a job or rejected — and it cannot withdraw an
            application for you.
          </p>
        </div>
        {view && <span className="chip match">{label(view.lifecycle)}</span>}
      </div>

      {err && <ErrorBox msg={err} />}
      {flash && (
        <div className="notice" style={{ marginTop: 12 }} role="status">
          <CheckCircle2 size={15} style={{ verticalAlign: 'text-bottom' }} /> {flash}
        </div>
      )}

      {loading && (
        <p className="muted" style={{ marginTop: 12 }}>
          <Loader2 size={15} className="animate-spin" /> Loading your timeline…
        </p>
      )}

      {view && (
        <>
          {/* ── Actions ─────────────────────────────────────────────── */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
            <button className="btn small" onClick={() => start('RESPONSE')} disabled={busy}>
              <Plus size={14} /> Record employer response
            </button>
            <button className="btn ghost small" onClick={() => start('INTERVIEW')} disabled={busy}>
              Add interview
            </button>
            <button className="btn ghost small" onClick={() => start('ASSESSMENT')} disabled={busy}>
              Record assessment
            </button>
            <button className="btn ghost small" onClick={() => start('OFFER')} disabled={busy}>
              Record offer
            </button>
            <button className="btn ghost small" onClick={() => start('REJECTION')} disabled={busy}>
              Record rejection
            </button>
            <button className="btn ghost small" onClick={() => start('WITHDRAWAL')} disabled={busy}>
              Record withdrawal
            </button>
            <button className="btn ghost small" onClick={() => start('NOTE')} disabled={busy}>
              Add private note
            </button>
            <button className="btn ghost small" onClick={() => start('FOLLOW_UP')} disabled={busy}>
              Schedule follow-up
            </button>
            <button className="btn ghost small" onClick={() => start('EVIDENCE')} disabled={busy}>
              Attach evidence
            </button>
          </div>

          {/* ── Active form ─────────────────────────────────────────── */}
          {action && action !== 'WITHDRAWAL' && (
            <div style={{ marginTop: 14, paddingTop: 4, borderTop: '1px solid hsl(var(--border))' }}>
              {action === 'INTERVIEW' ? (
                <InterviewForm submit={submit} jobId={jobId} busy={busy} onCancel={() => setAction(null)} />
              ) : action === 'FOLLOW_UP' ? (
                <FollowUpForm submit={submit} jobId={jobId} busy={busy} onCancel={() => setAction(null)} />
              ) : action === 'EVIDENCE' ? (
                <EvidenceForm
                  api={api}
                  submit={submit}
                  jobId={jobId}
                  busy={busy}
                  onCancel={() => setAction(null)}
                />
              ) : (
                <EventForm
                  kind={action}
                  submit={submit}
                  jobId={jobId}
                  busy={busy}
                  onCancel={() => setAction(null)}
                />
              )}
            </div>
          )}

          {/* ── Withdrawal: prepare → send yourself → confirm ───────── */}
          {action === 'WITHDRAWAL' && withdrawal && (
            <WithdrawalFlow
              api={api}
              jobId={jobId}
              plan={withdrawal}
              busy={busy}
              setBusy={setBusy}
              setErr={setErr}
              setFlash={setFlash}
              onDone={async () => {
                await load();
                setAction(null);
                setWithdrawal(null);
              }}
              onCancel={() => {
                setAction(null);
                setWithdrawal(null);
              }}
            />
          )}

          {/* ── Imported proposals awaiting review ──────────────────── */}
          {view.unconfirmed.length > 0 && (
            <div className="notice-amber" style={{ marginTop: 14 }}>
              <strong style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <AlertTriangle size={15} /> Imported suggestions need your review
              </strong>
              <p className="muted" style={{ margin: '6px 0' }}>
                These were proposed by an integration, not confirmed. They do not affect your stage or
                your statistics until you confirm them.
              </p>
              {view.unconfirmed.map((event) => (
                <div
                  key={event.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 12,
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    padding: '8px 0',
                    borderTop: '1px solid hsl(var(--border))',
                  }}
                >
                  <div>
                    <strong>{event.title}</strong>
                    <div className="muted" style={{ fontSize: 13 }}>
                      {fmt(event.occurredAt)} · {label(event.kind)}
                    </div>
                  </div>
                  <button
                    className="btn small"
                    disabled={busy}
                    onClick={() =>
                      submit(
                        `/api/tracking/events/${event.id}/confirm`,
                        {},
                        'Confirmed and recorded.',
                      )
                    }
                  >
                    <ShieldCheck size={14} /> Confirm
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* ── Timeline ────────────────────────────────────────────── */}
          <h3 style={{ marginTop: 18 }}>Timeline</h3>
          {view.timeline.length === 0 ? (
            <p className="muted" style={{ fontSize: 13.5 }}>
              Nothing recorded yet. Name the actions you took here and JobPilot will keep the history
              straight for you.
            </p>
          ) : (
            <div>
              {view.timeline.map((event) => {
                const origin = ORIGIN[event.source] ?? ORIGIN.CANDIDATE;
                const text = summary(event);
                return (
                  <div
                    key={event.id}
                    style={{
                      display: 'flex',
                      gap: 10,
                      padding: '10px 0 10px 10px',
                      borderLeft: '2px solid hsl(var(--border))',
                      marginLeft: 3,
                    }}
                  >
                    <div style={{ flex: 1 }}>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                        <strong style={{ fontSize: 14 }}>{event.title}</strong>
                        <span className={origin.chip}>{origin.label}</span>
                        {event.confidence === 'UNCONFIRMED' && <span className="chip miss">Needs review</span>}
                      </div>
                      <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                        {fmt(event.occurredAt)} · {label(event.kind)}
                        {event.stage ? ` · ${label(event.stage)}` : ''}
                      </div>
                      {text && (
                        <div style={{ fontSize: 13.5, marginTop: 4, whiteSpace: 'pre-wrap' }}>{text}</div>
                      )}
                      {event.detail?.from && (
                        <div className="muted" style={{ fontSize: 12.5 }}>
                          From {event.detail.from}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* ── Interviews ──────────────────────────────────────────── */}
          {view.interviews.length > 0 && (
            <>
              <h3 style={{ marginTop: 18 }}>Interviews</h3>
              {view.interviews.map((interview) => (
                <div
                  key={interview.id}
                  style={{
                    padding: '10px 0',
                    borderBottom: '1px solid hsl(var(--border))',
                    fontSize: 13.5,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                    <div>
                      <strong>
                        Round {interview.round} · {label(interview.kind)}
                      </strong>{' '}
                      <span className="chip">{label(interview.status)}</span>{' '}
                      {interview.outcome && <span className="chip related">{label(interview.outcome)}</span>}
                      <div className="muted">
                        <Clock size={12} style={{ verticalAlign: 'text-bottom' }} />{' '}
                        {fmt(interview.scheduledAt)}
                        {interview.durationMins ? ` · ${interview.durationMins} min` : ''}
                        {interview.interviewer ? ` · ${interview.interviewer}` : ''}
                      </div>
                      {interview.location && <div className="muted">{interview.location}</div>}
                      {interview.meetingUrl && (
                        <a href={interview.meetingUrl} target="_blank" rel="noreferrer noopener">
                          Join link <ExternalLink size={12} />
                        </a>
                      )}
                      {interview.notes && <div>{interview.notes}</div>}
                    </div>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                      {interview.status !== 'COMPLETED' && interview.status !== 'CANCELLED' && (
                        <button
                          className="btn ghost small"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            setErr(null);
                            try {
                              await api(`/api/tracking/interviews/${interview.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ status: 'COMPLETED' }),
                              });
                              await load();
                              setFlash('Interview marked completed.');
                            } catch (e: any) {
                              setErr(e?.message ?? 'Could not update the interview');
                            } finally {
                              setBusy(false);
                            }
                          }}
                        >
                          <CheckCircle2 size={13} /> Completed
                        </button>
                      )}
                      <button
                        className="btn ghost small"
                        disabled={busy}
                        onClick={() => remove(`/api/tracking/interviews/${interview.id}`, 'Interview removed.')}
                        aria-label="Remove interview"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </>
          )}

          {/* ── Follow-ups ──────────────────────────────────────────── */}
          {view.followUps.length > 0 && (
            <>
              <h3 style={{ marginTop: 18 }}>Follow-ups</h3>
              {view.followUps.map((followUp) => (
                <div
                  key={followUp.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 10,
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    padding: '8px 0',
                    borderBottom: '1px solid hsl(var(--border))',
                    fontSize: 13.5,
                  }}
                >
                  <div>
                    <strong>{followUp.title ?? label(followUp.kind)}</strong>{' '}
                    <span className={followUp.status === 'OPEN' ? 'chip' : 'chip match'}>
                      {label(followUp.status)}
                    </span>
                    <div className="muted">
                      Due {fmt(followUp.dueAt)}
                      {followUp.note ? ` · ${followUp.note}` : ''}
                    </div>
                  </div>
                  {followUp.status === 'OPEN' && (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        className="btn ghost small"
                        disabled={busy}
                        onClick={() =>
                          submit(`/api/tracking/follow-ups/${followUp.id}/complete`, {}, 'Follow-up done.')
                        }
                      >
                        <CheckCircle2 size={13} /> Done
                      </button>
                      <button
                        className="btn ghost small"
                        disabled={busy}
                        onClick={() =>
                          submit(`/api/tracking/follow-ups/${followUp.id}/cancel`, {}, 'Follow-up cancelled.')
                        }
                      >
                        <X size={13} /> Cancel
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </>
          )}

          {/* ── Evidence ────────────────────────────────────────────── */}
          {view.evidence.length > 0 && (
            <>
              <h3 style={{ marginTop: 18 }}>Evidence</h3>
              {view.evidence.map((item) => (
                <div
                  key={item.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 10,
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    padding: '8px 0',
                    borderBottom: '1px solid hsl(var(--border))',
                    fontSize: 13.5,
                  }}
                >
                  <div>
                    <strong>{item.label ?? label(item.kind)}</strong>{' '}
                    <span className="chip">{label(item.kind)}</span>
                    {item.externalUrl && (
                      <div>
                        <a href={item.externalUrl} target="_blank" rel="noreferrer noopener">
                          Open evidence <ExternalLink size={12} />
                        </a>
                      </div>
                    )}
                    {item.note && <div className="muted">{item.note}</div>}
                    {item.fileId && <div className="muted">Attached file · {item.fileId}</div>}
                  </div>
                  <button
                    className="btn ghost small"
                    disabled={busy}
                    onClick={() => remove(`/api/tracking/evidence/${item.id}`, 'Evidence removed.')}
                    aria-label="Remove evidence"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </>
          )}

          <p className="muted" style={{ fontSize: 12.5, marginTop: 16, marginBottom: 0 }}>
            Looking for the application you sent? Submission receipts live on the{' '}
            <Link href="/applications">applications page</Link>.
          </p>
        </>
      )}
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────── */
/* Forms                                                                  */
/* ────────────────────────────────────────────────────────────────────── */

function EventForm({
  kind,
  submit,
  jobId,
  busy,
  onCancel,
}: {
  kind: Exclude<ActionKind, 'INTERVIEW' | 'FOLLOW_UP' | 'EVIDENCE' | 'WITHDRAWAL'>;
  submit: SubmitFn;
  jobId: string;
  busy: boolean;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState('');
  const [direction, setDirection] = useState('INBOUND');
  const [channel, setChannel] = useState('EMAIL');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [from, setFrom] = useState('');
  const [occurredAt, setOccurredAt] = useState(toLocalInput());
  const [advanceStage, setAdvanceStage] = useState(true);

  const isNote = kind === 'NOTE';
  const stage = STAGE_FOR_ACTION[kind];
  const titleFor: Record<string, string> = {
    RESPONSE: 'Record an employer response',
    ASSESSMENT: 'Record an assessment',
    OFFER: 'Record an offer',
    REJECTION: 'Record a rejection',
    NOTE: 'Add a private note',
  };

  const save = async () => {
    const payload: any = {
      // The UI uses RESPONSE as the action name; the API kind is EMPLOYER_RESPONSE.
      kind: kind === 'RESPONSE' ? 'EMPLOYER_RESPONSE' : kind,
      title: title.trim() || undefined,
      occurredAt: isoOrUndefined(occurredAt),
    };
    if (!isNote) {
      payload.direction = direction;
      payload.channel = channel;
      payload.subject = subject.trim() || undefined;
      payload.body = body.trim() || undefined;
      payload.from = from.trim() || undefined;
    } else {
      payload.body = body.trim() || undefined;
    }
    if (stage) payload.advanceStage = advanceStage;

    await submit(
      `/api/tracking/${jobId}/events`,
      payload,
      isNote ? 'Private note recorded.' : 'Recorded on your timeline.',
    );
  };

  return (
    <div>
      <h3 style={{ marginTop: 12 }}>{titleFor[kind] ?? 'Record an event'}</h3>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        {isNote
          ? 'Private notes are for you only. They never change the application stage.'
          : 'Record what the employer actually communicated. JobPilot stores it as history; it does not invent the message.'}
      </p>

      <label htmlFor="trk-title">Title (optional)</label>
      <input
        id="trk-title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder={titleFor[kind] ?? 'Short summary'}
        maxLength={200}
      />

      {!isNote && (
        <>
          <div className="grid grid-2" style={{ gap: 10 }}>
            <div>
              <label htmlFor="trk-dir">Direction</label>
              <select id="trk-dir" value={direction} onChange={(e) => setDirection(e.target.value)}>
                <option value="INBOUND">They contacted me</option>
                <option value="OUTBOUND">I contacted them</option>
              </select>
            </div>
            <div>
              <label htmlFor="trk-ch">Channel</label>
              <select id="trk-ch" value={channel} onChange={(e) => setChannel(e.target.value)}>
                <option value="EMAIL">Email</option>
                <option value="PHONE">Phone</option>
                <option value="WEB">Web</option>
                <option value="IN_PERSON">In person</option>
                <option value="TELEGRAM">Telegram</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
          </div>
          <label htmlFor="trk-subject">Subject (optional)</label>
          <input
            id="trk-subject"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="e.g. Interview invitation"
            maxLength={200}
          />
          <label htmlFor="trk-from">From (optional)</label>
          <input
            id="trk-from"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            placeholder="e.g. hr@company.example"
            maxLength={200}
          />
        </>
      )}

      <label htmlFor="trk-body">{isNote ? 'Note' : 'What did they say? (optional)'}</label>
      <textarea
        id="trk-body"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={3}
        maxLength={4000}
      />

      <label htmlFor="trk-when">When did it happen?</label>
      <input
        id="trk-when"
        type="datetime-local"
        value={occurredAt}
        onChange={(e) => setOccurredAt(e.target.value)}
      />

      {stage && (
        <label className="checkbox-line">
          <input
            type="checkbox"
            checked={advanceStage}
            onChange={(e) => setAdvanceStage(e.target.checked)}
          />
          <span style={{ fontWeight: 400, fontSize: 13.5 }}>
            Also move the application to {label(stage)}
          </span>
        </label>
      )}

      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button className="btn small" onClick={save} disabled={busy}>
          {busy ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} Record
        </button>
        <button className="btn ghost small" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function InterviewForm({
  submit,
  jobId,
  busy,
  onCancel,
}: {
  submit: SubmitFn;
  jobId: string;
  busy: boolean;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState('VIDEO');
  const [round, setRound] = useState('1');
  const [scheduledAt, setScheduledAt] = useState(toLocalInput());
  const [durationMins, setDurationMins] = useState('');
  const [timezone, setTimezone] = useState('');
  const [location, setLocation] = useState('');
  const [meetingUrl, setMeetingUrl] = useState('');
  const [interviewer, setInterviewer] = useState('');
  const [notes, setNotes] = useState('');
  const [advanceStage, setAdvanceStage] = useState(true);

  const save = async () => {
    await submit(
      `/api/tracking/${jobId}/interviews`,
      {
        kind,
        round: Number(round) || 1,
        scheduledAt: isoOrUndefined(scheduledAt),
        durationMins: durationMins ? Number(durationMins) : undefined,
        timezone: timezone.trim() || undefined,
        location: location.trim() || undefined,
        meetingUrl: meetingUrl.trim() || undefined,
        interviewer: interviewer.trim() || undefined,
        notes: notes.trim() || undefined,
        advanceStage,
      },
      'Interview added to your timeline.',
    );
  };

  return (
    <div>
      <h3 style={{ marginTop: 12 }}>Add an interview</h3>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        Add an interview because you were invited or have one scheduled. This is your record, not an
        employer status feed.
      </p>

      <div className="grid grid-2" style={{ gap: 10 }}>
        <div>
          <label htmlFor="int-kind">Type</label>
          <select id="int-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            {['PHONE', 'VIDEO', 'ONSITE', 'TECHNICAL', 'HR', 'PANEL', 'OTHER'].map((k) => (
              <option key={k} value={k}>
                {label(k)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="int-round">Round</label>
          <input
            id="int-round"
            type="number"
            min={1}
            value={round}
            onChange={(e) => setRound(e.target.value)}
          />
        </div>
      </div>

      <div className="grid grid-2" style={{ gap: 10 }}>
        <div>
          <label htmlFor="int-when">When</label>
          <input
            id="int-when"
            type="datetime-local"
            value={scheduledAt}
            onChange={(e) => setScheduledAt(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="int-mins">Duration (minutes)</label>
          <input
            id="int-mins"
            type="number"
            min={1}
            value={durationMins}
            onChange={(e) => setDurationMins(e.target.value)}
            placeholder="45"
          />
        </div>
      </div>

      <div className="grid grid-2" style={{ gap: 10 }}>
        <div>
          <label htmlFor="int-tz">Timezone (optional)</label>
          <input
            id="int-tz"
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            placeholder="Africa/Addis_Ababa"
            maxLength={100}
          />
        </div>
        <div>
          <label htmlFor="int-who">Interviewer (optional)</label>
          <input
            id="int-who"
            value={interviewer}
            onChange={(e) => setInterviewer(e.target.value)}
            maxLength={200}
          />
        </div>
      </div>

      <label htmlFor="int-loc">Location (optional)</label>
      <input
        id="int-loc"
        value={location}
        onChange={(e) => setLocation(e.target.value)}
        maxLength={300}
      />

      <label htmlFor="int-url">Meeting link (optional)</label>
      <input
        id="int-url"
        value={meetingUrl}
        onChange={(e) => setMeetingUrl(e.target.value)}
        placeholder="https://…"
        maxLength={500}
      />

      <label htmlFor="int-notes">Notes (optional)</label>
      <textarea
        id="int-notes"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        rows={2}
        maxLength={2000}
      />

      <label className="checkbox-line">
        <input
          type="checkbox"
          checked={advanceStage}
          onChange={(e) => setAdvanceStage(e.target.checked)}
        />
        <span style={{ fontWeight: 400, fontSize: 13.5 }}>Also move the application to Interview</span>
      </label>

      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button className="btn small" onClick={save} disabled={busy}>
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} Add interview
        </button>
        <button className="btn ghost small" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function FollowUpForm({
  submit,
  jobId,
  busy,
  onCancel,
}: {
  submit: SubmitFn;
  jobId: string;
  busy: boolean;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState('FOLLOW_UP');
  const [title, setTitle] = useState('');
  const [dueAt, setDueAt] = useState(toLocalInput(new Date(Date.now() + 7 * 86_400_000)));
  const [note, setNote] = useState('');

  const save = async () => {
    await submit(
      `/api/tracking/${jobId}/follow-ups`,
      {
        kind,
        title: title.trim() || undefined,
        note: note.trim() || undefined,
        dueAt: isoOrUndefined(dueAt),
      },
      'Follow-up scheduled.',
    );
  };

  return (
    <div>
      <h3 style={{ marginTop: 12 }}>Schedule a follow-up</h3>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        A reminder for you: nudge a recruiter, send a thank-you note, or watch a deadline.
      </p>

      <div className="grid grid-2" style={{ gap: 10 }}>
        <div>
          <label htmlFor="fu-kind">Type</label>
          <select id="fu-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            {['FOLLOW_UP', 'THANK_YOU', 'DEADLINE', 'NUDGE', 'OTHER'].map((k) => (
              <option key={k} value={k}>
                {label(k)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="fu-due">Due</label>
          <input
            id="fu-due"
            type="datetime-local"
            value={dueAt}
            onChange={(e) => setDueAt(e.target.value)}
          />
        </div>
      </div>

      <label htmlFor="fu-title">Title (optional)</label>
      <input
        id="fu-title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="e.g. Follow up with the hiring manager"
        maxLength={200}
      />

      <label htmlFor="fu-note">Note (optional)</label>
      <textarea
        id="fu-note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={2}
        maxLength={2000}
      />

      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button className="btn small" onClick={save} disabled={busy || !dueAt}>
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Clock size={14} />} Schedule
        </button>
        <button className="btn ghost small" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function EvidenceForm({
  api,
  submit,
  jobId,
  busy,
  onCancel,
}: {
  api: Api;
  submit: SubmitFn;
  jobId: string;
  busy: boolean;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState('EMAIL_SCREENSHOT');
  const [labelText, setLabelText] = useState('');
  const [mode, setMode] = useState<'LINK' | 'NOTE' | 'CV'>('LINK');
  const [externalUrl, setExternalUrl] = useState('');
  const [note, setNote] = useState('');
  const [cvId, setCvId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api('/api/profile/cv')
      .then((cv: any) => {
        if (!cancelled) setCvId(cv?.id ?? null);
      })
      .catch(() => {
        if (!cancelled) setCvId(null);
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  const save = async () => {
    const payload: any = { kind, label: labelText.trim() || undefined };
    if (mode === 'LINK') payload.externalUrl = externalUrl.trim() || undefined;
    if (mode === 'NOTE') payload.note = note.trim() || undefined;
    if (mode === 'CV') payload.fileId = cvId ?? undefined;

    await submit(`/api/tracking/${jobId}/evidence`, payload, 'Evidence attached.');
  };

  return (
    <div>
      <h3 style={{ marginTop: 12 }}>Attach supporting evidence</h3>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        Keep a link, a note, or your CV next to this application. JobPilot only stores what you attach.
      </p>

      <div className="grid grid-2" style={{ gap: 10 }}>
        <div>
          <label htmlFor="ev-kind">Type</label>
          <select id="ev-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            {[
              'EMAIL_SCREENSHOT',
              'OFFER_LETTER',
              'INTERVIEW_NOTES',
              'RECEIPT',
              'CV',
              'LINK',
              'NOTE',
              'OTHER',
            ].map((k) => (
              <option key={k} value={k}>
                {label(k)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="ev-label">Label (optional)</label>
          <input
            id="ev-label"
            value={labelText}
            onChange={(e) => setLabelText(e.target.value)}
            placeholder="e.g. Offer email"
            maxLength={200}
          />
        </div>
      </div>

      <label htmlFor="ev-mode">Evidence source</label>
      <select
        id="ev-mode"
        value={mode}
        onChange={(e) => setMode(e.target.value as 'LINK' | 'NOTE' | 'CV')}
      >
        <option value="LINK">A link</option>
        <option value="NOTE">A note</option>
        <option value="CV">My current CV file</option>
      </select>

      {mode === 'LINK' && (
        <>
          <label htmlFor="ev-url">Link</label>
          <input
            id="ev-url"
            value={externalUrl}
            onChange={(e) => setExternalUrl(e.target.value)}
            placeholder="https://…"
            maxLength={2000}
          />
        </>
      )}
      {mode === 'NOTE' && (
        <>
          <label htmlFor="ev-note">Note</label>
          <textarea
            id="ev-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            maxLength={2000}
          />
        </>
      )}
      {mode === 'CV' && (
        <p className="muted" style={{ fontSize: 13 }}>
          {cvId ? 'Your current CV file will be attached.' : 'You have no CV file on your profile yet.'}
        </p>
      )}

      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button
          className="btn small"
          onClick={save}
          disabled={busy || (mode === 'LINK' && !externalUrl.trim()) || (mode === 'NOTE' && !note.trim()) || (mode === 'CV' && !cvId)}
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} Attach
        </button>
        <button className="btn ghost small" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function WithdrawalFlow({
  api,
  jobId,
  plan,
  busy,
  setBusy,
  setErr,
  setFlash,
  onDone,
  onCancel,
}: {
  api: Api;
  jobId: string;
  plan: WithdrawalPlan;
  busy: boolean;
  setBusy: (value: boolean) => void;
  setErr: (value: string | null) => void;
  setFlash: (value: string | null) => void;
  onDone: () => Promise<void>;
  onCancel: () => void;
}) {
  const [sent, setSent] = useState(false);
  const [note, setNote] = useState('');
  const [reference, setReference] = useState('');
  const [copied, setCopied] = useState(false);

  const confirm = async () => {
    setBusy(true);
    setErr(null);
    setFlash(null);
    try {
      await api(`/api/tracking/${jobId}/withdrawal/confirm`, {
        method: 'POST',
        body: JSON.stringify({
          sent: true,
          note: note.trim() || undefined,
          reference: reference.trim() || undefined,
        }),
      });
      await onDone();
      setFlash('Withdrawal recorded. JobPilot noted that you sent it yourself.');
    } catch (e: any) {
      setErr(e?.message ?? 'Could not record the withdrawal');
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(plan.suggestedMessage);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="notice-amber" style={{ marginTop: 14 }}>
      <h3 style={{ marginTop: 4 }}>Withdrawing is something you do, not something JobPilot does</h3>
      <p style={{ marginTop: 0, fontSize: 13.5 }}>{plan.note}</p>

      <div style={{ fontSize: 13.5 }}>
        <strong>Official channel</strong>
        <div className="muted">
          {plan.channel.type === 'EMAIL'
            ? `Email ${plan.channel.email ?? ''}`
            : plan.channel.type === 'WEB'
              ? 'The employer’s application page'
              : plan.channel.type === 'TELEGRAM'
                ? 'The employer’s Telegram post'
                : 'No official channel recorded — use the contact details in the posting.'}
        </div>
        {plan.channel.url && (
          <a href={plan.channel.url} target="_blank" rel="noreferrer noopener">
            Open the official channel <ExternalLink size={12} />
          </a>
        )}
        {plan.channel.email && (
          <div>
            <a href={`mailto:${plan.channel.email}`}>Email the employer</a>
          </div>
        )}
      </div>

      <label htmlFor="wd-msg">Suggested message (copy it into your email or note)</label>
      <textarea id="wd-msg" value={plan.suggestedMessage} readOnly rows={7} />
      <button className="btn ghost small" style={{ marginTop: 6 }} onClick={copy} type="button">
        <Copy size={13} /> {copied ? 'Copied' : 'Copy message'}
      </button>

      <label htmlFor="wd-ref">Reference (optional)</label>
      <input
        id="wd-ref"
        value={reference}
        onChange={(e) => setReference(e.target.value)}
        placeholder="confirmation number or message id"
        maxLength={200}
      />
      <label htmlFor="wd-note">Note (optional)</label>
      <input
        id="wd-note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="e.g. sent from my inbox"
        maxLength={1000}
      />

      <label className="checkbox-line">
        <input type="checkbox" checked={sent} onChange={(e) => setSent(e.target.checked)} />
        <span style={{ fontWeight: 400, fontSize: 13.5 }}>
          I sent this withdrawal myself through the official channel.
        </span>
      </label>

      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn small" onClick={confirm} disabled={busy || !sent}>
          {busy ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} Record
          withdrawal
        </button>
        <button className="btn ghost small" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </div>
  );
}
