/**
 * Phase 11.5 controlled-tool tests.
 *
 * Covers the writable-mode registry contract, the vacancy echo (mismatch,
 * normalization, null company), identity rejection, draft prose opt-in and
 * OUTCOME_UNKNOWN passthrough for mutations.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';

import { loadConfig } from '../../src/config.js';
import { createLogger } from '../../src/logger.js';
import { RateLimiter } from '../../src/rate-limit.js';
import { createServer } from '../../src/server.js';
import { PROTECTED_TOOL_NAMES, READ_TOOL_NAMES, READ_WRITE_TOOL_NAMES } from '../../src/tools/index.js';
import type { ServerDependencies } from '../../src/server.js';
import type { ApiClient } from '../../src/api-client.js';
import {
  draftViewFixture,
  eventFixture,
  interviewFixture,
  ISO,
  jobFixture,
  followUpFixture,
  packageFixture,
} from '../helpers/fixtures.js';

const CONTROLLED_NAMES = [
  'generate_application_package',
  'create_application_draft',
  'get_application_draft',
  'add_application_note',
  'schedule_followup',
  'record_employer_response',
  'record_interview',
] as const;

const MUTATION_NAMES = CONTROLLED_NAMES.filter((name) => name !== 'get_application_draft');

function makeDeps(overrides: Partial<ServerDependencies['config']> = {}): ServerDependencies {
  const config = { ...loadConfig({}), ...overrides } as ServerDependencies['config'];
  return {
    config,
    log: createLogger('error', () => undefined),
    limiter: new RateLimiter({ maxCallsPerMinute: 600, maxMutationsPerMinute: 200, maxConcurrent: 4 }),
    api: { get: vi.fn(), post: vi.fn(), request: vi.fn() } as unknown as ApiClient,
  };
}

interface ClientPair {
  client: Client;
  deps: ServerDependencies;
  cleanup: () => Promise<void>;
}

async function connect(deps: ServerDependencies): Promise<ClientPair> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createServer(deps);
  const client = new Client({ name: 'controlled-test', version: '1.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    deps,
    cleanup: async () => {
      await client.close();
      await server.close();
    },
  };
}

/** Routes the mock API client for controlled-tool calls. */
function mockBackend(deps: ServerDependencies, overrides: { job?: Record<string, unknown> } = {}) {
  const get = deps.api.get as unknown as ReturnType<typeof vi.fn>;
  const post = deps.api.post as unknown as ReturnType<typeof vi.fn>;
  get.mockImplementation(async (path: string) => {
    if (path.startsWith('/jobs/')) return jobFixture(overrides.job);
    if (path.startsWith('/application-drafts/')) return draftViewFixture();
    throw new Error(`unexpected GET ${path}`);
  });
  post.mockImplementation(async (path: string, body: any) => {
    if (path.endsWith('/package')) return packageFixture();
    if (path === '/application-drafts') return draftViewFixture();
    if (path.endsWith('/events')) return eventFixture({ kind: body?.kind ?? 'NOTE', detail: {} });
    if (path.endsWith('/follow-ups')) return followUpFixture({ job: { id: 'job-1', title: 'Backend Engineer', company: 'ACME' } });
    if (path.endsWith('/interviews')) return interviewFixture({ advanceStage: undefined });
    throw new Error(`unexpected POST ${path}`);
  });
  return { get, post };
}

function echoArgs(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { jobId: 'job-1', jobTitle: 'Backend Engineer', company: 'ACME', ...overrides };
}

const calls: Array<[string, Record<string, unknown>]> = [
  ['generate_application_package', echoArgs()],
  ['create_application_draft', echoArgs()],
  ['add_application_note', echoArgs({ body: 'Recruiter call went well.' })],
  ['schedule_followup', echoArgs({ dueAt: ISO })],
  ['record_employer_response', echoArgs({ kind: 'OFFER' })],
  ['record_interview', echoArgs({ kind: 'VIDEO' })],
];

interface CallResult {
  isError?: boolean;
  content?: Array<{ text?: string }>;
  structuredContent?: Record<string, unknown>;
}

async function call(pair: ClientPair, name: string, args: Record<string, unknown>): Promise<CallResult> {
  return (await pair.client.callTool({ name, arguments: args })) as CallResult;
}

