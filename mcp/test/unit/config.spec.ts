import { describe, expect, it } from 'vitest';

import {
  DEFAULT_API_URL,
  DEFAULT_TIMEOUT_MS,
  loadConfig,
  normalizeApiUrl,
  parseReadOnly,
} from '../../src/config.js';
import { JobPilotError } from '../../src/errors.js';

describe('config', () => {
  it('defaults to the local API, read-only, 15s timeout', () => {
    const config = loadConfig({});
    expect(config.apiUrl).toBe(DEFAULT_API_URL);
    expect(config.readOnly).toBe(true);
    expect(config.timeoutMs).toBe(DEFAULT_TIMEOUT_MS);
    expect(config.packageTimeoutMs).toBe(60_000);
    expect(config.tokenOverride).toBeNull();
    expect(config.credentialsFile).toBeNull();
    expect(config.logLevel).toBe('info');
  });

  it('accepts localhost and IPv6 loopback', () => {
    expect(normalizeApiUrl('http://localhost:3210/api')).toBe('http://localhost:3210/api');
    expect(normalizeApiUrl('http://[::1]:3210/api')).toBe('http://[::1]:3210/api');
    expect(normalizeApiUrl('https://127.0.0.1:3210/api/')).toBe('https://127.0.0.1:3210/api');
  });

  it('adds /api when the base URL has no path', () => {
    expect(normalizeApiUrl('http://127.0.0.1:3210')).toBe('http://127.0.0.1:3210/api');
  });

  it.each([
    'http://0.0.0.0:3210/api',
    'http://example.com/api',
    'file:///tmp/api',
    'http://user:pass@127.0.0.1:3210/api',
    'http://127.0.0.1:3210/api?debug=1',
    'not-a-url',
  ])('rejects a non-loopback or malformed URL: %s', (value) => {
    expect(() => normalizeApiUrl(value)).toThrow(JobPilotError);
  });

  it('rejects loopback aliases that resolve outside the machine', () => {
    expect(() => normalizeApiUrl('http://127.0.0.1.nip.io:3210/api')).toThrow(JobPilotError);
  });

  describe('read-only mode is the default', () => {
    it.each([undefined, '', '1', 'true', 'TRUE'])('treats %s as read-only', (value) => {
      expect(parseReadOnly(value)).toBe(true);
    });

    it.each(['0', 'false', 'FALSE'])('treats %s as writable', (value) => {
      expect(parseReadOnly(value)).toBe(false);
    });

    it('fails closed on an unrecognized value', () => {
      expect(() => parseReadOnly('yes')).toThrow(JobPilotError);
    });
  });

  it('bounds the timeout', () => {
    expect(loadConfig({ JOBPILOT_MCP_TIMEOUT_MS: '1000' }).timeoutMs).toBe(1000);
    expect(loadConfig({ JOBPILOT_MCP_TIMEOUT_MS: '120000' }).timeoutMs).toBe(120_000);
    expect(() => loadConfig({ JOBPILOT_MCP_TIMEOUT_MS: '999' })).toThrow(JobPilotError);
    expect(() => loadConfig({ JOBPILOT_MCP_TIMEOUT_MS: '120001' })).toThrow(JobPilotError);
    expect(() => loadConfig({ JOBPILOT_MCP_TIMEOUT_MS: '1.5' })).toThrow(JobPilotError);
  });

  it('never lowers the package-generation timeout below 60s', () => {
    expect(loadConfig({ JOBPILOT_MCP_TIMEOUT_MS: '5000' }).packageTimeoutMs).toBe(60_000);
    expect(loadConfig({ JOBPILOT_MCP_TIMEOUT_MS: '90000' }).packageTimeoutMs).toBe(90_000);
  });

  it('reads the explicit token override', () => {
    const config = loadConfig({ JOBPILOT_TOKEN: 'secret-token' });
    expect(config.tokenOverride).toBe('secret-token');
  });

  it('validates the log level', () => {
    expect(loadConfig({ JOBPILOT_MCP_LOG_LEVEL: 'debug' }).logLevel).toBe('debug');
    expect(() => loadConfig({ JOBPILOT_MCP_LOG_LEVEL: 'verbose' })).toThrow(JobPilotError);
  });
});
