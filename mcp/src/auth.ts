/**
 * Login exchange used by the operator CLI.
 *
 * This is the only place the MCP package sends an email/password. The values
 * are held in memory for the duration of the request and never stored or
 * logged. The resulting JWT goes to the credential file through
 * `writeCredentials`.
 */

import { JobPilotError } from './errors.js';

export interface LoginResponse {
  readonly accessToken: string;
  readonly user?: { readonly id?: string; readonly email?: string; readonly role?: string };
}

export interface LoginOptions {
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

const LOGIN_TIMEOUT_MS = 15_000;

export async function loginRequest(
  apiUrl: string,
  email: string,
  password: string,
  options: LoginOptions = {},
): Promise<LoginResponse> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? LOGIN_TIMEOUT_MS;
  const url = `${apiUrl.replace(/\/+$/, '')}/auth/login`;

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      redirect: 'error',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw transportFailure(error);
  }

  if (response.status === 401) {
    throw new JobPilotError('AUTH_REQUIRED', 'Invalid email or password.', {
      status: 401,
      hint: 'Check the credentials and try again; login is rate limited by the backend.',
    });
  }
  if (response.status === 429) {
    throw new JobPilotError('RATE_LIMITED', 'Too many login attempts. Try again later.', {
      status: 429,
      hint: 'The backend allows five attempts per email and ten per IP every 15 minutes.',
    });
  }
  if (!response.ok) {
    throw new JobPilotError('BACKEND_ERROR', `Login failed with HTTP ${response.status}.`, {
      status: response.status,
      hint: 'Check that the JobPilot backend is running and the API URL is correct.',
    });
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new JobPilotError('BAD_RESPONSE', 'The login response was not valid JSON.', {
      hint: 'Check that JOBPILOT_API_URL points at the JobPilot API.',
    });
  }

  const token = (body as { accessToken?: unknown } | null)?.accessToken;
  if (typeof token !== 'string' || token.split('.').length !== 3) {
    throw new JobPilotError('BAD_RESPONSE', 'The login response did not contain a usable access token.', {
      hint: 'Check that the backend and MCP runtime versions match.',
    });
  }

  return body as LoginResponse;
}

function transportFailure(error: unknown): JobPilotError {
  if (error instanceof DOMException && error.name === 'TimeoutError') {
    return new JobPilotError('TIMEOUT', 'The JobPilot backend did not answer the login request.', {
      hint: 'Check that the backend is running, then try again.',
    });
  }
  return new JobPilotError('BACKEND_UNAVAILABLE', 'Could not reach the JobPilot backend.', {
    hint: 'Start the backend at the configured loopback URL, then try again.',
  });
}
