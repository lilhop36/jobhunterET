import { NotFoundException, BadRequestException } from '@nestjs/common';
import { SourcesService } from './sources.service';
import { RawJob } from './adapters/job-source.adapter';

function rawJob(overrides: Partial<RawJob> = {}): RawJob {
  return {
    title: 'Backend Developer',
    company: 'Acme',
    location: 'Addis Ababa, Ethiopia',
    locationClass: 'ETHIOPIA_LOCAL',
    employmentType: 'FULL_TIME',
    experienceLevel: 'ENTRY',
    workPlace: 'ONSITE',
    skills: ['Node.js', 'TypeScript'],
    url: 'https://example.com/job/1',
    sourceJobId: 'rw-1',
    postedDate: new Date(),
    parseConfidence: 88,
    ...overrides,
  };
}

function createService() {
  const prisma: any = {
    jobSource: { findUnique: jest.fn(), update: jest.fn(), findMany: jest.fn() },
    job: { findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn().mockResolvedValue({ id: 'j-new' }), update: jest.fn(), updateMany: jest.fn() },
    jobSourceListing: {
      upsert: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
    },
    skill: { upsert: jest.fn().mockResolvedValue({ id: 'skill-1' }) },
    sourceRun: { create: jest.fn().mockResolvedValue({}) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
    json: jest.fn((v: any) => JSON.stringify(v)),
    parseJson: jest.fn((v: any) => {
      if (typeof v === 'string') try { return JSON.parse(v); } catch { return v; }
      return v;
    }),
    jsonArray: jest.fn((v: any) => JSON.stringify(v ?? [])),
    bool: jest.fn((v: any) => v ? 1 : 0),
  };
  const matching: any = {
    recalculate: jest.fn().mockResolvedValue(0),
    matchUnmatchedJobs: jest.fn().mockResolvedValue({
      jobsEvaluated: 0,
      usersProcessed: 0,
      matchesCreated: 0,
      aboveThreshold: 0,
      sent: 0,
      toInbox: 0,
      skipped: 0,
    }),
  };
  const reliefweb: any = { sourceId: 'reliefweb', fetchJobs: jest.fn() };
  const remotive: any = { sourceId: 'remotive', fetchJobs: jest.fn() };
  const arbeitnow: any = { sourceId: 'arbeitnow', fetchJobs: jest.fn() };
  const ethiongojobs: any = { sourceId: 'ethiongojobs', fetchJobs: jest.fn() };
  const geezjobs: any = { sourceId: 'geezjobs', fetchJobs: jest.fn() };
  const ethiojobs: any = { sourceId: 'ethiojobs', fetchJobs: jest.fn() };
  const jobicy: any = { sourceId: 'jobicy', fetchJobs: jest.fn() };
  const remoteok: any = { sourceId: 'remoteok', fetchJobs: jest.fn() };
  const landingjobs: any = { sourceId: 'landingjobs', fetchJobs: jest.fn() };
  const etcareers: any = { sourceId: 'etcareers', fetchJobs: jest.fn() };
  const hagerejobs: any = { sourceId: 'hagerejobs', fetchJobs: jest.fn() };
  const elelana: any = { sourceId: 'elelana', fetchJobs: jest.fn() };
  const events: any = { pushToUser: jest.fn() };
  const service = new SourcesService(prisma, matching, events, reliefweb, remotive, arbeitnow, ethiongojobs, geezjobs, ethiojobs, jobicy, remoteok, landingjobs, etcareers, hagerejobs, elelana, []);
  return { service, prisma, matching, reliefweb, remotive };
}

describe('SourcesService.collect — FR-015 ghost detection via reconciliation', () => {
  it('increments missedCycles for unseen ACTIVE jobs and REMOVEs them at the limit', async () => {
    const { service, prisma, reliefweb } = createService();
    prisma.jobSource.findUnique.mockResolvedValue({ id: 'reliefweb', name: 'ReliefWeb', status: 'ACTIVE' });
    reliefweb.fetchJobs.mockResolvedValue([rawJob()]); // only sourceJobId 'rw-1' is seen
    prisma.job.findUnique.mockResolvedValue(null); // all fetched jobs are new
    prisma.job.create.mockResolvedValue({ id: 'j-new' });
    prisma.job.findMany.mockResolvedValue([
      { id: 'j-ghost-1', sourceJobId: 'rw-old-1', missedCycles: 2 }, // 2 + 1 = 3 → REMOVED
      { id: 'j-ghost-2', sourceJobId: 'rw-old-2', missedCycles: 0 }, // 0 + 1 = 1 → keep
    ]);

    const result = await service.collect('reliefweb');

    expect(result.status).toBe('OK');
    // First updateMany: increment missedCycles for both unseen jobs.
    const incrementCall = prisma.job.updateMany.mock.calls.find(
      (c: any[]) => c[0]?.data?.missedCycles?.increment === 1,
    );
    expect(incrementCall).toBeDefined();
    expect(incrementCall[0].where.id.in).toEqual(['j-ghost-1', 'j-ghost-2']);
    // Second updateMany: REMOVE the job that crossed the limit.
    const removeCall = prisma.job.updateMany.mock.calls.find((c: any[]) => c[0]?.data?.status === 'REMOVED');
    expect(removeCall).toBeDefined();
    expect(removeCall[0].where.id.in).toEqual(['j-ghost-1']);
    expect(removeCall[0].data.statusChangedAt).toBeInstanceOf(Date);
  });

  it('resets missedCycles and refreshes lastSeenAt for jobs seen in the latest fetch', async () => {
    const { service, prisma, reliefweb } = createService();
    prisma.jobSource.findUnique.mockResolvedValue({ id: 'reliefweb', name: 'ReliefWeb', status: 'ACTIVE' });
    reliefweb.fetchJobs.mockResolvedValue([rawJob({ sourceJobId: 'rw-1' })]);
    prisma.job.findUnique.mockResolvedValue({ id: 'j-existing', status: 'ACTIVE' });
    prisma.job.findMany.mockResolvedValue([]); // nothing else stored for this source

    await service.collect('reliefweb');

    expect(prisma.job.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'j-existing' },
        data: expect.objectContaining({ missedCycles: 0 }),
      }),
    );
    // No ghost pass ran because nothing was unseen.
    expect(prisma.job.updateMany).not.toHaveBeenCalled();
  });
});

