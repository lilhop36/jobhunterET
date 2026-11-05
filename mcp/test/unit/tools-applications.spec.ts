import { describe, expect, it, vi } from 'vitest';

import type { McpServer } from '@modelcontextprotocol/server';
import type { ApiClient } from '../../src/api-client.js';
import { loadConfig } from '../../src/config.js';
import { createLogger } from '../../src/logger.js';
import { RateLimiter } from '../../src/rate-limit.js';
import type { ServerDependencies } from '../../src/server.js';
import {
  getApplicationTimelineInput,
  listApplicationsInput,
  listPendingFollowUpsInput,
  listUpcomingInterviewsInput,
  registerApplicationTools,
} from '../../src/tools/applications.js';
import {
  boardFixture,
  followUpPageFixture,
  overviewFixture,
  timelineViewFixture,
} from '../helpers/fixtures.js';

function makeDeps(routes: Record<string, unknown>): ServerDependencies {
  return {
    config: loadConfig({}),
    log: createLogger('error', () => undefined),
    limiter: new RateLimiter({ maxCallsPerMinute: 60, maxMutationsPerMinute: 20, maxConcurrent: 4 }),
    api: {
      get: vi.fn(async (path: string) => {
        const entry = Object.entries(routes).find(([prefix]) => path.startsWith(prefix));
        if (!entry) throw new Error(`unexpected path ${path}`);
        return typeof entry[1] === 'function' ? (entry[1] as (p: string) => unknown)(path) : entry[1];
      }),
      post: vi.fn(),
      request: vi.fn(),
    } as unknown as ApiClient,
  };
}

interface CapturedTool {
  cb: (args: unknown) => Promise<{ isError?: true; content: Array<{ text: string }>; structuredContent?: Record<string, unknown> }>;
}

function captureServer() {
  const tools = new Map<string, CapturedTool>();
  const server = {
    registerTool: (name: string, _config: unknown, cb: CapturedTool['cb']) => {
      tools.set(name, { cb });
      return {};
    },
  } as unknown as McpServer;
  return { server, tools };
}

function apiGet(deps: ServerDependencies): ReturnType<typeof vi.fn> {
  return deps.api.get as unknown as ReturnType<typeof vi.fn>;
}

describe('application tool input validation', () => {
  it('rejects identity arguments, unknown keys and bad limits', () => {
    for (const schema of [listApplicationsInput, listUpcomingInterviewsInput]) {
      expect(schema.safeParse({ userId: 'u1' }).success).toBe(false);
    }
    expect(getApplicationTimelineInput.safeParse({ jobId: 'job-1' }).success).toBe(true);
    expect(getApplicationTimelineInput.safeParse({ jobId: 'job-1', limit: 101 }).success).toBe(false);
    expect(listPendingFollowUpsInput.safeParse({ status: 'DONE' }).success).toBe(false);
    expect(listPendingFollowUpsInput.safeParse({ limit: 0 }).success).toBe(false);
    expect(getApplicationTimelineInput.parse({ jobId: 'job-1' })).toMatchObject({ limit: 50 });
  });
});

describe('list_applications', () => {
  it('maps the board without parameters and counts discovered rows', async () => {
    const deps = makeDeps({ '/applications': boardFixture() });
    const { server, tools } = captureServer();
    registerApplicationTools(server, deps);

    const result = await tools.get('list_applications')!.cb({});
    expect(apiGet(deps).mock.calls[0]![0]).toBe('/applications');

    const payload = result.structuredContent!;
    expect(payload['savedCount']).toBe(1);
    expect(payload['discoveredCount']).toBe(1);
    expect(payload['total']).toBe(2);
    expect(payload['truncated']).toBe(false);
    expect((payload['applications'] as Record<string, unknown>[])[0]).toMatchObject({
      jobId: 'job-1',
      stage: 'APPLIED',
      version: 3,
      allowedTransitions: ['UNDER_REVIEW', 'WITHDRAWN'],
    });
  });

  it('caps the list at 100 rows and reports the truncation', async () => {
    const apps = Array.from({ length: 105 }, (_, i) => ({
      jobId: `job-${i + 1}`,
      title: `Role ${i + 1}`,
      company: 'ACME',
      location: 'Addis Ababa',
      stage: 'SAVED',
      stageSince: null,
      followUp: null,
      version: 1,
      allowedTransitions: ['APPLIED'],
    }));
    const deps = makeDeps({ '/applications': boardFixture({ applications: apps, savedCount: 105 }) });
    const { server, tools } = captureServer();
    registerApplicationTools(server, deps);

    const payload = (await tools.get('list_applications')!.cb({})).structuredContent!;
    expect((payload['applications'] as unknown[]).length).toBe(100);
    expect(payload['total']).toBe(105);
    expect(payload['truncated']).toBe(true);
  });
});

