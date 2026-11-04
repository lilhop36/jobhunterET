/**
 * Thin HTTP client over the existing JobPilot API.
 *
 * Responsibilities stop at transport concerns: attach the bearer token, apply
 * a timeout, parse JSON defensively and map failures to a stable error code.
 * It never adds an identity field, never retries a mutation, and never logs
 * request headers.
 */

import type { Config } from './config.js';
import { JobPilotError } from './errors.js';
import type { Logger } from './logger.js';
import type { RateLimiter } from './rate-limit.js';

export interface ApiRequestOptions {
  readonly body?: unknown;
  readonly timeoutMs?: number;
}

export interface ApiClient {
  get<T>(path: string, options?: ApiRequestOptions): Promise<T>;
  post<T>(path: string, body?: unknown, options?: ApiRequestOptions): Promise<T>;
  request<T>(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, options?: ApiRequestOptions): Promise<T>;
}

export interface ApiClientDependencies {
  readonly config: Config;
  readonly getToken: () => Promise<string | null>;
  readonly limiter: RateLimiter;
  readonly log: Logger;
  readonly fetchImpl?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
}

interface BackendErrorBody {
  readonly message?: unknown;
  readonly error?: unknown;
  readonly statusCode?: unknown;
}

export function createApiClient(deps: ApiClientDependencies): ApiClient {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  async function request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    path: string,
    options: ApiRequestOptions = {},
  ): Promise<T> {
    const kind = method === 'GET' ? 'read' : 'mutate';
    deps.limiter.check(kind);

    const token = await deps.getToken();
    if (!token) {
      throw new JobPilotError('AUTH_REQUIRED', 'No JobPilot credential is available.', {
        hint: 'Run `jobpilot-mcp login` and try again.',
      });
    }

    const url = `${deps.config.apiUrl}${path.startsWith('/') ? path : `/${path}`}`;
    const timeoutMs = options.timeoutMs ?? deps.config.timeoutMs;
    const attempts = method === 'GET' ? 2 : 1;
    let lastError: unknown;

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const startedAt = Date.now();
      try {
        const response = await deps.limiter.run(() =>
          fetchImpl(url, {
            method,
            redirect: 'error',
            headers: {
              Accept: 'application/json',
              Authorization: `Bearer ${token}`,
              ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
            },
            ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
            signal: AbortSignal.timeout(timeoutMs),
          }),
        );

        deps.log.debug('backend_request', {
          method,
          path,
          status: response.status,
          durationMs: Date.now() - startedAt,
        });

        if (!response.ok) {
          throw await httpError(response);
        }
        return await parseBody<T>(response);
      } catch (error) {
        const mapped = mapTransportError(error, method, timeoutMs);
        lastError = mapped;
        if (attempt < attempts && mapped.code === 'BACKEND_UNAVAILABLE') {
          await sleep(250);
          continue;
        }
        if (attempt < attempts && mapped.code === 'TIMEOUT' && method === 'GET') {
          await sleep(250);
          continue;
        }
        throw mapped;
      }
    }

    throw lastError instanceof Error ? lastError : new Error('Request failed');
  }

  return {
    get: <T>(path: string, options?: ApiRequestOptions) => request<T>('GET', path, options),
    post: <T>(path: string, body?: unknown, options?: ApiRequestOptions) =>
      request<T>('POST', path, { ...options, ...(body === undefined ? {} : { body }) }),
    request,
  };
}

async function parseBody<T>(response: Response): Promise<T> {
  const text = await response.text();
  if (text.trim() === '') return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new JobPilotError('BAD_RESPONSE', 'The JobPilot backend returned a non-JSON response.', {
      hint: 'Check that JOBPILOT_API_URL points at the JobPilot API, not a web page.',
    });
  }
}