describe('SourcesService.persist — upsert, dedup, reactivation (FR-014 / FR-015)', () => {
  it('creates a new job and returns CREATED', async () => {
    const { service, prisma } = createService();
    prisma.job.findUnique.mockResolvedValue(null);

    const result = await (service as any).persist('reliefweb', rawJob());

    expect(result.status).toBe('CREATED');
    expect(prisma.job.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          title: 'Backend Developer',
          sourceId: 'reliefweb',
          sourceJobId: 'rw-1',
          status: 'ACTIVE',
          skills: { create: [{ skillId: 'skill-1' }, { skillId: 'skill-1' }] },
        }),
      }),
    );
  });

  it('counts an existing ACTIVE job as a duplicate and resets its missedCycles', async () => {
    const { service, prisma } = createService();
    prisma.job.findUnique.mockResolvedValue({ id: 'j-1', status: 'ACTIVE' });

    const result = await (service as any).persist('reliefweb', rawJob());

    expect(result.status).toBe('DUPLICATE');
    expect(prisma.job.create).not.toHaveBeenCalled();
    expect(prisma.job.update).toHaveBeenCalledWith({
      where: { id: 'j-1' },
      data: expect.objectContaining({ missedCycles: 0, status: 'ACTIVE', statusChangedAt: undefined }),
    });
  });

  it('reactivates a REMOVED job that reappears on the source', async () => {
    const { service, prisma } = createService();
    prisma.job.findUnique.mockResolvedValue({ id: 'j-1', status: 'REMOVED' });

    const result = await (service as any).persist('reliefweb', rawJob());

    expect(result.status).toBe('DUPLICATE');
    const update = prisma.job.update.mock.calls[0][0];
    expect(update.data.status).toBe('ACTIVE');
    expect(update.data.statusChangedAt).toBeNull();
  });

  it('matches a new sourceJobId by fingerprint within the same source', async () => {
    const { service, prisma } = createService();
    prisma.job.findUnique.mockResolvedValue(null);
    prisma.job.findFirst.mockResolvedValue({ id: 'j-fp', status: 'ACTIVE', sourceJobId: 'rw-original' });

    const result = await (service as any).persist(
      'reliefweb',
      rawJob({ sourceJobId: 'rw-regional', description: 'Same posting served from a regional domain.' }),
    );

    expect(result.status).toBe('DUPLICATE');
    expect(result.matchedSourceJobId).toBe('rw-original');
    expect(prisma.job.create).not.toHaveBeenCalled();
    expect(prisma.job.findFirst).toHaveBeenCalledWith({
      where: { sourceId: 'reliefweb', fingerprint: expect.any(String) },
      select: { id: true, status: true, sourceJobId: true },
    });
    expect(prisma.job.update).toHaveBeenCalledWith({
      where: { id: 'j-fp' },
      data: expect.objectContaining({ missedCycles: 0, status: 'ACTIVE', statusChangedAt: undefined }),
    });
  });

  it('reactivates a REMOVED fingerprint match', async () => {
    const { service, prisma } = createService();
    prisma.job.findUnique.mockResolvedValue(null);
    prisma.job.findFirst.mockResolvedValue({ id: 'j-fp', status: 'REMOVED', sourceJobId: 'rw-original' });

    await (service as any).persist(
      'reliefweb',
      rawJob({ sourceJobId: 'rw-regional', description: 'Same posting served from a regional domain.' }),
    );

    const update = prisma.job.update.mock.calls[0][0];
    expect(update.data.status).toBe('ACTIVE');
    expect(update.data.statusChangedAt).toBeNull();
  });

  it('groups the same opening advertised on another board under one canonical job', async () => {
    const { service, prisma } = createService();
    prisma.job.findUnique.mockResolvedValue(null);
    prisma.job.findFirst.mockResolvedValue({ id: 'j-canonical', status: 'ACTIVE', eligibility: 'ELIGIBLE' });

    const result = await (service as any).persist(
      'elelana',
      rawJob({
        sourceJobId: '48053-p1',
        title: 'Branch Manager “D”',
        company: 'Kebron Hill Micro finance Institute S.C',
        location: 'Addis Ababa, Ethiopia',
        url: 'https://elelanajobs.com/2026/10/31/kebron-hill/',
      }),
    );

    // The board's posting becomes a listing on the existing canonical row, not
    // a second near-duplicate opportunity.
    expect(result.status).toBe('DUPLICATE');
    expect(prisma.job.create).not.toHaveBeenCalled();
    expect(prisma.job.findFirst).toHaveBeenCalledWith({
      where: {
        crossSourceKey: 'kebron hill micro finance institute s c|branch manager d|addis ababa ethiopia',
        sourceId: { not: 'elelana' },
        eligibility: { in: ['ELIGIBLE', 'REVIEW'] },
      },
      select: { id: true, status: true, eligibility: true },
    });
    expect(prisma.jobSourceListing.upsert).toHaveBeenCalledWith({
      where: { sourceId_sourceJobId: { sourceId: 'elelana', sourceJobId: '48053-p1' } },
      create: expect.objectContaining({
        jobId: 'j-canonical',
        url: 'https://elelanajobs.com/2026/10/31/kebron-hill/',
      }),
      update: expect.objectContaining({ jobId: 'j-canonical' }),
    });
  });

  it('promotes a REVIEW canonical row when the new listing proves Ethiopia eligibility', async () => {
    const { service, prisma } = createService();
    prisma.job.findUnique.mockResolvedValue(null);
    prisma.job.findFirst.mockResolvedValue({ id: 'j-canonical', status: 'ACTIVE', eligibility: 'REVIEW' });

    await (service as any).persist('elelana', rawJob({ sourceJobId: 'el-1' }));

    const update = prisma.job.update.mock.calls[0][0];
    expect(update.data.eligibility).toBe('ELIGIBLE');
    expect(update.data.eligibilityReason).toContain('Ethiopia');
  });

  it('never merges a REJECTED posting into a canonical job', async () => {
    const { service, prisma } = createService();
    prisma.job.findUnique.mockResolvedValue(null);

    const result = await (service as any).persist(
      'elelana',
      rawJob({ location: 'Nairobi, Kenya', locationClass: 'INTERNATIONAL_ONSITE' }),
    );

    expect(result.status).toBe('CREATED');
    expect(prisma.job.create.mock.calls[0][0].data.eligibility).toBe('REJECTED');
    // No cross-source lookup happened at all.
    expect(prisma.job.findFirst).not.toHaveBeenCalled();
  });

  it('records a listing row for a newly created canonical job', async () => {
    const { service, prisma } = createService();
    prisma.job.findUnique.mockResolvedValue(null);
    prisma.job.findFirst.mockResolvedValue(null);

    await (service as any).persist('reliefweb', rawJob());

    const data = prisma.job.create.mock.calls[0][0].data;
    expect(data.crossSourceKey).toBe('acme|backend developer|addis ababa ethiopia');
    expect(prisma.jobSourceListing.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          jobId: 'j-new',
          sourceId: 'reliefweb',
          sourceJobId: 'rw-1',
          url: 'https://example.com/job/1',
        }),
      }),
    );
  });
});

