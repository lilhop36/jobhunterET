import { describe, expect, it } from 'vitest';

import { normalizeWhitespace, stripSensitive, toIso, truncate } from '../../src/format.js';

describe('formatting', () => {
  it('truncates long text and flags it', () => {
    expect(truncate('abcdef', 3)).toEqual({ value: 'abc', truncated: true });
    expect(truncate('abc', 3)).toEqual({ value: 'abc', truncated: false });
    expect(truncate(null, 3)).toEqual({ value: null, truncated: false });
  });

  it('normalizes dates to ISO strings', () => {
    expect(toIso('2026-11-04T18:00:00.000Z')).toBe('2026-11-04T18:00:00.000Z');
    expect(toIso(null)).toBeNull();
    expect(toIso('not a date')).toBeNull();
  });

  it('collapses whitespace for the vacancy echo', () => {
    expect(normalizeWhitespace('  Senior   Backend\nEngineer ')).toBe('Senior Backend Engineer');
  });

  describe('redaction', () => {
    it('removes secret-shaped keys at every depth', () => {
      const input = {
        id: 'job-1',
        userId: 'user-1',
        token: 'secret',
        nested: {
          accessToken: 'secret',
          items: [{ password: 'x', title: 'Engineer' }],
        },
      };

      expect(stripSensitive(input)).toEqual({
        id: 'job-1',
        nested: { items: [{ title: 'Engineer' }] },
      });
    });

    it('keeps ordinary prose that happens to contain the word token', () => {
      const input = { description: 'We use a token bucket for rate limiting.' };
      expect(stripSensitive(input)).toEqual(input);
    });

    it('does not strip email addresses from an opted-in contact section', () => {
      const input = { contact: { email: 'candidate@example.com' } };
      expect(stripSensitive(input)).toEqual(input);
    });
  });
});