async function httpError(response: Response): Promise<JobPilotError> {
  let body: BackendErrorBody | null = null;
  try {
    const text = await response.text();
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object') body = parsed as BackendErrorBody;
  } catch {
    body = null;
  }

  const message = backendMessage(body);
  const status = response.status;

  switch (status) {
    case 401:
      return new JobPilotError('AUTH_REQUIRED', 'Your JobPilot session expired or was invalidated.', {
        status,
        hint: 'Run `jobpilot-mcp login` again.',
        ...(message ? { backendMessage: message } : {}),
      });
    case 403:
      return new JobPilotError('FORBIDDEN', message ?? 'This account is not allowed to perform that action.', {
        status,
      });
    case 404:
      return new JobPilotError('NOT_FOUND', message ?? 'The requested record was not found for this account.', {
        status,
      });
    case 400:
    case 422:
      return new JobPilotError('VALIDATION_FAILED', message ?? 'The request was rejected as invalid.', {
        status,
        ...(body ? { details: body } : {}),
        hint: 'Correct the arguments and try again.',
      });
    case 409:
      return new JobPilotError('CONFLICT', message ?? 'The request conflicts with the current state.', {
        status,
        ...(body ? { details: body } : {}),
        hint: 'Inspect the current state before retrying.',
      });
    case 429:
      return new JobPilotError('RATE_LIMITED', message ?? 'The backend asked us to slow down.', {
        status,
        hint: 'Wait a moment before retrying.',
      });
    default:
      return new JobPilotError('BACKEND_ERROR', message ?? `The JobPilot backend returned HTTP ${status}.`, {
        status,
        ...(body ? { details: body } : {}),
      });
  }
}

function backendMessage(body: BackendErrorBody | null): string | null {
  if (!body) return null;
  const value = body.message ?? body.error;
  if (typeof value === 'string' && value.trim() !== '') return value;
  if (Array.isArray(value)) {
    const joined = value.filter((entry): entry is string => typeof entry === 'string').join('; ');
    return joined || null;
  }
  return null;
}

function mapTransportError(error: unknown, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', timeoutMs: number): JobPilotError {
  if (error instanceof JobPilotError) return error;

  if (error instanceof DOMException && error.name === 'TimeoutError') {
    return timeoutOrUnknown(method, timeoutMs);
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return timeoutOrUnknown(method, timeoutMs);
  }

  const code = networkCode(error);
  if (code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return new JobPilotError('BACKEND_UNAVAILABLE', 'The JobPilot backend is not reachable.', {
      hint: 'Start the JobPilot backend, then try again.',
    });
  }

  if (code === 'ECONNRESET' || code === 'EPIPE' || code === 'UND_ERR_SOCKET' || code === undefined) {
    if (method === 'GET') {
      return new JobPilotError('BACKEND_UNAVAILABLE', 'The connection to the JobPilot backend was interrupted.', {
        hint: 'Try again; reads are safe to repeat.',
      });
    }
    return new JobPilotError(
      'OUTCOME_UNKNOWN',
      'The request may or may not have been applied: the connection failed before a response arrived.',
      {
        hint: 'Do not retry immediately. Call `get_application_timeline` for this job and inspect the result.',
      },
    );
  }

  return new JobPilotError('BACKEND_UNAVAILABLE', 'The connection to the JobPilot backend failed.', {
    hint: 'Check that the local backend is running.',
  });
}

function timeoutOrUnknown(method: string, timeoutMs: number): JobPilotError {
  if (method === 'GET') {
    return new JobPilotError('TIMEOUT', `The JobPilot backend did not answer within ${timeoutMs} ms.`, {
      hint: 'Try the read again; reads are safe to repeat.',
    });
  }
  return new JobPilotError(
    'OUTCOME_UNKNOWN',
    'The request may or may not have been applied: no response arrived before the timeout.',
    {
      hint: 'Do not retry immediately. Call `get_application_timeline` for this job and inspect the result.',
    },
  );
}

function networkCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  const cause = (error as Error & { cause?: unknown }).cause;
  if (cause && typeof cause === 'object') {
    const code = (cause as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  const direct = (error as Error & { code?: unknown }).code;
  return typeof direct === 'string' ? direct : undefined;
}