afterEach(async () => {
  // individual tests close their own pair
});

describe('writable-mode registry', () => {
  it('registers exactly the nine read tools when read-only', async () => {
    const pair = await connect(makeDeps());
    try {
      const result = await pair.client.listTools();
      expect(result.tools).toHaveLength(9);
      const names = result.tools.map((tool) => tool.name).sort();
      expect(names).toEqual([...READ_TOOL_NAMES].sort());
      for (const name of CONTROLLED_NAMES) {
        expect(names).not.toContain(name);
      }
      for (const name of PROTECTED_TOOL_NAMES) {
        expect(names).not.toContain(name);
      }
    } finally {
      await pair.cleanup();
    }
  });

  it('registers exactly the sixteen read-write tools when writable', async () => {
    const pair = await connect(makeDeps({ readOnly: false }));
    try {
      const result = await pair.client.listTools();
      expect(result.tools).toHaveLength(16);
      const names = result.tools.map((tool) => tool.name).sort();
      expect(names).toEqual([...READ_WRITE_TOOL_NAMES].sort());
      for (const name of PROTECTED_TOOL_NAMES) {
        expect(names).not.toContain(name);
      }
    } finally {
      await pair.cleanup();
    }
  });

  it('annotates controlled reads as read-only and mutations as writes', async () => {
    const pair = await connect(makeDeps({ readOnly: false }));
    try {
      const result = await pair.client.listTools();
      for (const tool of result.tools) {
        expect(tool.description).toBeTruthy();
        const props = (tool.inputSchema as { properties?: Record<string, unknown> }).properties ?? {};
        expect(Object.keys(props)).not.toContain('userId');
        expect(Object.keys(props)).not.toContain('candidateConfirmed');
        if (MUTATION_NAMES.includes(tool.name as (typeof MUTATION_NAMES)[number])) {
          expect(tool.annotations?.readOnlyHint).toBe(false);
        }
        if (tool.name === 'get_application_draft') {
          expect(tool.annotations?.readOnlyHint).toBe(true);
        }
      }
    } finally {
      await pair.cleanup();
    }
  });
});

