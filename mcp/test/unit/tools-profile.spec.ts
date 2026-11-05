import { describe, expect, it, vi } from 'vitest';

import type { McpServer } from '@modelcontextprotocol/server';
import type { ApiClient } from '../../src/api-client.js';
import { loadConfig } from '../../src/config.js';
import { createLogger } from '../../src/logger.js';
import { RateLimiter } from '../../src/rate-limit.js';
import type { ServerDependencies } from '../../src/server.js';
import { getCandidateProfileInput, registerProfileTools } from '../../src/tools/profile.js';
import { profileFixture } from '../helpers/fixtures.js';

function makeDeps(profile: unknown): ServerDependencies {
  return {
    config: loadConfig({}),
    log: createLogger('error', () => undefined),
    limiter: new RateLimiter({ maxCallsPerMinute: 60, maxMutationsPerMinute: 20, maxConcurrent: 4 }),
    api: { get: vi.fn(async () => profile), post: vi.fn(), request: vi.fn() } as unknown as ApiClient,
  };
}

interface CapturedTool {
  cb: (args: unknown) => Promise<{ isError?: true; content: Array<{ text: string }>; structuredContent?: Record<string, unknown> }>;
}

function captureServer() {
  const tools = new Map<string, CapturedTool>();
  const server = {
    registerTool: (name: string, _config: unknown, cb: CapturedTool['cb']) => {
      tools.set(name, { cb });
      return {};
    },
  } as unknown as McpServer;
  return { server, tools };
}

async function callWith(profile: unknown, args: Record<string, unknown>) {
  const { server, tools } = captureServer();
  registerProfileTools(server, makeDeps(profile));
  const result = await tools.get('get_candidate_profile')!.cb(args);
  expect(result.isError).toBeUndefined();
  return result.structuredContent!;
}

describe('get_candidate_profile input validation', () => {
  it('rejects identity arguments and unknown sections', () => {
    expect(getCandidateProfileInput.safeParse({ userId: 'u1' }).success).toBe(false);
    expect(getCandidateProfileInput.safeParse({ include: ['documents'] }).success).toBe(false);
    expect(getCandidateProfileInput.safeParse({ include: ['contact', 'contact'] }).success).toBe(true);
  });
});

describe('get_candidate_profile', () => {
  it('is summary-first: no contact, no sections, when called with no arguments', async () => {
    const payload = await callWith(profileFixture(), {});
    expect(payload['contact']).toBeUndefined();
    expect(payload['skills']).toBeUndefined();
    expect(payload['education']).toBeUndefined();
    expect(payload['sections']).toEqual({});

    const summary = payload['summary'] as Record<string, unknown>;
    expect(summary).toMatchObject({
      fullName: 'Abdi Test',
      title: 'Backend Engineer',
      years: 5,
      completion: 85,
      summaryTruncated: false,
    });
    expect(summary).not.toHaveProperty('email');
    expect(summary).not.toHaveProperty('phone');
  });

  it('includes contact details only when explicitly requested', async () => {
    const payload = await callWith(profileFixture(), { include: ['contact'] });
    expect(payload['contact']).toEqual({
      email: 'abdi@example.com',
      phone: '+251900000000',
      city: 'Addis Ababa',
      country: 'Ethiopia',
      linkedinUrl: 'https://linkedin.com/in/abdi',
      githubUrl: 'https://github.com/abdi',
      portfolioUrl: null,
    });
    const summary = payload['summary'] as Record<string, unknown>;
    expect(summary).not.toHaveProperty('email');
    expect((payload['sections'] as Record<string, unknown>)['contact']).toEqual({
      total: 1,
      returned: 1,
      truncated: false,
    });
  });

  it('de-duplicates sections and returns each requested section once', async () => {
    const payload = await callWith(profileFixture(), {
      include: ['skills', 'skills', 'languages', 'skills'],
    });
    expect((payload['skills'] as string[]).slice(0, 3)).toEqual(['skill-1', 'skill-2', 'skill-3']);
    expect((payload['languages'] as unknown[]).length).toBe(1);
    expect(Object.keys(payload['sections'] as Record<string, unknown>).sort()).toEqual([
      'languages',
      'skills',
    ]);
  });

  it('caps collections and reports the totals', async () => {
    const payload = await callWith(profileFixture(), {
      include: ['education', 'skills'],
    });

    expect((payload['education'] as unknown[]).length).toBe(20);
    const sections = payload['sections'] as Record<string, { total: number; returned: number; truncated: boolean }>;
    expect(sections['education']).toEqual({ total: 25, returned: 20, truncated: true });
    expect(sections['skills']).toEqual({ total: 25, returned: 25, truncated: false });
  });

  it('truncates experience and project descriptions with metadata', async () => {
    const payload = await callWith(profileFixture(), { include: ['experience', 'projects'] });

    const experience = (payload['experiences'] as Record<string, unknown>[])[0]!;
    expect(experience['descriptionTruncated']).toBe(true);
    expect(String(experience['description']).length).toBe(2_000);
    expect(experience['descriptionOriginalLength']).toBeGreaterThan(2_000);
    expect(experience['descriptionLimit']).toBe(2_000);

    const project = (payload['projects'] as Record<string, unknown>[])[0]!;
    expect(project['descriptionTruncated']).toBe(true);
  });

  it('maps preference flags from storage form to booleans and caps lists', async () => {
    const payload = await callWith(profileFixture(), { include: ['preferences'] });
    const prefs = payload['preferences'] as Record<string, unknown>;
    expect(prefs['remote']).toBe(true);
    expect(prefs['excludeOnsite']).toBe(false);
    expect(prefs['excludeEntryLevel']).toBe(true);
    expect(prefs['employmentTypes']).toEqual(['FULL_TIME']);
    expect((prefs['targetRoles'] as unknown[]).length).toBe(20);
    expect(prefs['targetRolesTotal']).toBe(25);
    expect(prefs['targetRolesTruncated']).toBe(true);
    expect(prefs['locationTiersTruncated']).toBe(false);
  });

  it('never returns document metadata, file paths or CV bytes', async () => {
    const payload = await callWith(profileFixture(), {
      include: ['contact', 'skills', 'education', 'experience', 'projects', 'certifications', 'languages', 'preferences'],
    });
    expect(JSON.stringify(payload)).not.toContain('cv.pdf');
    expect(JSON.stringify(payload)).not.toContain('/srv/uploads');
    expect(JSON.stringify(payload)).not.toContain('documents');
    expect(JSON.stringify(payload)).not.toHaveProperty('passwordHash');
  });

  it('maps a backend shape violation to BAD_RESPONSE', async () => {
    const broken = profileFixture() as Record<string, unknown>;
    broken['years'] = 'five';
    const { server, tools } = captureServer();
    registerProfileTools(server, makeDeps(broken));
    const result = await tools.get('get_candidate_profile')!.cb({});
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('[BAD_RESPONSE]');
  });
});
