import { describe, expect, it } from 'vitest';

import { RateLimiter } from '../../src/rate-limit.js';

function limiter(now: () => number, overrides: Partial<ConstructorParameters<typeof RateLimiter>[0]> = {}) {
  return new RateLimiter({
    maxCallsPerMinute: 60,
    maxMutationsPerMinute: 20,
    maxConcurrent: 4,
    now,
    ...overrides,
  });
}

describe('rate limiter', () => {
  it('allows 60 calls per rolling minute and rejects the 61st', () => {
    let now = 0;
    const service = limiter(() => now);
    for (let index = 0; index < 60; index += 1) service.check('read');

    expect(() => service.check('read')).toThrow(/Too many JobPilot tool calls/);

    now = 60_001;
    expect(() => service.check('read')).not.toThrow();
  });

  it('limits mutations separately', () => {
    let now = 0;
    const service = limiter(() => now);
    for (let index = 0; index < 20; index += 1) service.check('mutate');

    expect(() => service.check('mutate')).toThrow(/Too many JobPilot changes/);
    expect(() => service.check('read')).not.toThrow();
  });

  it('caps concurrent outbound requests', async () => {
    const service = limiter(Date.now, { maxConcurrent: 2 });
    let active = 0;
    let peak = 0;

    const task = async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
    };

    await Promise.all([service.run(task), service.run(task), service.run(task), service.run(task)]);
    expect(peak).toBe(2);
  });

  it('releases the slot when a task fails', async () => {
    const service = limiter(Date.now, { maxConcurrent: 1 });
    await expect(
      service.run(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    await expect(service.run(async () => 'ok')).resolves.toBe('ok');
  });
});