describe('vacancy echo validation', () => {
  it('accepts all six mutations when the echo matches the canonical vacancy', async () => {
    const deps = makeDeps({ readOnly: false });
    const { post } = mockBackend(deps);
    const pair = await connect(deps);
    try {
      for (const [name, args] of calls) {
        const result = await call(pair, name, args);
        expect(result.isError, `${name} failed: ${result.content?.[0]?.text ?? ''}`).toBeUndefined();
        expect(result.structuredContent).toBeTruthy();
      }
      expect(post).toHaveBeenCalledTimes(6);
    } finally {
      await pair.cleanup();
    }
  });

  it('refuses every mutation on a title mismatch before any write', async () => {
    const deps = makeDeps({ readOnly: false });
    const { post } = mockBackend(deps);
    const pair = await connect(deps);
    try {
      for (const [name, args] of calls) {
        const result = await call(pair, name, { ...args, jobTitle: 'Data Engineer' });
        expect(result.isError, `${name} should have failed`).toBe(true);
        expect(result.content?.[0]?.text).toContain('[CONFLICT]');
        expect(result.content?.[0]?.text).toContain('Backend Engineer');
      }
      expect(post).not.toHaveBeenCalled();
    } finally {
      await pair.cleanup();
    }
  });

  it('normalizes case, whitespace and NFKC forms without fuzzy matching', async () => {
    const deps = makeDeps({ readOnly: false });
    const { post } = mockBackend(deps);
    const pair = await connect(deps);
    try {
      const accepted = await call(pair, 'add_application_note', echoArgs({
        body: 'note',
        jobTitle: '  BACKEND   engineer  ',
      }));
      expect(accepted.isError).toBeUndefined();

      const nfkc = await call(pair, 'add_application_note', echoArgs({
        body: 'note 2',
        jobTitle: 'Ｂａｃｋｅｎｄ Engineer',
      }));
      expect(nfkc.isError).toBeUndefined();

      // One different character is a mismatch, not a fuzzy match.
      const nearMiss = await call(pair, 'add_application_note', echoArgs({
        body: 'note 3',
        jobTitle: 'Backend Engineerz',
      }));
      expect(nearMiss.isError).toBe(true);
      expect(nearMiss.content?.[0]?.text).toContain('[CONFLICT]');
      expect(post.mock.calls.filter((c: any[]) => c[0].endsWith('/events'))).toHaveLength(2);
    } finally {
      await pair.cleanup();
    }
  });

  it('accepts company null only when the canonical vacancy has no company', async () => {
    const deps = makeDeps({ readOnly: false });
    const { post, get } = mockBackend(deps);
    const pair = await connect(deps);
    try {
      // Canonical company is empty in this scenario.
      get.mockImplementation(async (path: string) => {
        if (path.startsWith('/jobs/')) return jobFixture({ company: '' });
        if (path.startsWith('/application-drafts/')) return draftViewFixture();
        throw new Error(`unexpected GET ${path}`);
      });

      const nullOk = await call(pair, 'add_application_note', echoArgs({ company: null, body: 'n1' }));
      expect(nullOk.isError).toBeUndefined();

      const valueOnEmpty = await call(pair, 'add_application_note', echoArgs({ company: 'Ghost Co', body: 'n2' }));
      expect(valueOnEmpty.isError).toBe(true);
      expect(valueOnEmpty.content?.[0]?.text).toContain('[CONFLICT]');

      // Canonical company is non-empty again.
      get.mockImplementation(async (path: string) => {
        if (path.startsWith('/jobs/')) return jobFixture();
        if (path.startsWith('/application-drafts/')) return draftViewFixture();
        throw new Error(`unexpected GET ${path}`);
      });
      const nullOnNamed = await call(pair, 'add_application_note', echoArgs({ company: null, body: 'n3' }));
      expect(nullOnNamed.isError).toBe(true);
      expect(nullOnNamed.content?.[0]?.text).toContain('ACME');
    } finally {
      await pair.cleanup();
    }
  });

  it('rejects injected identity and unknown arguments', async () => {
    const deps = makeDeps({ readOnly: false });
    const { post } = mockBackend(deps);
    const pair = await connect(deps);
    try {
      const result = await call(pair, 'add_application_note', echoArgs({ body: 'n', userId: 'user-2' }));
      expect(result.isError).toBe(true);
      expect(post).not.toHaveBeenCalled();
    } finally {
      await pair.cleanup();
    }
  });
});

describe('draft prose protection', () => {
  it('returns metadata only by default, with no prose and no planted secrets', async () => {
    const deps = makeDeps({ readOnly: false });
    mockBackend(deps);
    const pair = await connect(deps);
    try {
      const result = await call(pair, 'get_application_draft', { draftId: 'draft-1' });
      expect(result.isError).toBeUndefined();
      const view = result.structuredContent ?? {};
      expect(view['content']).toBeUndefined();
      expect(view['generated']).toBeUndefined();
      expect(view['availableDocuments']).toBeUndefined();
      expect(view['job']).toBeTruthy();
      expect(view['package']).toBeTruthy();
      expect(view['validation']).toBeTruthy();
      expect(view['approval']).toBeTruthy();
      const text = result.content?.[0]?.text ?? '';
      expect(text).not.toContain('hunter2');
      expect(text).not.toContain('/srv/');
      expect(text).not.toContain('passwordHash');
    } finally {
      await pair.cleanup();
    }
  });

  it('returns prose only on explicit includeContent, capped and flagged', async () => {
    const deps = makeDeps({ readOnly: false });
    const longProse = {
      cv: 'X'.repeat(50_000),
      coverLetter: 'Cover letter. ',
      screeningAnswers: Array.from({ length: 60 }, (_, i) => ({
        question: `Q${i + 1}`,
        answer: `A${i + 1}`,
        basis: 'Profile fact',
      })),
      requirementMapping: [],
      generatorVersion: 'gen-v1',
    };
    (deps.api.get as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (path: string) => {
      if (path.startsWith('/application-drafts/')) {
        return draftViewFixture({ content: longProse, generated: longProse });
      }
      throw new Error(`unexpected GET ${path}`);
    });
    const pair = await connect(deps);
    try {
      const result = await call(pair, 'get_application_draft', {
        draftId: 'draft-1',
        includeContent: true,
      });
      expect(result.isError).toBeUndefined();
      const view = result.structuredContent ?? {};
      const content = view['content'] as { cv: string; screeningAnswers: unknown[] } | undefined;
      expect(content).toBeTruthy();
      expect(content!.cv).toHaveLength(40_000);
      expect(content!.screeningAnswers).toHaveLength(50);
      expect(view['contentTruncated']).toBe(true);
      expect(view['contentLimit']).toBe(40_000);
      expect(view['contentOriginalLength'] as number).toBeGreaterThan(100_000);
    } finally {
      await pair.cleanup();
    }
  });

  it('lists available documents only on explicit opt-in, without file paths', async () => {
    const deps = makeDeps({ readOnly: false });
    mockBackend(deps);
    const pair = await connect(deps);
    try {
      const result = await call(pair, 'get_application_draft', {
        draftId: 'draft-1',
        includeAvailableDocuments: true,
      });
      expect(result.isError).toBeUndefined();
      const docs = (result.structuredContent ?? {})['availableDocuments'] as unknown[];
      expect(docs).toHaveLength(1);
      expect((docs[0] as Record<string, unknown>)['originalName']).toBe('cv.pdf');
      expect(JSON.stringify(result)).not.toContain('/srv/');
    } finally {
      await pair.cleanup();
    }
  });
});