describe('SourcesService.collect — validation, dedup counting, isolation (FR-013/014/036)', () => {
  it('rejects a missing or non-ACTIVE source', async () => {
    const { service, prisma } = createService();
    prisma.jobSource.findUnique.mockResolvedValue(null);
    await expect(service.collect('nope')).rejects.toBeInstanceOf(NotFoundException);

    prisma.jobSource.findUnique.mockResolvedValue({ id: 'reliefweb', status: 'DISABLED' });
    await expect(service.collect('reliefweb')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('drops invalid postings and counts new vs duplicate', async () => {
    const { service, prisma, reliefweb } = createService();
    prisma.jobSource.findUnique.mockResolvedValue({ id: 'reliefweb', name: 'ReliefWeb', status: 'ACTIVE' });
    reliefweb.fetchJobs.mockResolvedValue([
      rawJob({ sourceJobId: 'rw-new' }),
      rawJob({ sourceJobId: 'rw-dup' }),
    ]);
    prisma.job.findUnique
      .mockResolvedValueOnce(null) // rw-new → create
      .mockResolvedValueOnce({ id: 'j-dup', status: 'ACTIVE' }); // rw-dup → duplicate
    prisma.job.create.mockResolvedValue({ id: 'j-new' });
    prisma.job.findMany.mockResolvedValue([]);

    const result = await service.collect('reliefweb');

    expect(result).toEqual({ status: 'OK', jobsFetched: 2, jobsCreated: 1, duplicates: 1, delivered: 0 });
    const run = prisma.sourceRun.create.mock.calls[0][0].data;
    expect(run.status).toBe('OK');
    expect(run.jobsCreated).toBe(1);
  });

  it('keeps a fingerprint-matched row out of ghost reconciliation', async () => {
    const { service, prisma, reliefweb } = createService();
    prisma.jobSource.findUnique.mockResolvedValue({ id: 'reliefweb', name: 'ReliefWeb', status: 'ACTIVE' });
    // The feed now reports the same posting under a regional sourceJobId.
    reliefweb.fetchJobs.mockResolvedValue([
      rawJob({ sourceJobId: 'rw-regional', description: 'Same posting served from a regional domain.' }),
    ]);
    prisma.job.findUnique.mockResolvedValue(null);
    prisma.job.findFirst.mockResolvedValue({ id: 'j-original', status: 'ACTIVE', sourceJobId: 'rw-original' });
    prisma.job.findMany.mockResolvedValue([
      { id: 'j-original', sourceJobId: 'rw-original', missedCycles: 2 },
    ]);

    await service.collect('reliefweb');

    // The matched row was refreshed, not treated as unseen.
    const increment = prisma.job.updateMany.mock.calls.find(
      (c: any[]) => c[0]?.data?.missedCycles?.increment === 1,
    );
    expect(increment).toBeUndefined();
    expect(prisma.job.create).not.toHaveBeenCalled();
  });

  it('records a transient failure but keeps the source ACTIVE for retry (SEC-006)', async () => {
    const { service, prisma, reliefweb, matching } = createService();
    prisma.jobSource.findUnique.mockResolvedValue({ id: 'reliefweb', name: 'ReliefWeb', status: 'ACTIVE' });
    reliefweb.fetchJobs.mockRejectedValue(new Error('ETIMEDOUT'));

    const result = await service.collect('reliefweb');

    expect(result.status).toBe('FAIL');
    // No permanent ERROR park — the counter increments and the status is untouched.
    const update = prisma.jobSource.update.mock.calls[0][0];
    expect(update.data.consecutiveFailures).toEqual({ increment: 1 });
    expect(update.data.lastError).toBe('ETIMEDOUT');
    expect(update.data.status).toBeUndefined();
    expect(prisma.sourceRun.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'FAIL', errors: 1 }) }),
    );
    expect(matching.matchUnmatchedJobs).not.toHaveBeenCalled();
  });

  it('fails cleanly for sources without a registered adapter (no demo templates)', async () => {
    const { service, prisma } = createService();
    prisma.jobSource.findUnique.mockResolvedValue({ id: 'hahu', name: 'HaHuJobs', status: 'ACTIVE' });

    const result = await service.collect('hahu');

    expect(result.status).toBe('FAIL');
    expect(result.message).toContain('No adapter registered');
    expect(prisma.job.create).not.toHaveBeenCalled();
    // Configuration gap, not an upstream failure — no transient streak accumulates,
    // so the source never enters backoff for a problem retrying won't fix.
    const update = prisma.jobSource.update.mock.calls[0][0];
    expect(update.data.consecutiveFailures).toBeUndefined();
    expect(update.data.status).toBeUndefined();
    expect(update.data.lastError).toContain('No adapter registered');
    expect(prisma.sourceRun.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'FAIL', errors: 1 }) }),
    );
  });

  it('skips collection while the source is in backoff after repeated failures (SEC-006)', async () => {
    const { service, prisma, reliefweb } = createService();
    // 5 consecutive failures → 2^(5-3) = 4h backoff; only 1 min has elapsed.
    prisma.jobSource.findUnique.mockResolvedValue({
      id: 'reliefweb',
      name: 'ReliefWeb',
      status: 'ACTIVE',
      consecutiveFailures: 5,
      lastFailedRun: new Date(Date.now() - 60_000),
    });

    const result = await service.collect('reliefweb');

    expect(result.status).toBe('SKIPPED');
    expect(reliefweb.fetchJobs).not.toHaveBeenCalled();
  });

  it('retries once the backoff window has elapsed and resets the failure streak on success (SEC-006)', async () => {
    const { service, prisma, reliefweb, matching } = createService();
    // Same failure count, but the last failure was 25h ago (> 4h backoff).
    prisma.jobSource.findUnique.mockResolvedValue({
      id: 'reliefweb',
      name: 'ReliefWeb',
      status: 'ACTIVE',
      consecutiveFailures: 5,
      lastFailedRun: new Date(Date.now() - 25 * 60 * 60 * 1000),
    });
    reliefweb.fetchJobs.mockResolvedValue([rawJob()]);
    prisma.job.findUnique.mockResolvedValue(null);
    prisma.job.create.mockResolvedValue({ id: 'j-new' });
    prisma.job.findMany.mockResolvedValue([]);

    const result = await service.collect('reliefweb');

    expect(result.status).toBe('OK');
    expect(reliefweb.fetchJobs).toHaveBeenCalled();
    const successUpdate = prisma.jobSource.update.mock.calls.find(
      (c: any[]) => c[0]?.data?.consecutiveFailures === 0,
    );
    expect(successUpdate).toBeDefined();
    expect(matching.matchUnmatchedJobs).toHaveBeenCalled();
  });
});

