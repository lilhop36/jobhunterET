import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadConfig } from '../../src/config.js';
import {
  credentialPath,
  credentialsPermissions,
  decodeJwtPayload,
  defaultCredentialsPath,
  deleteCredentials,
  isTokenExpired,
  readCredentials,
  resolveToken,
  tokenExpiry,
  writeCredentials,
  type Credentials,
} from '../../src/credentials.js';
import { JobPilotError } from '../../src/errors.js';

function jwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.signature`;
}

const validToken = jwt({ sub: 'user-1', exp: Math.floor(Date.now() / 1000) + 3600 });

function credentials(overrides: Partial<Credentials> = {}): Credentials {
  return {
    version: 1,
    apiUrl: 'http://127.0.0.1:3210/api',
    token: validToken,
    obtainedAt: new Date().toISOString(),
    expiresAt: tokenExpiry(validToken),
    ...overrides,
  };
}

let directory: string;
let filePath: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'jobpilot-mcp-test-'));
  filePath = join(directory, 'credentials.json');
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe('credential paths', () => {
  it('uses the Windows application-data directory', () => {
    expect(
      defaultCredentialsPath({
        platform: 'win32',
        env: { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' },
        homeDir: 'C:\\Users\\me',
      }),
    ).toBe('C:\\Users\\me\\AppData\\Roaming\\jobpilot-mcp\\credentials.json');
  });

  it('uses Application Support on macOS', () => {
    expect(defaultCredentialsPath({ platform: 'darwin', homeDir: '/Users/me' })).toBe(
      '/Users/me/Library/Application Support/jobpilot-mcp/credentials.json',
    );
  });

  it('uses XDG_CONFIG_HOME on Linux', () => {
    expect(
      defaultCredentialsPath({
        platform: 'linux',
        env: { XDG_CONFIG_HOME: '/home/me/.config-custom' },
        homeDir: '/home/me',
      }),
    ).toBe('/home/me/.config-custom/jobpilot-mcp/credentials.json');
  });

  it('falls back to ~/.config on Linux', () => {
    expect(defaultCredentialsPath({ platform: 'linux', env: {}, homeDir: '/home/me' })).toBe(
      '/home/me/.config/jobpilot-mcp/credentials.json',
    );
  });

  it('honours the JOBPILOT_CREDENTIALS_FILE override', () => {
    const config = loadConfig({ JOBPILOT_CREDENTIALS_FILE: filePath });
    expect(credentialPath(config)).toBe(filePath);
  });
});

describe('credential storage', () => {
  it('writes and reads a credential atomically', async () => {
    await writeCredentials(filePath, credentials(), { applyAcl: async () => undefined });

    const stored = await readCredentials(filePath);
    expect(stored?.token).toBe(validToken);
    expect(stored?.apiUrl).toBe('http://127.0.0.1:3210/api');

    const raw = await readFile(filePath, 'utf8');
    expect(raw).not.toContain('password');
    expect(raw).not.toContain('email');
  });

  it('returns null when the file does not exist', async () => {
    expect(await readCredentials(filePath)).toBeNull();
  });

  it('rejects malformed JSON', async () => {
    await writeFile(filePath, '{not json', 'utf8');
    await expect(readCredentials(filePath)).rejects.toBeInstanceOf(JobPilotError);
  });

  it('rejects an unexpected shape', async () => {
    await writeFile(filePath, JSON.stringify({ version: 1, token: 'x' }), 'utf8');
    await expect(readCredentials(filePath)).rejects.toBeInstanceOf(JobPilotError);
  });

  it('fails closed when the ACL cannot be applied', async () => {
    const failingAcl = vi.fn(async () => {
      throw new Error('icacls failed');
    });
    await expect(
      writeCredentials(filePath, credentials(), { platform: 'win32', applyAcl: failingAcl }),
    ).rejects.toThrow(JobPilotError);
    expect(await readCredentials(filePath)).toBeNull();
    expect(failingAcl).toHaveBeenCalledOnce();
  });

  it('does not leave a temporary file behind on failure', async () => {
    await writeCredentials(filePath, credentials(), { applyAcl: async () => undefined });
    await expect(
      writeCredentials(filePath, credentials(), {
        platform: 'win32',
        applyAcl: async () => {
          throw new Error('denied');
        },
      }),
    ).rejects.toThrow(JobPilotError);
    const stored = await readCredentials(filePath);
    expect(stored?.token).toBe(validToken);
  });

  it('deletes the file and reports whether it existed', async () => {
    await writeCredentials(filePath, credentials(), { applyAcl: async () => undefined });
    expect(await deleteCredentials(filePath)).toBe(true);
    expect(await deleteCredentials(filePath)).toBe(false);
  });

  it('reports missing permissions for an absent file', async () => {
    expect(await credentialsPermissions(filePath)).toBe('missing');
  });
});

describe('JWT decoding', () => {
  it('reads the exp claim without verifying the signature', () => {
    const payload = decodeJwtPayload(validToken);
    expect(payload?.['sub']).toBe('user-1');
    expect(typeof payload?.['exp']).toBe('number');
  });

  it('returns null for a malformed token', () => {
    expect(decodeJwtPayload('not-a-jwt')).toBeNull();
    expect(decodeJwtPayload('a.b')).toBeNull();
    expect(tokenExpiry('a.b.c')).toBeNull();
  });

  it('treats a token inside the clock-skew window as expired', () => {
    const soon = jwt({ exp: Math.floor(Date.now() / 1000) + 30 });
    expect(isTokenExpired(soon)).toBe(true);
  });

  it('accepts a token that is comfortably in the future', () => {
    expect(isTokenExpired(validToken)).toBe(false);
  });

  it('proceeds when the token has no exp claim', () => {
    expect(isTokenExpired(jwt({ sub: 'user-1' }))).toBe(false);
  });
});

describe('token resolution', () => {
  const base = loadConfig({});

  it('prefers JOBPILOT_TOKEN over the file', async () => {
    await writeCredentials(filePath, credentials(), { applyAcl: async () => undefined });
    const config = { ...base, tokenOverride: validToken, credentialsFile: filePath };
    const resolved = await resolveToken(config);
    expect(resolved).toMatchObject({ source: 'env', token: validToken });
  });

  it('uses the credential file when no override is set', async () => {
    await writeCredentials(filePath, credentials(), { applyAcl: async () => undefined });
    const config = { ...base, credentialsFile: filePath };
    const resolved = await resolveToken(config);
    expect(resolved?.source).toBe('file');
  });

  it('returns null when there is no credential at all', async () => {
    const config = { ...base, credentialsFile: join(directory, 'absent.json') };
    expect(await resolveToken(config)).toBeNull();
  });

  it('stops on an expired file token instead of falling back', async () => {
    const expired = jwt({ exp: Math.floor(Date.now() / 1000) - 10 });
    await writeCredentials(filePath, credentials({ token: expired }), {
      applyAcl: async () => undefined,
    });
    const config = { ...base, credentialsFile: filePath };
    await expect(resolveToken(config)).rejects.toThrow(JobPilotError);
  });

  it('stops when the stored credential belongs to another API URL', async () => {
    await writeCredentials(filePath, credentials({ apiUrl: 'http://127.0.0.1:9999/api' }), {
      applyAcl: async () => undefined,
    });
    const config = { ...base, credentialsFile: filePath };
    await expect(resolveToken(config)).rejects.toThrow(JobPilotError);
  });
});
