import { describe, expect, it, vi, type Mock } from 'vitest';

import { createApiClient, type ApiClientDependencies } from '../../src/api-client.js';
import { loadConfig } from '../../src/config.js';
import { createLogger } from '../../src/logger.js';
import { RateLimiter } from '../../src/rate-limit.js';

const baseConfig = loadConfig({});

function makeClient(fetchImpl: typeof fetch, overrides: Partial<ApiClientDependencies> = {}) {
  const log = createLogger('error', () => undefined);
  const limiter = new RateLimiter({
    maxCallsPerMinute: 60,
    maxMutationsPerMinute: 20,
    maxConcurrent: 4,
  });
  return {
    client: createApiClient({
      config: baseConfig,
      getToken: async () => 'test-token',
      limiter,
      log,
      fetchImpl,
      sleep: async () => undefined,
      ...overrides,
    }),
    limiter,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function fetchMock(): typeof fetch {
  return vi.fn() as unknown as typeof fetch;
}

function calls(mock: typeof fetch): Array<[string, RequestInit]> {
  return (mock as unknown as Mock).mock.calls as Array<[string, RequestInit]>;
}

describe('API client', () => {
  it('attaches the bearer token and never adds an identity body', async () => {
    const fetchImpl = fetchMock();
    (fetchImpl as unknown as Mock).mockResolvedValue(jsonResponse({ ok: true }));
    const { client } = makeClient(fetchImpl);

    await client.post('/tracking/job-1/events', { kind: 'NOTE', body: 'Called them' });

    const [url, init] = calls(fetchImpl)[0]!;
    expect(url).toBe('http://127.0.0.1:3210/api/tracking/job-1/events');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer test-token');
    expect(JSON.parse(String(init.body))).toEqual({ kind: 'NOTE', body: 'Called them' });
  });

  it('stops before fetching when no token is available', async () => {
    const fetchImpl = fetchMock();
    const { client } = makeClient(fetchImpl, { getToken: async () => null });

    await expect(client.get('/jobs')).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('maps 401 to AUTH_REQUIRED with a login hint', async () => {
    const fetchImpl = fetchMock();
    (fetchImpl as unknown as Mock).mockResolvedValue(jsonResponse({ message: 'Unauthorized' }, 401));
    const { client } = makeClient(fetchImpl);

    await expect(client.get('/jobs')).rejects.toMatchObject({
      code: 'AUTH_REQUIRED',
      status: 401,
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('maps 404, 409 and 400 to stable codes', async () => {
    const notFound = fetchMock();
    (notFound as unknown as Mock).mockResolvedValue(jsonResponse({ message: 'Not found' }, 404));
    await expect(makeClient(notFound).client.get('/jobs/x')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    const conflict = fetchMock();
    (conflict as unknown as Mock).mockResolvedValue(jsonResponse({ message: 'Draft exists' }, 409));
    await expect(
      makeClient(conflict).client.post('/application-drafts', {}),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    const invalid = fetchMock();
    (invalid as unknown as Mock).mockResolvedValue(jsonResponse({ message: ['bad input'] }, 400));
    await expect(makeClient(invalid).client.post('/application-drafts', {})).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it('retries a GET once on a transient network failure', async () => {
    const fetchImpl = fetchMock();
    const refused = Object.assign(new TypeError('fetch failed'), {
      cause: { code: 'ECONNREFUSED' },
    });
    (fetchImpl as unknown as Mock)
      .mockRejectedValueOnce(refused)
      .mockResolvedValueOnce(jsonResponse({ items: [] }));

    const { client } = makeClient(fetchImpl);
    await expect(client.get('/jobs')).resolves.toEqual({ items: [] });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('never retries a mutation after an ambiguous failure', async () => {
    const fetchImpl = fetchMock();
    const reset = Object.assign(new TypeError('fetch failed'), {
      cause: { code: 'ECONNRESET' },
    });
    (fetchImpl as unknown as Mock).mockRejectedValue(reset);

    const { client } = makeClient(fetchImpl);
    await expect(client.post('/tracking/job-1/events', {})).rejects.toMatchObject({
      code: 'OUTCOME_UNKNOWN',
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('distinguishes a read timeout from an ambiguous mutation timeout', async () => {
    const timeout = new DOMException('timed out', 'TimeoutError');

    const readFetch = fetchMock();
    (readFetch as unknown as Mock).mockRejectedValue(timeout);
    await expect(makeClient(readFetch).client.get('/jobs')).rejects.toMatchObject({
      code: 'TIMEOUT',
    });

    const writeFetch = fetchMock();
    (writeFetch as unknown as Mock).mockRejectedValue(timeout);
    await expect(
      makeClient(writeFetch).client.post('/tracking/job-1/events', {}),
    ).rejects.toMatchObject({ code: 'OUTCOME_UNKNOWN' });
    expect(writeFetch).toHaveBeenCalledOnce();
  });

  it('reports an unreachable backend', async () => {
    const fetchImpl = fetchMock();
    (fetchImpl as unknown as Mock).mockRejectedValue(
      Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }),
    );
    const { client } = makeClient(fetchImpl);
    await expect(client.get('/jobs')).rejects.toMatchObject({ code: 'BACKEND_UNAVAILABLE' });
  });

  it('rejects a non-JSON response instead of guessing', async () => {
    const fetchImpl = fetchMock();
    (fetchImpl as unknown as Mock).mockImplementation(
      async () =>
        new Response('<!doctype html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    );
    await expect(makeClient(fetchImpl).client.get('/jobs')).rejects.toMatchObject({
      code: 'BAD_RESPONSE',
    });
  });

  it('returns undefined for an empty response body', async () => {
    const fetchImpl = fetchMock();
    (fetchImpl as unknown as Mock).mockResolvedValue(new Response(null, { status: 204 }));
    await expect(makeClient(fetchImpl).client.get('/jobs')).resolves.toBeUndefined();
  });

  it('does not follow redirects', async () => {
    const fetchImpl = fetchMock();
    (fetchImpl as unknown as Mock).mockResolvedValue(jsonResponse({}));
    await makeClient(fetchImpl).client.get('/jobs');
    expect(calls(fetchImpl)[0]![1].redirect).toBe('error');
  });
});