// ══════════════════════════════════════════════════════════════
// Source Resilience: health scoring + fallback chain
// ══════════════════════════════════════════════════════════════

describe('SourcesService.computeHealthScore', () => {
  it('computes 100% when all recent runs are OK', async () => {
    const { service, prisma } = createService();
    (prisma as any).sourceRun = { findMany: jest.fn().mockResolvedValue([
      { status: 'OK' },
      { status: 'OK' },
      { status: 'OK' },
      { status: 'OK' },
      { status: 'OK' },
    ]) };

    const score = await service.computeHealthScore('reliefweb');

    expect(score).toBe(100);
    expect(prisma.jobSource.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'reliefweb' },
        data: expect.objectContaining({ healthScore: 100 }),
      }),
    );
  });

  it('computes 50% when half the runs failed', async () => {
    const { service, prisma } = createService();
    (prisma as any).sourceRun = { findMany: jest.fn().mockResolvedValue([
      { status: 'OK' },
      { status: 'FAIL' },
      { status: 'OK' },
      { status: 'FAIL' },
      { status: 'OK' },
    ]) };

    const score = await service.computeHealthScore('reliefweb');
    expect(score).toBe(60); // 3 OK out of 5 = 60%
  });

  it('returns null when no runs exist', async () => {
    const { service, prisma } = createService();
    (prisma as any).sourceRun = { findMany: jest.fn().mockResolvedValue([]) };

    const score = await service.computeHealthScore('reliefweb');
    expect(score).toBeNull();
  });

  it('auto-disables a source after HEALTH_WINDOW consecutive failures', async () => {
    const { service, prisma } = createService();
    (prisma as any).sourceRun = { findMany: jest.fn().mockResolvedValue([
      { status: 'FAIL' }, { status: 'FAIL' }, { status: 'FAIL' }, { status: 'FAIL' }, { status: 'FAIL' },
      { status: 'FAIL' }, { status: 'FAIL' }, { status: 'FAIL' }, { status: 'FAIL' }, { status: 'FAIL' },
    ]) };

    const score = await service.computeHealthScore('ethiojobs');
    expect(score).toBe(0);

    const disableCall = prisma.jobSource.update.mock.calls.find(
      (c: any[]) => c[0]?.data?.status === 'DISABLED',
    );
    expect(disableCall).toBeDefined();
    expect(disableCall[0].data.lastError).toContain('Auto-disabled');
  });

  it('does NOT auto-disable a source with partial failures (below HEALTH_WINDOW)', async () => {
    const { service, prisma } = createService();
    (prisma as any).sourceRun = { findMany: jest.fn().mockResolvedValue([
      { status: 'FAIL' },
      { status: 'FAIL' },
      { status: 'FAIL' },
    ]) };

    const score = await service.computeHealthScore('ethiojobs');
    expect(score).toBe(0);

    const disableCall = prisma.jobSource.update.mock.calls.find(
      (c: any[]) => c[0]?.data?.status === 'DISABLED',
    );
    expect(disableCall).toBeUndefined();
  });

  it('does NOT auto-disable Telegram channel adapters', async () => {
    const { service, prisma } = createService();
    (prisma as any).sourceRun = { findMany: jest.fn().mockResolvedValue([
      { status: 'FAIL' },
      { status: 'FAIL' },
      { status: 'FAIL' },
    ]) };

    const score = await service.computeHealthScore('telegram:somechannel');
    expect(score).toBe(0); // 0 OK out of 3 = 0%

    // Should NOT auto-disable Telegram adapters
    const disableCall = prisma.jobSource.update.mock.calls.find(
      (c: any[]) => c[0]?.data?.status === 'DISABLED',
    );
    expect(disableCall).toBeUndefined();
  });
});

