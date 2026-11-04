/**
 * In-process limits required by the MCP specification.
 *
 * The server is local and single-user, but a runaway model loop must still not
 * hammer the backend. Limits are counted per rolling minute; exceeding one
 * returns a rate-limit error instead of silently dropping a call.
 */

import { JobPilotError } from './errors.js';

export interface RateLimiterOptions {
  readonly maxCallsPerMinute: number;
  readonly maxMutationsPerMinute: number;
  readonly maxConcurrent: number;
  readonly now?: () => number;
}

type CallKind = 'read' | 'mutate';

const WINDOW_MS = 60_000;

export class RateLimiter {
  private readonly maxCallsPerMinute: number;
  private readonly maxMutationsPerMinute: number;
  private readonly maxConcurrent: number;
  private readonly now: () => number;

  private readonly calls: number[] = [];
  private readonly mutations: number[] = [];
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(options: RateLimiterOptions) {
    if (options.maxCallsPerMinute < 1 || options.maxMutationsPerMinute < 1) {
      throw new Error('Rate limits must be positive');
    }
    if (options.maxConcurrent < 1) throw new Error('Max concurrency must be positive');
    this.maxCallsPerMinute = options.maxCallsPerMinute;
    this.maxMutationsPerMinute = options.maxMutationsPerMinute;
    this.maxConcurrent = options.maxConcurrent;
    this.now = options.now ?? Date.now;
  }

  /** Throws when the call would exceed a per-minute limit. */
  check(kind: CallKind): void {
    const now = this.now();
    prune(this.calls, now);
    prune(this.mutations, now);

    if (this.calls.length >= this.maxCallsPerMinute) {
      throw new JobPilotError('RATE_LIMITED', 'Too many JobPilot tool calls in the last minute.', {
        hint: 'Wait a moment before trying again.',
      });
    }
    if (kind === 'mutate' && this.mutations.length >= this.maxMutationsPerMinute) {
      throw new JobPilotError('RATE_LIMITED', 'Too many JobPilot changes in the last minute.', {
        hint: 'Wait a moment and inspect the application state before retrying.',
      });
    }

    this.calls.push(now);
    if (kind === 'mutate') this.mutations.push(now);
  }

  /** Runs a task while holding one of the outbound-request slots. */
  async run<T>(task: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await task();
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.active < this.maxConcurrent) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.queue.push(() => {
        this.active += 1;
        resolve();
      });
    });
  }

  private release(): void {
    this.active -= 1;
    const next = this.queue.shift();
    if (next) next();
  }
}

function prune(timestamps: number[], now: number): void {
  while (timestamps.length > 0 && (timestamps[0] ?? 0) <= now - WINDOW_MS) {
    timestamps.shift();
  }
}
