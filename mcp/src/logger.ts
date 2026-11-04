/**
 * stderr-only structured logging.
 *
 * stdout belongs exclusively to the MCP JSON-RPC channel, so every diagnostic
 * line goes to stderr as one JSON object. Callers pass a short event name and
 * already-sanitized fields; this module additionally drops anything that looks
 * like a secret.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEYS = new Set([
  'password',
  'passwordhash',
  'token',
  'accesstoken',
  'refreshtoken',
  'authorization',
  'cookie',
  'secret',
]);

export interface Logger {
  readonly level: LogLevel;
  debug(event: string, fields?: Record<string, unknown>): void;
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
}

export function createLogger(
  level: LogLevel = 'info',
  write: (line: string) => void = (line) => process.stderr.write(line),
  now: () => Date = () => new Date(),
): Logger {
  const emit = (entryLevel: LogLevel, event: string, fields?: Record<string, unknown>) => {
    if (LEVEL_RANK[entryLevel] < LEVEL_RANK[level]) return;
    const line: Record<string, unknown> = {
      ts: now().toISOString(),
      level: entryLevel,
      event,
      ...sanitizeFields(fields),
    };
    write(`${JSON.stringify(line)}\n`);
  };

  return {
    level,
    debug: (event, fields) => emit('debug', event, fields),
    info: (event, fields) => emit('info', event, fields),
    warn: (event, fields) => emit('warn', event, fields),
    error: (event, fields) => emit('error', event, fields),
  };
}

function sanitizeFields(fields?: Record<string, unknown>): Record<string, unknown> {
  if (!fields) return {};
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) continue;
    if (value === undefined) continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      clean[key] = value;
    } else if (value instanceof Error) {
      clean[key] = value.message;
    }
  }
  return clean;
}