describe('SourcesService.collectWithFallback', () => {
  it('returns primary result when primary source succeeds', async () => {
    const { service, prisma, reliefweb } = createService();
    prisma.jobSource.findUnique.mockResolvedValue({ id: 'reliefweb', name: 'ReliefWeb', status: 'ACTIVE' });
    reliefweb.fetchJobs.mockResolvedValue([rawJob()]);
    prisma.job.findUnique.mockResolvedValue(null);
    prisma.job.create.mockResolvedValue({ id: 'j-new' });
    prisma.job.findMany.mockResolvedValue([]);
    (prisma as any).sourceRun = { create: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([{ status: 'OK' }]) };

    const result = await service.collectWithFallback('reliefweb');

    expect(result.status).toBe('OK');
    expect((result as any).fallbackUsed).toBeUndefined();
  });

  it('tries fallback when primary source fails', async () => {
    const { service, prisma, reliefweb } = createService();
    // findUnique is called: (1) collect('ethiojobs'), (2) fallback check ethiongojobs, (3) collect('ethiongojobs')
    prisma.jobSource.findUnique
      .mockResolvedValueOnce({ id: 'ethiojobs', name: 'Ethiojobs', status: 'ACTIVE' })
      .mockResolvedValueOnce({ id: 'ethiongojobs', name: 'EthioNGOJobs', status: 'ACTIVE' })
      .mockResolvedValueOnce({ id: 'ethiongojobs', name: 'EthioNGOJobs', status: 'ACTIVE' });
    // ethiojobs adapter fails
    (service as any).adapters['ethiojobs'].fetchJobs.mockRejectedValue(new Error('Connection refused'));
    // ethiongojobs adapter succeeds
    (service as any).adapters['ethiongojobs'].fetchJobs.mockResolvedValue([rawJob({ sourceJobId: 'ngo-1' })]);
    prisma.job.findUnique.mockResolvedValue(null);
    prisma.job.create.mockResolvedValue({ id: 'j-new' });
    prisma.job.findMany.mockResolvedValue([]);
    (prisma as any).sourceRun = { create: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([{ status: 'FAIL' }]) };

    const result = await service.collectWithFallback('ethiojobs');

    // ethiojobs failed, ethiongojobs was tried as fallback and succeeded
    expect((result as any).fallbackUsed).toBe('ethiongojobs');
    expect((service as any).adapters['ethiongojobs'].fetchJobs).toHaveBeenCalled();
  });

  it('returns fallbacksExhausted when all alternatives also fail', async () => {
    const { service, prisma } = createService();
    prisma.jobSource.findUnique
      .mockResolvedValueOnce({ id: 'ethiojobs', name: 'Ethiojobs', status: 'ACTIVE' })
      // Fallback 1: ethiongojobs is DISABLED — skipped
      .mockResolvedValueOnce({ id: 'ethiongojobs', name: 'EthioNGOJobs', status: 'DISABLED' });
    // ethiojobs adapter must throw (not return undefined) so collect enters the catch block
    (service as any).adapters['ethiojobs'].fetchJobs.mockRejectedValue(new Error('ENOTFOUND'));
    (prisma as any).sourceRun = { create: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([{ status: 'FAIL' }]) };

    const result = await service.collectWithFallback('ethiojobs');

    // Primary failed and fallbacks exhausted
    expect(result.status).toBe('FAIL');
  });

  it('passes the requested mode through to collect', async () => {
    const { service } = createService();
    jest.spyOn(service, 'collect').mockResolvedValue({ status: 'OK' } as any);
    jest.spyOn(service as any, 'computeHealthScore').mockResolvedValue(undefined);

    await service.collectWithFallback('ethiojobs', 'DEEP');

    expect((service as any).collect).toHaveBeenCalledWith('ethiojobs', { mode: 'DEEP' });
  });
});

