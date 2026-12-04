import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/client/stdio';
import { afterEach, describe, expect, it } from 'vitest';

const entry = resolve(process.cwd(), 'dist/index.js');

// The stdio child inherits APPDATA (the SDK passes a fixed allowlist through),
// so a developer who has run `jobpilot-mcp login` would otherwise hand a real
// token to this test and get BACKEND_UNAVAILABLE instead of AUTH_REQUIRED.
// Point the child at a non-existent credential file to keep the test hermetic.
const emptyCredentialsFile = join(tmpdir(), 'jobpilot-mcp-stdio-test-no-credentials.json');

let client: Client | null = null;

afterEach(async () => {
  await client?.close();
  client = null;
});

describe('stdio entry point', () => {
  it('starts as an ESM process and answers tools/list', { timeout: 30_000 }, async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [entry],
      cwd: process.cwd(),
      env: {
        ...getDefaultEnvironment(),
        JOBPILOT_MCP_LOG_LEVEL: 'error',
        JOBPILOT_CREDENTIALS_FILE: emptyCredentialsFile,
      },
      stderr: 'pipe',
    });

    let stderr = '';
    transport.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    client = new Client({ name: 'jobpilot-mcp-test', version: '1.0.0' });
    await client.connect(transport);

    const result = await client.listTools();
    expect(Array.isArray(result.tools)).toBe(true);

    // Phase 11.4: exactly the nine read tools, no protected operation among them.
    expect(result.tools).toHaveLength(9);
    const names = result.tools.map((tool) => tool.name).sort();
    expect(names).toEqual([
      'explain_job_match',
      'get_application_timeline',
      'get_candidate_profile',
      'get_job_details',
      'get_job_recommendations',
      'list_applications',
      'list_pending_followups',
      'list_upcoming_interviews',
      'search_ethiopian_jobs',
    ]);
    expect(names).not.toContain('approve_application_draft');
    expect(names).not.toContain('attest_application_contents');
    expect(names).not.toContain('submit_application');
    expect(names).not.toContain('confirm_application_sent');
    expect(names).not.toContain('confirm_withdrawal_sent');
    for (const tool of result.tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
    }

    // Without a credential, every call stops before the network with AUTH_REQUIRED.
    const call = await client.callTool({ name: 'list_applications', arguments: {} });
    expect(call.isError).toBe(true);
    const text = (call.content as Array<{ type: string; text?: string }>)[0]?.text ?? '';
    expect(text).toContain('[AUTH_REQUIRED]');

    await client.close();
    client = null;

    expect(stderr).not.toContain('JOBPILOT_TOKEN');
  });

  it('exits promptly when stdin closes', { timeout: 30_000 }, async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [entry],
      cwd: process.cwd(),
      env: { ...getDefaultEnvironment(), JOBPILOT_MCP_LOG_LEVEL: 'error' },
      stderr: 'ignore',
    });

    client = new Client({ name: 'jobpilot-mcp-test', version: '1.0.0' });
    await client.connect(transport);
    const pid = transport.pid;
    expect(pid).toBeTypeOf('number');

    await client.close();
    client = null;
    expect(transport.pid).toBeNull();
  });

  it('registers the controlled tools only in writable mode', { timeout: 30_000 }, async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [entry],
      cwd: process.cwd(),
      env: {
        ...getDefaultEnvironment(),
        JOBPILOT_MCP_LOG_LEVEL: 'error',
        JOBPILOT_MCP_READ_ONLY: '0',
      },
      stderr: 'pipe',
    });

    client = new Client({ name: 'jobpilot-mcp-test', version: '1.0.0' });
    await client.connect(transport);

    const result = await client.listTools();
    expect(result.tools).toHaveLength(16);
    const names = result.tools.map((tool) => tool.name);
    for (const name of [
      'generate_application_package',
      'create_application_draft',
      'get_application_draft',
      'add_application_note',
      'schedule_followup',
      'record_employer_response',
      'record_interview',
    ]) {
      expect(names).toContain(name);
    }
    // The protected operations stay human-only in every mode.
    for (const name of [
      'approve_application_draft',
      'attest_application_contents',
      'submit_application',
      'confirm_application_sent',
      'confirm_withdrawal_sent',
    ]) {
      expect(names).not.toContain(name);
    }

    await client.close();
    client = null;
  });
});
