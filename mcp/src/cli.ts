#!/usr/bin/env node
/**
 * Operator CLI: login, logout, status.
 *
 * The CLI is never exposed as an MCP tool. It is the only place a password is
 * read, and it prints no token, email or password.
 */

import { input, password as passwordPrompt } from '@inquirer/prompts';

import { loginRequest } from './auth.js';
import { loadConfig, normalizeApiUrl } from './config.js';
import {
  credentialPath,
  credentialsPermissions,
  deleteCredentials,
  isTokenExpired,
  readCredentials,
  tokenExpiry,
  writeCredentials,
} from './credentials.js';
import { JobPilotError, isJobPilotError } from './errors.js';
import { assertNodeVersion } from './node-version.js';

type Command = 'login' | 'logout' | 'status';

interface ParsedArgs {
  readonly command: Command;
  readonly apiUrl: string | null;
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const [command, ...rest] = argv;
  if (command !== 'login' && command !== 'logout' && command !== 'status') {
    throw new JobPilotError('CONFIG_INVALID', 'Usage: jobpilot-mcp <login|logout|status> [--api-url <url>]', {
      hint: 'Run `jobpilot-mcp login` to store a credential.',
    });
  }

  let apiUrl: string | null = null;
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg === '--api-url') {
      const value = rest[index + 1];
      if (!value) {
        throw new JobPilotError('CONFIG_INVALID', '--api-url requires a value.');
      }
      apiUrl = value;
      index += 1;
      continue;
    }
    if (arg?.startsWith('--api-url=')) {
      apiUrl = arg.slice('--api-url='.length);
      continue;
    }
    throw new JobPilotError('CONFIG_INVALID', `Unknown argument "${arg}".`);
  }

  return { command, apiUrl };
}

async function runLogin(apiUrlArgument: string | null): Promise<void> {
  const config = loadConfig();
  const apiUrl = apiUrlArgument ? normalizeApiUrl(apiUrlArgument) : config.apiUrl;

  const email = (await input({ message: 'JobPilot email' })).trim();
  const password = await passwordPrompt({ message: 'JobPilot password', mask: '*' });

  const result = await loginRequest(apiUrl, email, password);
  const obtainedAt = new Date().toISOString();
  const expiresAt = tokenExpiry(result.accessToken);
  const filePath = credentialPath({ ...config, apiUrl });

  await writeCredentials(filePath, {
    version: 1,
    apiUrl,
    token: result.accessToken,
    obtainedAt,
    expiresAt,
  });

  process.stdout.write(
    [
      'Signed in.',
      `API URL: ${apiUrl}`,
      `Credential file: ${filePath}`,
      `Expires: ${expiresAt ?? 'unknown (the backend remains the authority)'}`,
      '',
    ].join('\n'),
  );
}

async function runLogout(): Promise<void> {
  const config = loadConfig();
  const filePath = credentialPath(config);
  const removed = await deleteCredentials(filePath);

  process.stdout.write(`${removed ? 'Removed' : 'No credential file at'} ${filePath}\n`);
  if (config.tokenOverride) {
    process.stdout.write(
      'Warning: JOBPILOT_TOKEN is set in the environment and still takes precedence; unset it yourself.\n',
    );
  }
}

async function runStatus(): Promise<void> {
  const config = loadConfig();
  const filePath = credentialPath(config);
  const stored = await readCredentials(filePath);
  const permissions = await credentialsPermissions(filePath);

  const lines = [
    `API URL: ${config.apiUrl}`,
    `Mode: ${config.readOnly ? 'read-only (default)' : 'writable (controlled tools enabled)'}`,
    `Credential source: ${config.tokenOverride ? 'JOBPILOT_TOKEN environment variable' : 'credential file'}`,
    `Credential file: ${filePath}`,
    `File permissions: ${permissions}`,
  ];

  if (config.tokenOverride) {
    const expiresAt = tokenExpiry(config.tokenOverride);
    lines.push(`Token expiry: ${expiresAt ?? 'unknown'}`);
    lines.push(`Token state: ${isTokenExpired(config.tokenOverride) ? 'expired' : 'usable'}`);
  } else if (stored) {
    lines.push(`Stored API URL: ${stored.apiUrl}`);
    lines.push(`Token expiry: ${stored.expiresAt ?? 'unknown'}`);
    lines.push(`Token state: ${isTokenExpired(stored.token) ? 'expired — run login again' : 'usable'}`);
  } else {
    lines.push('Token state: none — run `jobpilot-mcp login`');
  }

  process.stdout.write(`${lines.join('\n')}\n`);
}

async function main(): Promise<void> {
  assertNodeVersion();
  const { command, apiUrl } = parseArgs(process.argv.slice(2));

  if (command === 'login') await runLogin(apiUrl);
  else if (command === 'logout') await runLogout();
  else await runStatus();
}

main().catch((error: unknown) => {
  if (error instanceof Error && error.name === 'ExitPromptError') {
    process.stderr.write('Cancelled.\n');
    process.exitCode = 130;
    return;
  }
  if (isJobPilotError(error)) {
    process.stderr.write(`[${error.code}] ${error.message}\n`);
    if (error.hint) process.stderr.write(`${error.hint}\n`);
  } else {
    process.stderr.write('Login command failed with an unexpected error.\n');
  }
  process.exitCode = 1;
});