/**
 * FR-010 (SRS §13): `POST /api/sources/:id/collect` is the admin trigger and is
 * processed asynchronously. A second trigger while a run is in flight is refused
 * (the controller answers HTTP 409) rather than double-collecting the same endpoint.
 */
describe('SourcesService.enqueueCollect — FR-010 manual collection lock', () => {
  /**
   * The real CollectionQueue retries with backoff timers, which would outlive the
   * test. Capture the enqueued job instead and run it by hand.
   */
  function withCapturedQueue() {
    const { service } = createService();
    const jobs: { sourceId: string; execute: () => Promise<any> }[] = [];
    (service as any).queue = {
      enqueue: (sourceId: string, execute: () => Promise<any>) => jobs.push({ sourceId, execute }),
    };
    return { service, jobs };
  }

  afterEach(() => jest.restoreAllMocks());

  it('queues the first trigger and reports a conflict for a second one in flight', async () => {
    const { service, jobs } = withCapturedQueue();
    const run = jest
      .spyOn(service, 'collectWithFallback')
      .mockResolvedValue({ status: 'OK', jobsFetched: 12 } as any);

    expect(service.enqueueCollect('reliefweb')).toEqual({
      enqueued: true,
      message: 'reliefweb queued for collection',
    });
    expect(jobs).toHaveLength(1);

    // A second admin click while the first run is still queued/running is refused.
    expect(service.enqueueCollect('reliefweb')).toMatchObject({
      enqueued: false,
      conflict: true,
      message: 'reliefweb collection is already running',
    });
    expect(jobs).toHaveLength(1);
    expect(run).not.toHaveBeenCalled();

    await jobs[0].execute();
    expect(run).toHaveBeenCalledWith('reliefweb', 'FAST');

    // The lock is released when the run settles, so the admin can trigger again.
    expect(service.enqueueCollect('reliefweb')).toMatchObject({ enqueued: true });
    expect(jobs).toHaveLength(2);
  });

  it('releases the lock when a collection ends in a FAIL result', async () => {
    const { service, jobs } = withCapturedQueue();
    jest
      .spyOn(service, 'collectWithFallback')
      .mockResolvedValue({ status: 'FAIL', message: 'source unreachable' } as any);

    expect(service.enqueueCollect('ethiojobs').enqueued).toBe(true);
    await jobs[0].execute();
    expect(service.enqueueCollect('ethiojobs').enqueued).toBe(true);
    expect(jobs).toHaveLength(2);
  });

  it('releases the lock when the run throws', async () => {
    const { service, jobs } = withCapturedQueue();
    jest.spyOn(service, 'collectWithFallback').mockRejectedValue(new Error('socket hang up') as any);

    service.enqueueCollect('reliefweb');
    await expect(jobs[0].execute()).rejects.toThrow('socket hang up');
    expect(service.enqueueCollect('reliefweb')).toMatchObject({ enqueued: true });
  });

  it('says "no adapter" — not conflict — for an unregistered source', () => {
    const { service } = createService();
    expect(service.enqueueCollect('telegram:unlinked')).toEqual({
      enqueued: false,
      message: 'No adapter registered for telegram:unlinked',
    });
  });

  it('carries the requested mode into the queued run', async () => {
    const { service, jobs } = withCapturedQueue();
    const run = jest
      .spyOn(service, 'collectWithFallback')
      .mockResolvedValue({ status: 'OK', jobsFetched: 4 } as any);

    service.enqueueCollect('ethiongojobs', 'DEEP');
    await jobs[0].execute();

    expect(run).toHaveBeenCalledWith('ethiongojobs', 'DEEP');
  });
});

