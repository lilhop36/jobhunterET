/**
 * Tool registration entry point.
 *
 * `registerReadTools` wires the nine approved read-only tools. The seven
 * controlled tools (Phase 11.5) live in `controlled.js` and are registered by
 * `server.js` only when `config.readOnly === false`.
 *
 * `PROTECTED_TOOL_NAMES` lists operations that are human-only in the JobPilot
 * web UI. They must never be registered under any configuration; tests assert
 * their absence from `tools/list`.
 */

import type { McpServer } from '@modelcontextprotocol/server';

import type { ServerDependencies } from '../server.js';
import { registerApplicationTools } from './applications.js';
import { registerJobTools } from './jobs.js';
import { registerProfileTools } from './profile.js';

export const READ_TOOL_NAMES = [
  'search_ethiopian_jobs',
  'get_job_details',
  'get_job_recommendations',
  'explain_job_match',
  'get_candidate_profile',
  'list_applications',
  'get_application_timeline',
  'list_upcoming_interviews',
  'list_pending_followups',
] as const;

export const READ_WRITE_TOOL_NAMES = [
  ...READ_TOOL_NAMES,
  'generate_application_package',
  'create_application_draft',
  'get_application_draft',
  'add_application_note',
  'schedule_followup',
  'record_employer_response',
  'record_interview',
] as const;

export const PROTECTED_TOOL_NAMES = [
  'approve_application_draft',
  'attest_application_contents',
  'submit_application',
  'confirm_application_sent',
  'confirm_withdrawal_sent',
] as const;

export function registerReadTools(server: McpServer, deps: ServerDependencies): void {
  registerJobTools(server, deps);
  registerProfileTools(server, deps);
  registerApplicationTools(server, deps);
}