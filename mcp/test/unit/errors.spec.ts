import { describe, expect, it } from 'vitest';

import { JobPilotError, isJobPilotError, toToolError } from '../../src/errors.js';

describe('tool errors', () => {
  it('renders code, message and hint', () => {
    const result = toToolError(
      new JobPilotError('NOT_FOUND', 'The job was not found.', { hint: 'Check the job id.' }),
    );
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toBe('[NOT_FOUND] The job was not found. Check the job id.');
  });

  it('includes backend validation messages when present', () => {
    const result = toToolError(
      new JobPilotError('VALIDATION_FAILED', 'The request was rejected as invalid.', {
        details: { message: ['body must be shorter'] },
      }),
    );
    expect(result.content[0]?.text).toContain('body must be shorter');
  });

  it('does not leak internals for an unknown error', () => {
    const result = toToolError(new Error('database password is hunter2'));
    expect(result.content[0]?.text).toBe(
      '[BACKEND_ERROR] Unexpected internal error. Do not retry blindly. Check the server logs on stderr.',
    );
  });

  it('recognizes JobPilotError instances', () => {
    expect(isJobPilotError(new JobPilotError('TIMEOUT', 'no response'))).toBe(true);
    expect(isJobPilotError(new Error('other'))).toBe(false);
  });
});
