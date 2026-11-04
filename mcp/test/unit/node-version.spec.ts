import { describe, expect, it } from 'vitest';

import { JobPilotError } from '../../src/errors.js';
import { assertNodeVersion } from '../../src/node-version.js';

describe('Node runtime check', () => {
  it('accepts Node 24 and later', () => {
    expect(() => assertNodeVersion('24.0.0')).not.toThrow();
    expect(() => assertNodeVersion('26.4.0')).not.toThrow();
  });

  it('rejects an older runtime with an actionable error', () => {
    try {
      assertNodeVersion('20.19.0');
      throw new Error('expected assertNodeVersion to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(JobPilotError);
      expect((error as JobPilotError).code).toBe('CONFIG_INVALID');
      expect((error as JobPilotError).message).toContain('24 or later');
    }
  });

  it('rejects a malformed version string', () => {
    expect(() => assertNodeVersion('unknown')).toThrow(JobPilotError);
  });
});
