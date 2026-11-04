/**
 * Credential storage.
 *
 * One JSON file per operating-system account, readable only by that account.
 * The file holds a JWT and the API URL it belongs to. It never holds an email,
 * a password, a user id or profile data.
 *
 * The JWT is decoded for its `exp` claim only. Its signature is not verified
 * here; the backend remains the authority on whether a token is valid.
 */

import { execFile } from 'node:child_process';
import { chmod, mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, posix, win32 } from 'node:path';
import { promisify } from 'node:util';
import * as z from 'zod/v4';

import type { Config } from './config.js';
import { JobPilotError } from './errors.js';

const execFileAsync = promisify(execFile);

const CLOCK_SKEW_MS = 60_000;
const FILE_MODE = 0o600;
const DIR_MODE = 0o700;

const credentialSchema = z.object({
  version: z.literal(1),
  apiUrl: z.string().min(1),
  token: z.string().min(1),
  obtainedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime().nullable(),
});

export type Credentials = z.infer<typeof credentialSchema>;

export type CredentialSource = 'env' | 'file';

export interface ResolvedToken {
  readonly token: string;
  readonly source: CredentialSource;
  readonly expiresAt: string | null;
}

export interface CredentialStoreOptions {
  readonly platform?: NodeJS.Platform;
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
  /** Injection point for tests; defaults to the real `icacls` call. */
  readonly applyAcl?: (filePath: string) => Promise<void>;
}

export function defaultCredentialsPath(options: CredentialStoreOptions = {}): string {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const home = options.homeDir ?? homedir();

  if (platform === 'win32') {
    const appData = env['APPDATA']?.trim() || win32.join(home, 'AppData', 'Roaming');
    return win32.join(appData, 'jobpilot-mcp', 'credentials.json');
  }
  if (platform === 'darwin') {
    return posix.join(home, 'Library', 'Application Support', 'jobpilot-mcp', 'credentials.json');
  }
  const xdg = env['XDG_CONFIG_HOME']?.trim();
  const configHome = xdg && xdg !== '' ? xdg : posix.join(home, '.config');
  return posix.join(configHome, 'jobpilot-mcp', 'credentials.json');
}

export async function readCredentials(filePath: string): Promise<Credentials | null> {
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') return null;
    throw new JobPilotError('CREDENTIAL_INVALID', 'Could not read the credential file.', {
      hint: 'Run `jobpilot-mcp login` again.',
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new JobPilotError('CREDENTIAL_INVALID', 'The credential file is not valid JSON.', {
      hint: 'Run `jobpilot-mcp login` again.',
    });
  }

  const result = credentialSchema.safeParse(parsed);
  if (!result.success) {
    throw new JobPilotError('CREDENTIAL_INVALID', 'The credential file has an unexpected shape.', {
      hint: 'Run `jobpilot-mcp login` again.',
    });
  }
  return result.data;
}

export async function writeCredentials(
  filePath: string,
  credentials: Credentials,
  options: CredentialStoreOptions = {},
): Promise<void> {
  const platform = options.platform ?? process.platform;
  const applyAcl = options.applyAcl ?? applyWindowsAcl;
  const directory = dirname(filePath);
  const temporary = `${filePath}.${process.pid}.${Date.now()}.tmp`;

  try {
    await mkdir(directory, { recursive: true, mode: DIR_MODE });
    const body = `${JSON.stringify(credentials, null, 2)}\n`;
    await writeFile(temporary, body, { encoding: 'utf8', mode: FILE_MODE, flag: 'wx' });

    if (platform === 'win32') {
      await applyAcl(temporary);
    } else {
      await chmod(temporary, FILE_MODE);
    }
    await rename(temporary, filePath);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    if (error instanceof JobPilotError) throw error;
    throw new JobPilotError(
      'CREDENTIAL_INVALID',
      'Could not store the credential file with restricted permissions.',
      {
        hint: 'Check that the application-data directory is writable by your account only.',
      },
    );
  }
}

export async function deleteCredentials(filePath: string): Promise<boolean> {
  try {
    await unlink(filePath);
    return true;
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') return false;
    throw new JobPilotError('CREDENTIAL_INVALID', 'Could not delete the credential file.', {
      hint: 'Remove it manually from the path reported by `jobpilot-mcp status`.',
    });
  }
}

export type PermissionState = 'restricted' | 'too-open' | 'missing' | 'unknown';

export async function credentialsPermissions(
  filePath: string,
  options: CredentialStoreOptions = {},
): Promise<PermissionState> {
  const platform = options.platform ?? process.platform;
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return 'unknown';
    if (platform !== 'win32') {
      return (info.mode & 0o077) === 0 ? 'restricted' : 'too-open';
    }
    return await windowsPermissions(filePath);
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') return 'missing';
    return 'unknown';
  }
}

