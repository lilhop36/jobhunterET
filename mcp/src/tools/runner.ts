/**
 * Shared tool execution path.
 *
 * Every read tool runs through `runRead`, so logging, redaction, allowlist
 * parsing and error rendering cannot drift between tools. A schema mismatch is
 * a contract failure between this MCP build and the backend, never a silent
 * partial success.
 */

import * as z from 'zod/v4';

import { JobPilotError, toToolError } from '../errors.js';
import { stripSensitive } from '../format.js';
import type { ServerDependencies } from '../server.js';

export const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export interface ToolTextResult {
  // Matches the SDK's result base type, which carries a string index signature.
  [key: string]: unknown;
  content: Array<{ type: 'text'; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: true;
}

/**
 * Runs one read-only tool call.
 *
 * - `stripSensitive` removes secret-shaped keys before they reach the schema.
 * - `schema.parse` keeps only the allowlisted fields and validates the shape.
 * - the same parsed object is used for both text and structured content.
 */
export async function runRead<Output>(
  deps: ServerDependencies,
  toolName: string,
  schema: z.ZodType<Output>,
  work: () => Promise<unknown>,
): Promise<ToolTextResult> {
  return runTool(deps, toolName, 'read', schema, work);
}

/**
 * Runs one controlled (writable-mode) tool call.
 *
 * Same contract as `runRead`: no retry, no silent partial success. The API
 * client itself enforces the no-retry rule for mutations and surfaces
 * `OUTCOME_UNKNOWN` when a mutation's outcome cannot be determined.
 */
export async function runMutation<Output>(
  deps: ServerDependencies,
  toolName: string,
  schema: z.ZodType<Output>,
  work: () => Promise<unknown>,
): Promise<ToolTextResult> {
  return runTool(deps, toolName, 'mutate', schema, work);
}

async function runTool<Output>(
  deps: ServerDependencies,
  toolName: string,
  kind: 'read' | 'mutate',
  schema: z.ZodType<Output>,
  work: () => Promise<unknown>,
): Promise<ToolTextResult> {
  const startedAt = Date.now();
  try {
    const raw = await work();
    const parsed = schema.parse(stripSensitive(raw));
    deps.log.debug('tool_call_ok', {
      tool: toolName,
      kind,
      durationMs: Date.now() - startedAt,
    });
    return {
      content: [{ type: 'text', text: JSON.stringify(parsed, null, 2) }],
      structuredContent: parsed as Record<string, unknown>,
    };
  } catch (error) {
    const mapped =
      error instanceof z.ZodError
        ? new JobPilotError(
            'BAD_RESPONSE',
            'The JobPilot backend returned data this MCP build does not recognise.',
            {
              hint: 'Check that the backend and MCP server are the same JobPilot version.',
            },
          )
        : error;

    deps.log.warn('tool_call_failed', {
      tool: toolName,
      kind,
      code: mapped instanceof JobPilotError ? mapped.code : 'INTERNAL',
      durationMs: Date.now() - startedAt,
    });
    return toToolError(mapped);
  }
}

/** Builds a query string, omitting empty values. */
export function queryString(values: Record<string, string | number | boolean | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue;
    params.set(key, String(value));
  }
  const encoded = params.toString();
  return encoded ? `?${encoded}` : '';
}