describe('mutation ambiguity handling', () => {
  it('passes OUTCOME_UNKNOWN through without retrying', async () => {
    const { JobPilotError } = await import('../../src/errors.js');
    const deps = makeDeps({ readOnly: false });
    mockBackend(deps);
    const post = deps.api.post as unknown as ReturnType<typeof vi.fn>;
    post.mockImplementation(async () => {
      throw new JobPilotError(
        'OUTCOME_UNKNOWN',
        'The request may or may not have been applied: no response arrived before the timeout.',
        { hint: 'Do not retry immediately. Call `get_application_timeline` for this job and inspect the result.' },
      );
    });
    const pair = await connect(deps);
    try {
      const result = await call(pair, 'add_application_note', echoArgs({ body: 'n' }));
      expect(result.isError).toBe(true);
      expect(result.content?.[0]?.text).toContain('[OUTCOME_UNKNOWN]');
      expect(result.content?.[0]?.text).toContain('may or may not have been applied');
      // Exactly one attempt: the tool layer never retries a mutation.
      expect(post).toHaveBeenCalledTimes(1);
    } finally {
      await pair.cleanup();
    }
  });

  it('maps a definite backend rejection without retrying', async () => {
    const { JobPilotError } = await import('../../src/errors.js');
    const deps = makeDeps({ readOnly: false });
    mockBackend(deps);
    const post = deps.api.post as unknown as ReturnType<typeof vi.fn>;
    post.mockImplementation(async () => {
      throw new JobPilotError('CONFLICT', 'A draft already exists for this vacancy.', { status: 409 });
    });
    const pair = await connect(deps);
    try {
      const result = await call(pair, 'create_application_draft', echoArgs());
      expect(result.isError).toBe(true);
      expect(result.content?.[0]?.text).toContain('[CONFLICT]');
      expect(post).toHaveBeenCalledTimes(1);
    } finally {
      await pair.cleanup();
    }
  });

  it('writes CANDIDATE/CONFIRMED events and never advances on notes', async () => {
    const deps = makeDeps({ readOnly: false });
    const { post } = mockBackend(deps);
    const pair = await connect(deps);
    try {
      await call(pair, 'add_application_note', echoArgs({ body: 'Called the HR desk.' }));
      const [path, body] = post.mock.calls[0] as [string, Record<string, unknown>];
      expect(path).toBe('/tracking/job-1/events');
      expect(body['kind']).toBe('NOTE');
      expect(body['advanceStage']).toBe(false);
      expect(body).not.toHaveProperty('source');
      expect(body).not.toHaveProperty('confidence');
      expect(body).not.toHaveProperty('candidateConfirmed');
    } finally {
      await pair.cleanup();
    }
  });
});
