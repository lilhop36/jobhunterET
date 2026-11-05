import { describe, expect, it, vi, type Mock } from 'vitest';

import type { ApiClient } from '../../src/api-client.js';
import { JobPilotError } from '../../src/errors.js';
import { loadConfig } from '../../src/config.js';
import { createLogger } from '../../src/logger.js';
import { RateLimiter } from '../../src/rate-limit.js';
import type { McpServer } from '@modelcontextprotocol/server';
import { registerJobTools } from '../../src/tools/jobs.js';
import type { ServerDependencies } from '../../src/server.js';
import { explainMatchInput, getJobDetailsInput, getRecommendationsInput, searchJobsInput } from '../../src/tools/jobs.js';
import { jobFixture, matchExplanationFixture } from '../helpers/fixtures.js';

function makeDeps(api: ApiClient): ServerDependencies {
  return {
    config: loadConfig({}),
    log: createLogger('error', () => undefined),
    limiter: new RateLimiter({ maxCallsPerMinute: 60, maxMutationsPerMinute: 20, maxConcurrent: 4 }),
    api,
  };
}

interface CapturedTool {
  config: { inputSchema?: unknown; outputSchema?: unknown; annotations?: unknown; description?: string };
  cb: (args: unknown) => Promise<{ isError?: true; content: Array<{ text: string }>; structuredContent?: Record<string, unknown> }>;
}

function captureServer() {
  const tools = new Map<string, CapturedTool>();
  const server = {
    registerTool: (name: string, config: CapturedTool['config'], cb: CapturedTool['cb']) => {
      tools.set(name, { config, cb });
      return {};
    },
  } as unknown as McpServer;
  return { server, tools };
}

function apiMock(handler: (path: string) => unknown): ApiClient {
  return {
    get: vi.fn(async (path: string) => handler(path)),
    post: vi.fn(),
    request: vi.fn(),
  } as unknown as ApiClient;
}

function getMock(api: ApiClient): Mock {
  return api.get as unknown as Mock;
}

describe('read tool inputs reject identity and junk arguments', () => {
  it('refuses a model-supplied userId on every job tool input', () => {
    for (const schema of [searchJobsInput, getJobDetailsInput, getRecommendationsInput, explainMatchInput]) {
      expect(schema.safeParse({ userId: 'user-1' }).success).toBe(false);
    }
  });

  it('refuses unknown keys and out-of-range limits', () => {
    expect(searchJobsInput.safeParse({ tier: 'GALAXY' }).success).toBe(false);
    expect(searchJobsInput.safeParse({ limit: 500 }).success).toBe(false);
    expect(searchJobsInput.safeParse({ q: '' }).success).toBe(false);
    expect(getJobDetailsInput.safeParse({}).success).toBe(false);
    expect(getJobDetailsInput.safeParse({ jobId: 'job-1', extra: 1 }).success).toBe(false);
    expect(getRecommendationsInput.safeParse({ band: 'TERRIBLE' }).success).toBe(false);
    expect(explainMatchInput.safeParse({ jobId: 'x'.repeat(65) }).success).toBe(false);
  });

  it('applies the documented defaults through the input schemas', () => {
    expect(searchJobsInput.parse({})).toEqual({ sort: 'newest', limit: 20 });
    expect(getRecommendationsInput.parse({})).toEqual({ limit: 20 });
  });
});

describe('search_ethiopian_jobs', () => {
  it('maps to GET /jobs with showDead=false and allowlists the response', async () => {
    const api = apiMock(() => ({
      items: [jobFixture()],
      nextCursor: 'abc',
      total: 7,
    }));
    const { server, tools } = captureServer();
    registerJobTools(server, makeDeps(api));

    const result = await tools.get('search_ethiopian_jobs')!.cb(searchJobsInput.parse({ q: 'node', tier: 'ETHIOPIA', limit: 20 }));

    expect(getMock(api).mock.calls[0]![0]).toBe(
      '/jobs?q=node&tier=ETHIOPIA&sort=newest&showDead=false&limit=20',
    );

    const page = result.structuredContent!;
    expect(page.total).toBe(7);
    expect(page.nextCursor).toBe('abc');
    expect(Array.isArray(page.items)).toBe(true);

    const item = (page.items as Record<string, unknown>[])[0]!;
    // Allowlist: description and every planted secret are absent.
    expect(item).not.toHaveProperty('description');
    expect(item).not.toHaveProperty('passwordHash');
    expect(item).not.toHaveProperty('userId');
    expect(item).not.toHaveProperty('filePath');
    expect(item).not.toHaveProperty('internalPath');
    expect(item).toMatchObject({
      id: 'job-1',
      title: 'Backend Engineer',
      source: { id: 'ethiojobs', name: 'Ethiojobs.net', tier: 'ETHIOPIA' },
      skills: ['node', 'postgres'],
      saved: false,
    });
    // Text and structured content agree.
    expect(JSON.parse(result.content[0]!.text)).toEqual(page);
  });

  it('reports an auth failure as a tool error, not a crash', async () => {
    const api = apiMock(() => {
      throw new JobPilotError('AUTH_REQUIRED', 'Your JobPilot session expired.', {
        hint: 'Run `jobpilot-mcp login` again.',
      });
    });
    const { server, tools } = captureServer();
    registerJobTools(server, makeDeps(api));

    const result = await tools.get('search_ethiopian_jobs')!.cb({});
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('[AUTH_REQUIRED]');
    expect(result.structuredContent).toBeUndefined();
  });

  it('keeps timeout behaviour intact for reads', async () => {
    const api = apiMock(() => {
      throw new JobPilotError('TIMEOUT', 'The JobPilot backend did not answer within 15000 ms.', {
        hint: 'Try the read again; reads are safe to repeat.',
      });
    });
    const { server, tools } = captureServer();
    registerJobTools(server, makeDeps(api));

    const result = await tools.get('search_ethiopian_jobs')!.cb({});
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('[TIMEOUT]');
  });

  it('maps a backend shape violation to BAD_RESPONSE', async () => {
    const broken = jobFixture();
    delete (broken as Record<string, unknown>)['postedDate'];
    const api = apiMock(() => ({ items: [broken], nextCursor: null, total: 1 }));
    const { server, tools } = captureServer();
    registerJobTools(server, makeDeps(api));

    const result = await tools.get('search_ethiopian_jobs')!.cb({});
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('[BAD_RESPONSE]');
  });
});

