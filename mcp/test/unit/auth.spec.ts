import { describe, expect, it, vi, type Mock } from 'vitest';

import { loginRequest } from '../../src/auth.js';
import { JobPilotError } from '../../src/errors.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const token = [
  Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
  Buffer.from(JSON.stringify({ sub: 'user-1' })).toString('base64url'),
  'signature',
].join('.');

describe('login exchange', () => {
  it('posts credentials to the login route and returns the token', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ accessToken: token, user: { id: 'user-1' } })) as unknown as typeof fetch;

    const result = await loginRequest('http://127.0.0.1:3210/api', 'me@example.com', 'pw', {
      fetchImpl,
    });

    expect(result.accessToken).toBe(token);
    const [url, init] = (fetchImpl as unknown as Mock).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:3210/api/auth/login');
    expect(JSON.parse(String(init.body))).toEqual({ email: 'me@example.com', password: 'pw' });
  });

  it('maps invalid credentials to AUTH_REQUIRED', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ message: 'Invalid credentials' }, 401)) as unknown as typeof fetch;
    await expect(
      loginRequest('http://127.0.0.1:3210/api', 'me@example.com', 'wrong', { fetchImpl }),
    ).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
  });

  it('maps rate limiting to RATE_LIMITED', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ message: 'Too many' }, 429)) as unknown as typeof fetch;
    await expect(
      loginRequest('http://127.0.0.1:3210/api', 'me@example.com', 'pw', { fetchImpl }),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('rejects a response without a usable token', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ accessToken: 'not-a-jwt' })) as unknown as typeof fetch;
    await expect(
      loginRequest('http://127.0.0.1:3210/api', 'me@example.com', 'pw', { fetchImpl }),
    ).rejects.toBeInstanceOf(JobPilotError);
  });

  it('reports an unreachable backend', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    await expect(
      loginRequest('http://127.0.0.1:3210/api', 'me@example.com', 'pw', { fetchImpl }),
    ).rejects.toMatchObject({ code: 'BACKEND_UNAVAILABLE' });
  });
});
