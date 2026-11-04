'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarClock, Clock, Loader2, TriangleAlert } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { ErrorBox } from '../lib/ui';

/**
 * Dashboard summary for candidate-controlled tracking (Phase 10).
 *
 * Every number comes from what the candidate recorded. An imported suggestion
 * that has not been confirmed is counted separately and never inflates a rate.
 */

interface Overview {
  applied: number;
  analytics: {
    submitted: number;
    responded: number;
    interviewed: number;
    offers: number;
    rejected: number;
    withdrawn: number;
    outcomes: number;
    responseRate: number;
    interviewRate: number;
    offerRate: number;
    outcomeRate: number;
  };
  stageCounts: Record<string, number>;
  upcomingInterviews: {
    id: string;
    jobId: string;
    round: number;
    kind: string;
    scheduledAt: string | null;
    status: string;
  }[];
  openFollowUps: number;
  dueFollowUps: {
    id: string;
    jobId: string;
    title: string | null;
    kind: string;
    dueAt: string;
    status: string;
  }[];
  unconfirmedCount: number;
}

const pct = (value: number) => `${Math.round(value * 100)}%`;

export function TrackingOverview() {
  const { api } = useAuth();
  const [data, setData] = useState<Overview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api('/api/tracking')
      .then((overview: Overview) => {
        if (!cancelled) {
          setData(overview);
          setErr(null);
        }
      })
      .catch((e: any) => {
        if (!cancelled) setErr(e?.message ?? 'Could not load application analytics');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  if (loading) {
    return (
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Application tracking</h2>
        <p className="muted" style={{ margin: 0 }}>
          <Loader2 size={15} className="animate-spin" /> Loading your recorded progress…
        </p>
      </div>
    );
  }

  if (err || !data) {
    return (
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Application tracking</h2>
        <ErrorBox msg={err ?? 'Application analytics unavailable'} />
      </div>
    );
  }

  return (
    <div className="card">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          gap: 12,
          alignItems: 'flex-start',
          flexWrap: 'wrap',
        }}
      >
        <div>
          <h2 style={{ margin: 0 }}>Application tracking</h2>
          <p className="muted" style={{ margin: '4px 0 0', maxWidth: 760 }}>
            These numbers reflect what you recorded. JobPilot never infers a reply, interview, offer or
            rejection, so nothing here is a guess.
          </p>
        </div>
        {data.unconfirmedCount > 0 && (
          <span className="chip miss">
            <TriangleAlert size={12} style={{ verticalAlign: 'text-bottom' }} /> {data.unconfirmedCount}{' '}
            to review
          </span>
        )}
      </div>

      <div className="grid grid-4" style={{ marginTop: 14 }}>
        <div className="stat">
          <div className="num">{data.analytics.submitted}</div>
          <div className="lbl">Applied</div>
        </div>
        <div className="stat">
          <div className="num">{data.analytics.responded}</div>
          <div className="lbl">Employers who replied</div>
        </div>
        <div className="stat">
          <div className="num">{data.analytics.interviewed}</div>
          <div className="lbl">Interviews</div>
        </div>
        <div className="stat">
          <div className="num">{data.analytics.offers}</div>
          <div className="lbl">Offers</div>
        </div>
      </div>

      <div className="grid grid-4" style={{ marginTop: 4 }}>
        <div className="muted" style={{ fontSize: 13 }}>
          Response rate <strong>{pct(data.analytics.responseRate)}</strong>
        </div>
        <div className="muted" style={{ fontSize: 13 }}>
          Interview rate <strong>{pct(data.analytics.interviewRate)}</strong>
        </div>
        <div className="muted" style={{ fontSize: 13 }}>
          Offer rate <strong>{pct(data.analytics.offerRate)}</strong>
        </div>
        <div className="muted" style={{ fontSize: 13 }}>
          Closed outcomes <strong>{data.analytics.outcomes}</strong>
        </div>
      </div>

      {data.dueFollowUps.length > 0 && (
        <>
          <h3 style={{ marginTop: 18 }}>
            <Clock size={14} style={{ verticalAlign: 'text-bottom' }} /> Follow-ups due
          </h3>
          {data.dueFollowUps.map((followUp) => (
            <div
              key={followUp.id}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
                padding: '8px 0',
                borderBottom: '1px solid hsl(var(--border))',
                fontSize: 13.5,
              }}
            >
              <div>
                <strong>{followUp.title ?? followUp.kind.replace(/_/g, ' ').toLowerCase()}</strong>
                <div className="muted">Due {new Date(followUp.dueAt).toLocaleString()}</div>
              </div>
              <Link href={`/jobs/${followUp.jobId}#application-tracking`} className="btn ghost small">
                Open application
              </Link>
            </div>
          ))}
        </>
      )}

      {data.upcomingInterviews.length > 0 && (
        <>
          <h3 style={{ marginTop: 18 }}>
            <CalendarClock size={14} style={{ verticalAlign: 'text-bottom' }} /> Upcoming interviews
          </h3>
          {data.upcomingInterviews.map((interview) => (
            <div
              key={interview.id}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
                padding: '8px 0',
                borderBottom: '1px solid hsl(var(--border))',
                fontSize: 13.5,
              }}
            >
              <div>
                <strong>
                  Round {interview.round} · {interview.kind.replace(/_/g, ' ').toLowerCase()}
                </strong>
                <div className="muted">{new Date(interview.scheduledAt ?? '').toLocaleString()}</div>
              </div>
              <Link href={`/jobs/${interview.jobId}#application-tracking`} className="btn ghost small">
                Open application
              </Link>
            </div>
          ))}
        </>
      )}

      {data.openFollowUps > 0 && data.dueFollowUps.length === 0 && (
        <p className="muted" style={{ fontSize: 13, marginTop: 14, marginBottom: 0 }}>
          {data.openFollowUps} follow-up{data.openFollowUps === 1 ? '' : 's'} scheduled, none due in the
          next 24 hours.
        </p>
      )}
    </div>
  );
}
