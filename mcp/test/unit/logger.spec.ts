import { describe, expect, it } from 'vitest';

import { createLogger } from '../../src/logger.js';

function capture() {
  const lines: string[] = [];
  const log = createLogger('debug', (line) => lines.push(line), () => new Date('2026-11-04T18:00:00.000Z'));
  return { log, lines };
}

describe('logger', () => {
  it('writes one JSON object per line', () => {
    const { log, lines } = capture();
    log.info('server_started', { apiUrl: 'http://127.0.0.1:3210/api', readOnly: true });

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toEqual({
      ts: '2026-11-04T18:00:00.000Z',
      level: 'info',
      event: 'server_started',
      apiUrl: 'http://127.0.0.1:3210/api',
      readOnly: true,
    });
  });

  it('honours the level threshold', () => {
    const lines: string[] = [];
    const log = createLogger('warn', (line) => lines.push(line));
    log.debug('ignored');
    log.info('ignored');
    log.warn('kept');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!).level).toBe('warn');
  });

  it('drops secret-shaped fields even when a caller passes them', () => {
    const { log, lines } = capture();
    log.info('login', { email: 'candidate@example.com', password: 'hunter2', token: 'jwt' });

    const entry = JSON.parse(lines[0]!);
    expect(entry.email).toBe('candidate@example.com');
    expect(entry.password).toBeUndefined();
    expect(entry.token).toBeUndefined();
  });

  it('records an Error as its message only', () => {
    const { log, lines } = capture();
    log.error('transport_error', { error: new Error('pipe closed') });
    expect(JSON.parse(lines[0]!).error).toBe('pipe closed');
  });
});
