/**
 * Presentation helpers.
 *
 * Everything here runs after the backend response and before the model sees
 * it: truncate large text, normalize dates, and strip any secret-shaped key
 * that a future backend field might introduce.
 */

const SENSITIVE_KEYS = new Set([
  'password',
  'passwordhash',
  'token',
  'accesstoken',
  'refreshtoken',
  'authorization',
  'cookie',
  'secret',
  'filepath',
  'downloadurl',
  'storagepath',
  'userid',
]);

export interface Truncated {
  readonly value: string | null;
  readonly truncated: boolean;
}

export function truncate(value: string | null | undefined, max: number): Truncated {
  if (value === null || value === undefined) return { value: null, truncated: false };
  if (value.length <= max) return { value, truncated: false };
  return { value: value.slice(0, max), truncated: true };
}

export function toIso(value: string | Date | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Recursively removes secret-shaped keys and internal identifiers.
 *
 * Applied to every tool response. Deliberately key-based: a value that merely
 * looks like a token inside a job description is data, not a credential.
 */
export function stripSensitive<T>(value: T): T {
  return strip(value) as T;
}

function strip(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(strip);
  if (!value || typeof value !== 'object') return value;

  const clean: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) continue;
    clean[key] = strip(entry);
  }
  return clean;
}

/** Collapses whitespace runs and trims; used by the vacancy echo comparison. */
export function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}