describe('SourcesService.collectDeepDue — mode propagation', () => {
  it('enqueues due sources as DEEP runs', async () => {
    const { service, prisma } = createService();
    prisma.jobSource.findMany.mockResolvedValue([{ id: 'ethiongojobs', lastSuccessfulRun: null }]);
    prisma.sourceRun.findFirst = jest.fn().mockResolvedValue(null);
    const queued: any[] = [];
    (service as any).queue = {
      enqueueAll: (sources: any[]) => {
        queued.push(...sources);
        return sources.length;
      },
    };
    const run = jest.spyOn(service, 'collectWithFallback').mockResolvedValue({ status: 'OK' } as any);

    const result = await service.collectDeepDue();
    expect(result.due).toContain('ethiongojobs');

    const job = queued.find((q) => q.id === 'ethiongojobs');
    expect(job.priorityTier).toBe('DEEP');
    await job.execute();
    expect(run).toHaveBeenCalledWith('ethiongojobs', 'DEEP');
  });
});

/**
 * Abdi JobPilot ET, Phase 2: Ethiopia-only scope.
 *
 * Persist() is the single funnel for every ingestion path (scheduled, manual,
 * fallback, Telegram), so its stored decision is what the feed and matcher see.
 */
describe('SourcesService � Ethiopia-only eligibility policy at ingestion', () => {
  it('marks an Addis Ababa job ELIGIBLE before it is stored', async () => {
    const { service, prisma } = createService();
    prisma.job.findUnique.mockResolvedValue(null);

    await (service as any).persist('ethiojobs', rawJob({ location: 'Addis Ababa, Ethiopia' }));

    const data = prisma.job.create.mock.calls[0][0].data;
    expect(data.eligibility).toBe('ELIGIBLE');
    expect(data.eligibilityReason).toMatch(/Ethiopia/i);
  });

  it('marks a foreign onsite job REJECTED', async () => {
    const { service, prisma } = createService();
    prisma.job.findUnique.mockResolvedValue(null);

    await (service as any).persist(
      'ethiojobs',
      rawJob({ location: 'Nairobi, Kenya', country: 'Kenya', workPlace: 'ONSITE' }),
    );

    const data = prisma.job.create.mock.calls[0][0].data;
    expect(data.eligibility).toBe('REJECTED');
    expect(data.eligibilityReason).toContain('Kenya');
  });

  it('marks a remote job restricted to another country REJECTED', async () => {
    const { service, prisma } = createService();
    prisma.job.findUnique.mockResolvedValue(null);

    await (service as any).persist(
      'ethiojobs',
      rawJob({
        location: 'Remote',
        workPlace: 'REMOTE',
        description: 'Applicants must be based in the United States.',
      }),
    );

    expect(prisma.job.create.mock.calls[0][0].data.eligibility).toBe('REJECTED');
  });

  it('marks an unestablished location REVIEW', async () => {
    const { service, prisma } = createService();
    prisma.job.findUnique.mockResolvedValue(null);

    await (service as any).persist('ethiojobs', rawJob({ location: '', country: undefined }));

    expect(prisma.job.create.mock.calls[0][0].data.eligibility).toBe('REVIEW');
  });

  it('re-evaluates eligibility when a known posting is refreshed', async () => {
    const { service, prisma } = createService();
    prisma.job.findUnique.mockResolvedValue({ id: 'j-1', status: 'ACTIVE' });

    await (service as any).persist('ethiojobs', rawJob({ location: 'Kampala, Uganda' }));

    expect(prisma.job.update.mock.calls[0][0].data).toMatchObject({
      eligibility: 'REJECTED',
    });
  });

  it('refuses a manual collection for a source disabled by configuration', () => {
    const { service } = createService();
    expect(service.enqueueCollect('remotive')).toEqual({
      enqueued: false,
      message: 'remotive is disabled by the Ethiopia-only scope policy',
    });
  });

  it('refuses collect() for a disabled source even when its row is ACTIVE', async () => {
    const { service, prisma } = createService();
    prisma.jobSource.findUnique.mockResolvedValue({ id: 'remotive', name: 'Remotive', status: 'ACTIVE' });

    await expect(service.collect('remotive')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('excludes disabled sources from the scheduled due list', async () => {
    const { service, prisma } = createService();
    const jobs: { sourceId: string }[] = [];
    (service as any).queue = { enqueueAll: (s: any[]) => { jobs.push(...s); return s.length; } };
    prisma.jobSource.findMany.mockResolvedValue([
      { id: 'remotive', lastSuccessfulRun: null },
      { id: 'ethiojobs', lastSuccessfulRun: null },
    ]);

    const result = await service.collectDue();

    expect(result.due).toEqual(['ethiojobs']);
    expect(jobs.map((j: any) => j.id)).toEqual(['ethiojobs']);
  });

  it('excludes disabled sources from a bulk collectAll', () => {
    const { service } = createService();
    (service as any).queue = { enqueueAll: (s: any[]) => s.length };

    const result = service.collectAll();

    expect(result.sources).not.toContain('remotive');
    expect(result.sources).not.toContain('jobicy');
    expect(result.sources).toContain('ethiojobs');
  });
});

describe('SourcesService ghost detection across boards (Phase 4)', () => {
  it('keeps a canonical job alive while another board still lists it', async () => {
    const { service, prisma, reliefweb } = createService();
    prisma.jobSource.findUnique.mockResolvedValue({ id: 'reliefweb', name: 'ReliefWeb', status: 'ACTIVE' });
    reliefweb.fetchJobs.mockResolvedValue([]);
    prisma.job.findMany.mockResolvedValue([
      { id: 'j-canonical', sourceJobId: 'rw-1', missedCycles: 2 },
    ]);
    // ElelanaJobs saw the same opening two days ago.
    prisma.jobSourceListing.findMany.mockResolvedValue([{ jobId: 'j-canonical' }]);

    await service.collect('reliefweb');

    expect(prisma.jobSourceListing.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ sourceId: { not: 'reliefweb' } }),
      }),
    );
    expect(prisma.job.updateMany).not.toHaveBeenCalled();
  });
});
