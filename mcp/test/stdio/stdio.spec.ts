import { resolve } from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/client/stdio';
import { afterEach, describe, expect, it } from 'vitest';

const entry = resolve(process.cwd(), 'dist/index.js');

let client: Client | null = null;

afterEach(async () => {
  await client?.close();
  client = null;
});

describe('stdio entry point', () => {
  it('starts as an ESM process and answers tools/list', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [entry],
      cwd: process.cwd(),
      env: { ...getDefaultEnvironment(), JOBPILOT_MCP_LOG_LEVEL: 'error' },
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

    // Phase 11.3 registers no tools yet; 11.4 adds the nine read tools.
    expect(result.tools).toEqual([]);

    await client.close();
    client = null;

    expect(stderr).not.toContain('JOBPILOT_TOKEN');
  });

  it('exits promptly when stdin closes', async () => {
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
});