export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const payload = parts[1];
  if (!payload) return null;
  try {
    const decoded = Buffer.from(payload, 'base64url').toString('utf8');
    const parsed: unknown = JSON.parse(decoded);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function tokenExpiry(token: string): string | null {
  const payload = decodeJwtPayload(token);
  const exp = payload?.['exp'];
  if (typeof exp !== 'number' || !Number.isFinite(exp)) return null;
  return new Date(exp * 1000).toISOString();
}

export function isTokenExpired(token: string, nowMs: number = Date.now()): boolean {
  const payload = decodeJwtPayload(token);
  const exp = payload?.['exp'];
  if (typeof exp !== 'number' || !Number.isFinite(exp)) return false;
  return exp * 1000 <= nowMs + CLOCK_SKEW_MS;
}

/**
 * Resolves the bearer token for a request.
 *
 * `JOBPILOT_TOKEN` wins over the credential file. An expired token, or one
 * stored for a different API URL, is an auth error — never a reason to fall
 * back to another identity.
 */
export async function resolveToken(
  config: Config,
  options: CredentialStoreOptions = {},
): Promise<ResolvedToken | null> {
  if (config.tokenOverride !== null) {
    if (isTokenExpired(config.tokenOverride)) {
      throw new JobPilotError('AUTH_REQUIRED', 'The JOBPILOT_TOKEN value has expired.', {
        hint: 'Set a current token or unset JOBPILOT_TOKEN and run `jobpilot-mcp login`.',
      });
    }
    return {
      token: config.tokenOverride,
      source: 'env',
      expiresAt: tokenExpiry(config.tokenOverride),
    };
  }

  const filePath = credentialPath(config, options);
  const stored = await readCredentials(filePath);
  if (!stored) return null;

  if (normalizeBaseUrl(stored.apiUrl) !== normalizeBaseUrl(config.apiUrl)) {
    throw new JobPilotError(
      'AUTH_REQUIRED',
      'The stored credential belongs to a different JobPilot API URL.',
      { hint: 'Run `jobpilot-mcp login` for this API URL.' },
    );
  }
  if (isTokenExpired(stored.token)) {
    throw new JobPilotError('AUTH_REQUIRED', 'Your JobPilot session has expired.', {
      hint: 'Run `jobpilot-mcp login` again.',
    });
  }

  return { token: stored.token, source: 'file', expiresAt: stored.expiresAt };
}

export function credentialPath(
  config: Config,
  options: CredentialStoreOptions = {},
): string {
  return config.credentialsFile ?? defaultCredentialsPath(options);
}

function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '').toLowerCase();
}

async function applyWindowsAcl(filePath: string): Promise<void> {
  const user = windowsAccountName();
  try {
    await execFileAsync('icacls', [filePath, '/inheritance:r', '/grant:r', `${user}:F`], {
      windowsHide: true,
    });
  } catch {
    throw new JobPilotError(
      'CREDENTIAL_INVALID',
      'Could not restrict the credential file to your Windows account.',
      { hint: 'Login aborted; remove inheritance manually or run again from your own account.' },
    );
  }
}

function windowsAccountName(): string {
  const username = process.env['USERNAME']?.trim();
  const domain = process.env['USERDOMAIN']?.trim();
  if (username && domain) return `${domain}\\${username}`;
  if (username) return username;
  return process.env['USERPROFILE']?.split('\\').pop()?.trim() || 'CURRENT_USER';
}

async function windowsPermissions(filePath: string): Promise<PermissionState> {
  try {
    const { stdout } = await execFileAsync('icacls', [filePath], { windowsHide: true });
    const broad = /(BUILTIN\\Users|Everyone|AUTHENTICATED USERS|Authenticated Users)/i;
    return broad.test(stdout) ? 'too-open' : 'restricted';
  } catch {
    return 'unknown';
  }
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error;
}

export { FILE_MODE, DIR_MODE, CLOCK_SKEW_MS };