describe('get_job_details', () => {
  it('returns the full allowlisted detail with truncation metadata', async () => {
    const api = apiMock(() => jobFixture());
    const { server, tools } = captureServer();
    registerJobTools(server, makeDeps(api));

    const result = await tools.get('get_job_details')!.cb({ jobId: 'job/1' });
    expect(getMock(api).mock.calls[0]![0]).toBe('/jobs/job%2F1');

    const detail = result.structuredContent!;
    expect(detail.descriptionTruncated).toBe(false);
    expect(detail.descriptionOriginalLength).toBeGreaterThan(0);
    expect(detail.descriptionLimit).toBe(8_000);
    expect(detail.match).toBeNull();
    expect(detail.salaryBenchmark).toBeNull();
    expect(detail).not.toHaveProperty('passwordHash');
    expect(detail).not.toHaveProperty('missedCycles');
    expect(detail).not.toHaveProperty('descriptionSource');
  });

  it('flags a truncated description and reports the original length', async () => {
    const long = jobFixture({ description: 'x'.repeat(9_000) });
    const api = apiMock(() => long);
    const { server, tools } = captureServer();
    registerJobTools(server, makeDeps(api));

    const result = await tools.get('get_job_details')!.cb({ jobId: 'job-1' });
    const detail = result.structuredContent!;
    expect(detail.description).toBe('x'.repeat(8_000));
    expect(detail.descriptionTruncated).toBe(true);
    expect(detail.descriptionOriginalLength).toBe(9_000);
  });

  it('maps an existing saved match into the explanation', async () => {
    const match = matchExplanationFixture();
    const api = apiMock(() => jobFixture({ match }));
    const { server, tools } = captureServer();
    registerJobTools(server, makeDeps(api));

    const result = await tools.get('get_job_details')!.cb({ jobId: 'job-1' });
    const explained = result.structuredContent!['match'] as Record<string, unknown>;
    expect(explained['score']).toBe(82);
    expect(explained).not.toHaveProperty('secretToken');
    expect(Array.isArray(explained['requiredRequirements'])).toBe(true);
  });
});

describe('get_job_recommendations', () => {
  it('maps band to the backend filter parameter', async () => {
    const match = matchExplanationFixture();
    const api = apiMock(() => ({
      items: [{ ...match, jobId: 'job-1', job: { ...jobFixture(), source: 'Ethiojobs.net', skills: ['node', 'postgres'] } }],
      nextCursor: null,
      total: 1,
    }));
    const { server, tools } = captureServer();
    registerJobTools(server, makeDeps(api));

    const result = await tools.get('get_job_recommendations')!.cb(getRecommendationsInput.parse({ band: 'STRONG', limit: 20 }));
    expect(getMock(api).mock.calls[0]![0]).toBe('/matches?filter=STRONG&limit=20');

    const page = result.structuredContent!;
    expect(page.total).toBe(1);
    const item = (page.items as Record<string, unknown>[])[0]!;
    expect(item['jobId']).toBe('job-1');
    expect((item['job'] as Record<string, unknown>)['skills']).toEqual(['node', 'postgres']);
  });

  it('uses no filter parameter when no band is given', async () => {
    const api = apiMock(() => ({ items: [], nextCursor: null, total: 0 }));
    const { server, tools } = captureServer();
    registerJobTools(server, makeDeps(api));

    await tools.get('get_job_recommendations')!.cb(getRecommendationsInput.parse({}));
    expect(getMock(api).mock.calls[0]![0]).toBe('/matches?limit=20');
  });
});

describe('explain_job_match', () => {
  it('uses the exact no-match wording and never calculates a match', async () => {
    const api = apiMock(() => jobFixture({ match: null }));
    const { server, tools } = captureServer();
    registerJobTools(server, makeDeps(api));

    const result = await tools.get('explain_job_match')!.cb({ jobId: 'job-1' });
    const payload = result.structuredContent!;
    expect(payload['match']).toBeNull();
    expect(payload['note']).toBe(
      'No saved match record exists for this vacancy. This does not establish that the vacancy is unsuitable.',
    );
  });

  it('returns the saved match explanation when one exists', async () => {
    const api = apiMock(() => jobFixture({ match: matchExplanationFixture() }));
    const { server, tools } = captureServer();
    registerJobTools(server, makeDeps(api));

    const result = await tools.get('explain_job_match')!.cb({ jobId: 'job-1' });
    const payload = result.structuredContent!;
    expect((payload['match'] as Record<string, unknown>)['score']).toBe(82);
    expect(payload['note']).toContain('existing saved match record');
  });
});
