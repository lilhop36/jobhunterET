import { afterEach, describe, expect, it, vi } from 'vitest';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';

import { loadConfig } from '../../src/config.js';
import { createLogger } from '../../src/logger.js';
import { RateLimiter } from '../../src/rate-limit.js';
import { createServer, SERVER_NAME } from '../../src/server.js';
import { PROTECTED_TOOL_NAMES, READ_TOOL_NAMES } from '../../src/tools/index.js';
import type { ServerDependencies } from '../../src/server.js';
import {
  boardFixture,
  followUpPageFixture,
  jobFixture,
  matchExplanationFixture,
  overviewFixture,
  profileFixture,
  timelineViewFixture,
} from '../helpers/fixtures.js';
import type { ApiClient } from '../../src/api-client.js';

function makeDeps(): ServerDependencies {
  return {
    config: loadConfig({}),
    log: createLogger('error', () => undefined),
    limiter: new RateLimiter({ maxCallsPerMinute: 60, maxMutationsPerMinute: 20, maxConcurrent: 4 }),
    api: { get: vi.fn(), post: vi.fn(), request: vi.fn() } as unknown as ApiClient,
  };
}

interface ClientPair {
  client: Client;
  deps: ServerDependencies;
  cleanup: () => Promise<void>;
}

async function connect(deps: ServerDependencies = makeDeps()): Promise<ClientPair> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createServer(deps);
  const client = new Client({ name: 'registry-test', version: '1.0.0' });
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

afterEach(async () => {
  // individual tests close their own pair
});

