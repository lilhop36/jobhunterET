import { BadRequestException } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';

import { decodeCursor } from '../../common/utils/keyset';
import { TrackingController } from './tracking.controller';
import { TrackingService } from './tracking.service';

/**
 * Phase 11.4: paginated follow-up listing.
 *
 * These tests pin the read contract the MCP `list_pending_followups` tool relies
 * on: account-scoped rows, `dueAt ASC, id ASC`, keyset pagination with no
 * duplicates, and a 400 for a cursor that cannot be trusted.
 */

function followUp(
  id: string,
  dueAt: string,
  overrides: Record<string, unknown> = {},
): any {
  return {
    id,
    userId: 'user-a',
    jobId: 'job-1',
    applicationId: null,
    kind: 'FOLLOW_UP',
    title: `Follow up ${id}`,
    note: null,
    dueAt: new Date(dueAt),
    status: 'OPEN',
    completedAt: null,
    source: 'CANDIDATE',
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
    updatedAt: new Date('2026-11-01T00:00:00.000Z'),
    job: { id: 'job-1', title: 'Backend Engineer', company: 'ACME' },
    ...overrides,
  };
}

/** Minimal in-memory execution of the Prisma query shape the service builds. */
function executeQuery(rows: any[], args: any): any[] {
  let matched = rows.filter(
    (row) => row.userId === args.where.userId && row.status === args.where.status,
  );

  const keyset = args.where.AND?.[0];
  if (keyset?.OR) {
    const [afterKey, tie] = keyset.OR as [
      { dueAt: { gt: string } },
      { dueAt: string; id: { gt: string } },
    ];
    const after = Date.parse(afterKey.dueAt.gt);
    const tieTime = Date.parse(tie.dueAt);
    matched = matched.filter(
      (row) =>
        row.dueAt.getTime() > after ||
        (row.dueAt.getTime() === tieTime && row.id > tie.id.gt),
    );
  }

  matched.sort((a, b) => +a.dueAt - +b.dueAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return matched.slice(0, args.take);
}

function makeService(rows: any[] = [], overrides: Record<string, unknown> = {}) {
  const findMany = jest.fn(async (args: any) =>
    overrides['rows'] ? overrides['rows'] : executeQuery(rows, args),
  );
  const prisma: any = {
    applicationFollowUp: { findMany },
    parseJson: (v: any) => (typeof v === 'string' ? JSON.parse(v) : v),
  };
  const service = new TrackingService(prisma, {} as any);
  return { service, findMany };
}

const NOW = Date.parse('2026-11-04T12:00:00.000Z');

describe('GET /api/tracking/follow-ups', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('defaults to OPEN and includes overdue and future follow-ups', async () => {
    const { service, findMany } = makeService([
      followUp('open-overdue', '2026-10-01T09:00:00.000Z'),
      followUp('open-future', '2026-12-01T09:00:00.000Z'),
      followUp('done-past', '2026-10-02T09:00:00.000Z', { status: 'DONE' }),
    ]);

    const page = await service.listFollowUps('user-a');

    expect(page.items.map((item: any) => item.id)).toEqual(['open-overdue', 'open-future']);
    expect(page.hasMore).toBe(false);
    expect(page.nextCursor).toBeNull();
    expect(findMany.mock.calls[0][0]).toMatchObject({
      where: { userId: 'user-a', status: 'OPEN' },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      take: 51,
    });
  });

  it('returns the follow-up fields plus the job display fields', async () => {
    const { service } = makeService([followUp('f1', '2026-10-01T09:00:00.000Z')]);

    const [item] = (await service.listFollowUps('user-a')).items;

    expect(item).toMatchObject({
      id: 'f1',
      jobId: 'job-1',
      kind: 'FOLLOW_UP',
      status: 'OPEN',
      job: { id: 'job-1', title: 'Backend Engineer', company: 'ACME' },
    });
    expect(item).not.toHaveProperty('userId');
  });

  it('orders by dueAt then id, so equal due dates are deterministic', async () => {
    const { service } = makeService([
      followUp('b', '2026-10-01T09:00:00.000Z'),
      followUp('a', '2026-10-01T09:00:00.000Z'),
      followUp('c', '2026-09-30T09:00:00.000Z'),
    ]);

    const page = await service.listFollowUps('user-a');
    expect(page.items.map((item: any) => item.id)).toEqual(['c', 'a', 'b']);
  });

  it('paginates with a stable cursor and no duplicates or omissions', async () => {
    const rows = Array.from({ length: 5 }, (_, index) =>
      followUp(`f${index + 1}`, `2026-10-0${index + 1}T09:00:00.000Z`),
    );
    const { service } = makeService(rows);

    const first = await service.listFollowUps('user-a', { limit: '2' });
    expect(first.items.map((item: any) => item.id)).toEqual(['f1', 'f2']);
    expect(first.hasMore).toBe(true);
    expect(first.nextCursor).toEqual(expect.any(String));

    const second = await service.listFollowUps('user-a', {
      limit: '2',
      cursor: first.nextCursor!,
    });
    expect(second.items.map((item: any) => item.id)).toEqual(['f3', 'f4']);
    expect(second.hasMore).toBe(true);

    const third = await service.listFollowUps('user-a', {
      limit: '2',
      cursor: second.nextCursor!,
    });
    expect(third.items.map((item: any) => item.id)).toEqual(['f5']);
    expect(third.hasMore).toBe(false);
    expect(third.nextCursor).toBeNull();

    const seen = [...first.items, ...second.items, ...third.items].map((item: any) => item.id);
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
  });

  it('keeps tie-broken pagination stable for identical due dates', async () => {
    const due = '2026-10-01T09:00:00.000Z';
    const { service } = makeService([
      followUp('a', due),
      followUp('b', due),
      followUp('c', due),
      followUp('d', due),
    ]);

    const first = await service.listFollowUps('user-a', { limit: '2' });
    const second = await service.listFollowUps('user-a', {
      limit: '2',
      cursor: first.nextCursor!,
    });

    expect(first.items.map((item: any) => item.id)).toEqual(['a', 'b']);
    expect(second.items.map((item: any) => item.id)).toEqual(['c', 'd']);
    expect(decodeCursor(first.nextCursor!)).toEqual({ dueAt: due, id: 'b' });
  });

  it('filters by status and accepts it case-insensitively', async () => {
    const rows = [
      followUp('open', '2026-10-01T09:00:00.000Z'),
      followUp('done', '2026-10-02T09:00:00.000Z', { status: 'DONE' }),
      followUp('cancelled', '2026-10-03T09:00:00.000Z', { status: 'CANCELLED' }),
    ];
    const { service } = makeService(rows);

    expect((await service.listFollowUps('user-a', { status: 'done' })).items.map((i: any) => i.id)).toEqual(['done']);
    expect((await service.listFollowUps('user-a', { status: 'CANCELLED' })).items.map((i: any) => i.id)).toEqual(['cancelled']);
  });

  it('returns an empty page rather than an error', async () => {
    const { service } = makeService([]);
    await expect(service.listFollowUps('user-a')).resolves.toEqual({
      items: [],
      nextCursor: null,
      hasMore: false,
    });
  });

  it.each(['not-a-cursor', Buffer.from('{"id":"x"}').toString('base64url'), Buffer.from('{"dueAt":"nope","id":"x"}').toString('base64url')])(
    'rejects an invalid cursor: %s',
    async (cursor) => {
      const { service } = makeService([]);
      await expect(service.listFollowUps('user-a', { cursor })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    },
  );

  it('rejects an unknown status', async () => {
    const { service } = makeService([]);
    await expect(service.listFollowUps('user-a', { status: 'ARCHIVED' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('clamps the limit to 1..100 with 50 as the default', async () => {
    const below = makeService([]);
    await below.service.listFollowUps('user-a', { limit: '0' });
    expect(below.findMany.mock.calls[0][0].take).toBe(51);

    const above = makeService([]);
    await above.service.listFollowUps('user-a', { limit: '500' });
    expect(above.findMany.mock.calls[0][0].take).toBe(101);

    const invalid = makeService([]);
    await invalid.service.listFollowUps('user-a', { limit: 'abc' });
    expect(invalid.findMany.mock.calls[0][0].take).toBe(51);
  });

  it('never reads another account’s follow-ups, even with a foreign cursor', async () => {
    const rows = [
      followUp('a1', '2026-10-01T09:00:00.000Z', { userId: 'user-a' }),
      followUp('b1', '2026-10-02T09:00:00.000Z', { userId: 'user-b' }),
      followUp('a2', '2026-10-03T09:00:00.000Z', { userId: 'user-a' }),
    ];
    const { service, findMany } = makeService(rows);

    const page = await service.listFollowUps('user-a', { limit: '1' });
    expect(page.items.map((item: any) => item.id)).toEqual(['a1']);

    const foreignCursor = Buffer.from(
      JSON.stringify({ dueAt: '2026-10-02T09:00:00.000Z', id: 'b1' }),
    ).toString('base64url');
    const next = await service.listFollowUps('user-a', {
      limit: '10',
      cursor: foreignCursor,
    });

    expect(next.items.map((item: any) => item.id)).toEqual(['a2']);
    expect(findMany.mock.calls.map((call) => call[0].where.userId)).toEqual(['user-a', 'user-a']);
  });

  it('keeps the static route ahead of the dynamic job route', () => {
    const methods = Object.getOwnPropertyNames(TrackingController.prototype);
    expect(Reflect.getMetadata(PATH_METADATA, TrackingController.prototype.listFollowUps)).toBe(
      'follow-ups',
    );
    expect(methods.indexOf('listFollowUps')).toBeLessThan(methods.indexOf('view'));
  });
});
