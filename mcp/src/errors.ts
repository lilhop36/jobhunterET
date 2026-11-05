/**
 * Error model shared by the API client, the CLI and the tool layer.
 *
 * Tool failures are ordinary MCP results with `isError: true`: the model can
 * read them and correct course. Protocol-level failures are left to the SDK.
 */

export const ERROR_CODES = [
  'AUTH_REQUIRED',
  'FORBIDDEN',
  'NOT_FOUND',
  'VALIDATION_FAILED',
  'CONFLICT',
  'RATE_LIMITED',
  'BACKEND_ERROR',
  'BACKEND_UNAVAILABLE',
  'TIMEOUT',
  'OUTCOME_UNKNOWN',
  'BAD_RESPONSE',
  'CONFIG_INVALID',
  'CREDENTIAL_INVALID',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface JobPilotErrorOptions {
  /** Actionable next step shown to the model. */
  hint?: string;
  /** HTTP status from the backend, when there was one. */
  status?: number;
  /** Structured backend details (validation errors, conflict context). */
  details?: unknown;
  /** Raw backend message, if it differs from the local summary. */
  backendMessage?: string;
}

export class JobPilotError extends Error {
  readonly code: ErrorCode;
  readonly hint?: string;
  readonly status?: number;
  readonly details?: unknown;
  readonly backendMessage?: string;

  constructor(code: ErrorCode, message: string, options: JobPilotErrorOptions = {}) {
    super(message);
    this.name = 'JobPilotError';
    this.code = code;
    if (options.hint !== undefined) this.hint = options.hint;
    if (options.status !== undefined) this.status = options.status;
    if (options.details !== undefined) this.details = options.details;
    if (options.backendMessage !== undefined) this.backendMessage = options.backendMessage;
  }
}

export function isJobPilotError(value: unknown): value is JobPilotError {
  return value instanceof JobPilotError;
}

export interface ToolErrorResult {
  // Matches the SDK's result base type, which carries a string index signature.
  [key: string]: unknown;
  content: Array<{ type: 'text'; text: string }>;
  isError: true;
}

/** Renders any thrown value as an MCP tool error the model can act on. */
export function toToolError(error: unknown): ToolErrorResult {
  const jobPilot = isJobPilotError(error)
    ? error
    : new JobPilotError('BACKEND_ERROR', 'Unexpected internal error.', {
        hint: 'Do not retry blindly. Check the server logs on stderr.',
      });

  const detail =
    jobPilot.details && typeof jobPilot.details === 'object'
      ? formatDetails(jobPilot.details)
      : '';
  const hint = jobPilot.hint ? ` ${jobPilot.hint}` : '';
  return {
    content: [{ type: 'text', text: `[${jobPilot.code}] ${jobPilot.message}${detail}${hint}` }],
    isError: true,
  };
}

function formatDetails(details: object): string {
  const record = details as Record<string, unknown>;
  const messages = record['message'];
  if (Array.isArray(messages)) {
    const joined = messages.filter((m): m is string => typeof m === 'string').join('; ');
    if (joined) return ` ${joined}`;
  }
  if (typeof messages === 'string' && messages) return ` ${messages}`;
  return '';
}