describe('get_application_timeline', () => {
  it('maps the tracking view, caps collections and reports counts', async () => {
    const deps = makeDeps({ '/tracking/': timelineViewFixture() });
    const { server, tools } = captureServer();
    registerApplicationTools(server, deps);

    const result = await tools.get('get_application_timeline')!.cb(getApplicationTimelineInput.parse({ jobId: 'job/1' }));
    expect(apiGet(deps).mock.calls[0]![0]).toBe('/tracking/job%2F1');

    const payload = result.structuredContent!;
    expect(payload['stage']).toBe('APPLIED');
    expect(payload['timelineTruncated']).toBe(true);
    expect((payload['timeline'] as unknown[]).length).toBe(50);

    const collections = payload['collections'] as Record<string, { total: number; returned: number; truncated: boolean }>;
    expect(collections['timeline']).toEqual({ total: 60, returned: 50, truncated: true });
    expect(collections['interviews']).toEqual({ total: 1, returned: 1, truncated: false });
    expect(collections['unconfirmed']).toEqual({ total: 1, returned: 1, truncated: false });
    expect(payload['note']).toContain('candidate-reported, not employer-verified');
  });

  it('allowlists event details and truncates long bodies with metadata', async () => {
    const deps = makeDeps({ '/tracking/': timelineViewFixture() });
    const { server, tools } = captureServer();
    registerApplicationTools(server, deps);

    const view = timelineViewFixture() as any;
    view.timeline[0] = {
      ...view.timeline[0],
      detail: {
        direction: 'INBOUND',
        channel: 'EMAIL',
        subject: 'Offer',
        from: 'HR at ACME',
        body: 'b'.repeat(3_000),
        internalPath: '/var/secret',
        userId: 'user-1',
      },
    };
    (deps.api.get as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => view);

    const payload = (await tools.get('get_application_timeline')!.cb(getApplicationTimelineInput.parse({ jobId: 'job-1' }))).structuredContent!;
    const event = (payload['timeline'] as Record<string, unknown>[])[0]! as Record<string, any>;
    expect(event['detail']['body'].length).toBe(2_000);
    expect(event['detail']['bodyTruncated']).toBe(true);
    expect(event['detail']['bodyOriginalLength']).toBe(3_000);
    expect(event['detail']['bodyLimit']).toBe(2_000);
    expect(event['detail']).not.toHaveProperty('internalPath');
    expect(event['detail']).not.toHaveProperty('userId');
    expect(event['detail']['direction']).toBe('INBOUND');
    expect(event['detail']['from']).toBe('HR at ACME');
  });

  it('truncates interview notes and follow-up notes with metadata', async () => {
    const deps = makeDeps({ '/tracking/': timelineViewFixture() });
    const { server, tools } = captureServer();
    registerApplicationTools(server, deps);

    const payload = (await tools.get('get_application_timeline')!.cb(getApplicationTimelineInput.parse({ jobId: 'job-1' }))).structuredContent!;
    const interview = (payload['interviews'] as Record<string, any>[])[0]!;
    expect(interview['notes'].length).toBe(1_000);
    expect(interview['notesTruncated']).toBe(true);
    expect(interview['notesLimit']).toBe(1_000);

    const followUp = (payload['followUps'] as Record<string, any>[])[0]!;
    expect(followUp['note'].length).toBe(1_000);
    expect(followUp['noteTruncated']).toBe(true);
    expect(followUp['noteOriginalLength']).toBeGreaterThan(1_000);

    const evidence = (payload['evidence'] as Record<string, any>[])[0]!;
    expect(evidence).not.toHaveProperty('filePath');
  });

  it('keeps the confirmed submission entry and the unconfirmed list separate', async () => {
    const deps = makeDeps({ '/tracking/': timelineViewFixture() });
    const { server, tools } = captureServer();
    registerApplicationTools(server, deps);

    const payload = (await tools.get('get_application_timeline')!.cb(getApplicationTimelineInput.parse({ jobId: 'job-1' }))).structuredContent!;
    expect(payload['submission']).toMatchObject({
      kind: 'SUBMITTED',
      confidence: 'CONFIRMED',
      detail: { reference: 'REF-1', mode: 'MANUAL', channel: 'WEB' },
    });
    const unconfirmed = payload['unconfirmed'] as Record<string, unknown>[];
    expect(unconfirmed[0]!['confidence']).toBe('UNCONFIRMED');
  });
});