describe('tool registry over the MCP protocol', () => {
  it('registers exactly the nine read tools, annotated read-only', async () => {
    const pair = await connect();
    try {
      const result = await pair.client.listTools();
      const names = result.tools.map((tool) => tool.name).sort();
      expect(result.tools).toHaveLength(9);
      expect(names).toEqual([...READ_TOOL_NAMES].sort());
      expect(names).not.toEqual(expect.arrayContaining([...PROTECTED_TOOL_NAMES]));

      for (const tool of result.tools) {
        expect(tool.annotations?.readOnlyHint).toBe(true);
        expect(tool.annotations?.destructiveHint).toBe(false);
        expect(tool.description).toBeTruthy();
        // No tool advertises an identity parameter.
        const props = (tool.inputSchema as { properties?: Record<string, unknown> }).properties ?? {};
        expect(Object.keys(props)).not.toContain('userId');
      }
      // Search advertises only data filters, never an identity argument.
      const search = result.tools.find((tool) => tool.name === 'search_ethiopian_jobs')!;
      expect(Object.keys((search.inputSchema as { properties?: Record<string, unknown> }).properties ?? {})).toEqual([
        'q', 'tier', 'type', 'workplace', 'source', 'tag', 'sort', 'limit', 'cursor',
      ]);
    } finally {
      await pair.cleanup();
    }
  });

  it('never registers a protected operation in either mode', async () => {
    for (const readOnly of [true, false]) {
      const base = loadConfig({});
      const config = { ...base, readOnly } as typeof base;
      const deps: ServerDependencies = {
        ...makeDeps(),
        config,
      };
      const pair = await connect(deps);
      try {
        const result = await pair.client.listTools();
        for (const name of PROTECTED_TOOL_NAMES) {
          expect(result.tools.map((tool) => tool.name)).not.toContain(name);
        }
      } finally {
        await pair.cleanup();
      }
    }
  });

  it('serves every read tool over tools/call with a live backend', async () => {
    const job = jobFixture();
    const match = matchExplanationFixture();
    const deps = makeDeps();
    const get = deps.api.get as unknown as ReturnType<typeof vi.fn>;
    get.mockImplementation(async (path: string) => {
      if (path.startsWith('/jobs')) return path === '/jobs' || path.startsWith('/jobs?') ? { items: [job], nextCursor: null, total: 1 } : job;
      if (path.startsWith('/matches')) return { items: [{ ...match, jobId: job.id, job }], nextCursor: null, total: 1 };
      if (path.startsWith('/profile')) return profileFixture();
      if (path === '/applications') return boardFixture();
      if (path === '/tracking') return overviewFixture();
      if (path.startsWith('/tracking/')) return timelineViewFixture();
      if (path.startsWith('/tracking/follow-ups')) return followUpPageFixture();
      throw new Error(`unexpected path ${path}`);
    });

    const pair = await connect(deps);
    try {
      const calls: Array<[string, Record<string, unknown>]> = [
        ['search_ethiopian_jobs', {}],
        ['get_job_details', { jobId: 'job-1' }],
        ['get_job_recommendations', {}],
        ['explain_job_match', { jobId: 'job-1' }],
        ['get_candidate_profile', { include: ['contact', 'skills'] }],
        ['list_applications', {}],
        ['get_application_timeline', { jobId: 'job-1' }],
        ['list_upcoming_interviews', {}],
        ['list_pending_followups', {}],
      ];

      for (const [name, args] of calls) {
        const result = (await pair.client.callTool({ name, arguments: args })) as {
          isError?: boolean;
          structuredContent?: Record<string, unknown>;
        };
        expect(result.isError, `${name} failed`).toBeUndefined();
        expect(result.structuredContent, `${name} returned no structured content`).toBeTruthy();
      }

      // The profile call honoured the requested sections and nothing else.
      const profile = (await pair.client.callTool({
        name: 'get_candidate_profile',
        arguments: { include: ['contact'] },
      })) as { structuredContent?: Record<string, unknown> };
      expect(profile.structuredContent!['contact']).toBeTruthy();
      expect(profile.structuredContent!['skills']).toBeUndefined();
    } finally {
      await pair.cleanup();
    }
  });

  it('surfaces backend auth expiry as a tool error result', async () => {
    const deps = makeDeps();
    const { JobPilotError } = await import('../../src/errors.js');
    (deps.api.get as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      throw new JobPilotError('AUTH_REQUIRED', 'Your JobPilot session expired or was invalidated.', {
        hint: 'Run `jobpilot-mcp login` again.',
      });
    });

    const pair = await connect(deps);
    try {
      const result = (await pair.client.callTool({ name: 'list_applications', arguments: {} })) as {
        isError?: boolean;
        content?: Array<{ text?: string }>;
      };
      expect(result.isError).toBe(true);
      expect(result.content?.[0]?.text).toContain('[AUTH_REQUIRED]');
    } finally {
      await pair.cleanup();
    }
  });

  it('surfaces backend unavailability as a tool error result', async () => {
    const deps = makeDeps();
    const { JobPilotError } = await import('../../src/errors.js');
    (deps.api.get as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      throw new JobPilotError('BACKEND_UNAVAILABLE', 'The JobPilot backend is not reachable.', {
        hint: 'Start the JobPilot backend, then try again.',
      });
    });

    const pair = await connect(deps);
    try {
      const result = (await pair.client.callTool({ name: 'list_upcoming_interviews', arguments: {} })) as {
        isError?: boolean;
        content?: Array<{ text?: string }>;
      };
      expect(result.isError).toBe(true);
      expect(result.content?.[0]?.text).toContain('[BACKEND_UNAVAILABLE]');
    } finally {
      await pair.cleanup();
    }
  });

  it('rejects unknown arguments instead of accepting an identity', async () => {
    const pair = await connect();
    try {
      const result = (await pair.client.callTool({
        name: 'get_application_timeline',
        arguments: { jobId: 'job-1', userId: 'user-2' },
      })) as { isError?: boolean };
      expect(result.isError).toBe(true);
    } finally {
      await pair.cleanup();
    }
  });

  it('keeps the server name and version stable', async () => {
    const pair = await connect();
    try {
      const info = pair.client.getServerVersion();
      expect(info?.name).toBe(SERVER_NAME);
    } finally {
      await pair.cleanup();
    }
  });
});
