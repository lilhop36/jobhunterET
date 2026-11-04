/**
 * Startup configuration.
 *
 * Resolved once. Bad configuration is a hard startup failure: the server never
 * starts half-configured, and it never falls back to a remote API. Phase 11 is
 * loopback-only.
 */

import { JobPilotError } from './errors.js';
import type { LogLevel } from './logger.js';

export const DEFAULT_API_URL = 'http://127.0.0.1:3210/api';
export const DEFAULT_TIMEOUT_MS = 15_000;
export const PACKAGE_TIMEOUT_MS = 60_000;
export const MAX_CONCURRENT_REQUESTS = 4;
export const MAX_CALLS_PER_MINUTE = 60;
export const MAX_MUTATIONS_PER_MINUTE = 20;
export const MAX_TOOL_INPUT_ELEMENTS = 1_000;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const LOG_LEVELS = new Set<LogLevel>(['debug', 'info', 'warn', 'error']);

export interface Config {
  /** Base URL including the `/api` prefix, no trailing slash. */
  readonly apiUrl: string;
  /** Explicit token override; wins over the credential file. */
  readonly tokenOverride: string | null;
  /** True unless `JOBPILOT_MCP_READ_ONLY` is explicitly false. */
  readonly readOnly: boolean;
  readonly timeoutMs: number;
  readonly packageTimeoutMs: number;
  readonly maxConcurrentRequests: number;
  readonly maxCallsPerMinute: number;
  readonly maxMutationsPerMinute: number;
  readonly maxToolInputElements: number;
  /** Override path; null means the OS default. */
  readonly credentialsFile: string | null;
  readonly logLevel: LogLevel;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const apiUrl = normalizeApiUrl(env['JOBPILOT_API_URL']);
  const timeoutMs = parseTimeout(env['JOBPILOT_MCP_TIMEOUT_MS'], DEFAULT_TIMEOUT_MS);
  const logLevel = parseLogLevel(env['JOBPILOT_MCP_LOG_LEVEL']);
  const tokenOverride = nonEmpty(env['JOBPILOT_TOKEN']);

  return Object.freeze({
    apiUrl,
    tokenOverride,
    readOnly: parseReadOnly(env['JOBPILOT_MCP_READ_ONLY']),
    timeoutMs,
    packageTimeoutMs: Math.max(timeoutMs, PACKAGE_TIMEOUT_MS),
    maxConcurrentRequests: MAX_CONCURRENT_REQUESTS,
    maxCallsPerMinute: MAX_CALLS_PER_MINUTE,
    maxMutationsPerMinute: MAX_MUTATIONS_PER_MINUTE,
    maxToolInputElements: MAX_TOOL_INPUT_ELEMENTS,
    credentialsFile: nonEmpty(env['JOBPILOT_CREDENTIALS_FILE']),
    logLevel,
  });
}

/**
 * Mutations are opt-in. Unset, `1` and `true` are read-only; `0` and `false`
 * are the only values that enable controlled tools.
 */
export function parseReadOnly(raw: string | undefined): boolean {
  const value = nonEmpty(raw);
  if (value === null) return true;
  const normalized = value.toLowerCase();
  if (normalized === '1' || normalized === 'true') return true;
  if (normalized === '0' || normalized === 'false') return false;
  throw new JobPilotError(
    'CONFIG_INVALID',
    `JOBPILOT_MCP_READ_ONLY must be 0 or 1 (received "${value}").`,
    { hint: 'Unset it for read-only, or set it to 0 to enable controlled tools.' },
  );
}

export function normalizeApiUrl(raw: string | undefined): string {
  const value = nonEmpty(raw) ?? DEFAULT_API_URL;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new JobPilotError('CONFIG_INVALID', 'JOBPILOT_API_URL is not a valid URL.', {
      hint: `Use the local backend, for example ${DEFAULT_API_URL}.`,
    });
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new JobPilotError('CONFIG_INVALID', 'JOBPILOT_API_URL must use http or https.', {
      hint: `Use the local backend, for example ${DEFAULT_API_URL}.`,
    });
  }
  if (url.username || url.password) {
    throw new JobPilotError('CONFIG_INVALID', 'JOBPILOT_API_URL must not contain credentials.', {
      hint: 'Remove the userinfo segment from the URL.',
    });
  }
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    throw new JobPilotError(
      'CONFIG_INVALID',
      `JOBPILOT_API_URL must point at this machine (loopback only); received host "${url.hostname}".`,
      { hint: 'Phase 11 supports only 127.0.0.1, localhost or ::1.' },
    );
  }
  if (url.search || url.hash) {
    throw new JobPilotError('CONFIG_INVALID', 'JOBPILOT_API_URL must not contain a query or fragment.', {
      hint: `Use the base API URL, for example ${DEFAULT_API_URL}.`,
    });
  }

  const pathname = url.pathname.replace(/\/+$/, '');
  const basePath = pathname === '' ? '/api' : pathname;
  return `${url.protocol}//${url.host}${basePath}`;
}

function parseTimeout(raw: string | undefined, fallback: number): number {
  const value = nonEmpty(raw);
  if (value === null) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1_000 || parsed > 120_000) {
    throw new JobPilotError(
      'CONFIG_INVALID',
      'JOBPILOT_MCP_TIMEOUT_MS must be an integer between 1000 and 120000.',
      { hint: 'Unset it to use the 15000 ms default.' },
    );
  }
  return parsed;
}

function parseLogLevel(raw: string | undefined): LogLevel {
  const value = nonEmpty(raw);
  if (value === null) return 'info';
  const normalized = value.toLowerCase() as LogLevel;
  if (!LOG_LEVELS.has(normalized)) {
    throw new JobPilotError(
      'CONFIG_INVALID',
      'JOBPILOT_MCP_LOG_LEVEL must be debug, info, warn or error.',
    );
  }
  return normalized;
}

function nonEmpty(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed;
}