describe('list_upcoming_interviews', () => {
  it('returns the backend list with mayBeTruncated=false under the cap', async () => {
    const deps = makeDeps({ '/tracking': overviewFixture() });
    const { server, tools } = captureServer();
    registerApplicationTools(server, deps);

    const result = await tools.get('list_upcoming_interviews')!.cb({});
    expect(apiGet(deps).mock.calls[0]![0]).toBe('/tracking');

    const payload = result.structuredContent!;
    expect(payload['limit']).toBe(10);
    expect(payload['mayBeTruncated']).toBe(false);
    expect((payload['interviews'] as unknown[]).length).toBe(1);
    expect((payload['interviews'] as Record<string, any>[])[0]!['scheduledAt']).toBe(
      '2026-11-20T14:00:00.000Z',
    );
  });

  it('sets mayBeTruncated when the 10-interview cap is reached', async () => {
    const interviews = Array.from({ length: 10 }, (_, i) => ({
      id: `iv-${i + 1}`,
      jobId: 'job-1',
      round: 1,
      kind: 'VIDEO',
      scheduledAt: `2026-11-${10 + i}T14:00:00.000Z`,
      durationMins: 45,
      timezone: null,
      location: null,
      meetingUrl: null,
      interviewer: null,
      status: 'CONFIRMED',
      outcome: 'PENDING',
      notes: null,
      source: 'CANDIDATE',
      confidence: 'CONFIRMED',
      confirmedAt: null,
      createdAt: '2026-11-01T09:00:00.000Z',
      updatedAt: '2026-11-01T09:00:00.000Z',
    }));
    const deps = makeDeps({ '/tracking': overviewFixture({ upcomingInterviews: interviews }) });
    const { server, tools } = captureServer();
    registerApplicationTools(server, deps);

    const payload = (await tools.get('list_upcoming_interviews')!.cb({})).structuredContent!;
    expect(payload['mayBeTruncated']).toBe(true);
    expect((payload['interviews'] as unknown[]).length).toBe(10);
  });
});

describe('list_pending_followups', () => {
  it('always requests OPEN follow-ups and passes the cursor through', async () => {
    const deps = makeDeps({ '/tracking/follow-ups': followUpPageFixture() });
    const { server, tools } = captureServer();
    registerApplicationTools(server, deps);

    const result = await tools.get('list_pending_followups')!.cb({ limit: 50, cursor: 'tok' });
    expect(apiGet(deps).mock.calls[0]![0]).toBe('/tracking/follow-ups?status=OPEN&limit=50&cursor=tok');

    const payload = result.structuredContent!;
    expect(payload['hasMore']).toBe(false);
    expect(payload['nextCursor']).toBeNull();
    const items = payload['items'] as Record<string, any>[];
    expect(items[0]!['job']).toEqual({ id: 'job-1', title: 'Backend Engineer', company: 'ACME' });
    expect(items[0]!['dueAt']).toBe('2026-11-10T09:00:00.000Z');
  });

  it('propagates hasMore for further pages', async () => {
    const deps = makeDeps({
      '/tracking/follow-ups': followUpPageFixture({ hasMore: true, nextCursor: 'next' }),
    });
    const { server, tools } = captureServer();
    registerApplicationTools(server, deps);

    const payload = (await tools.get('list_pending_followups')!.cb({})).structuredContent!;
    expect(payload['hasMore']).toBe(true);
    expect(payload['nextCursor']).toBe('next');
  });
});
