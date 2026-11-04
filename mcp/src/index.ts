#!/usr/bin/env node
/**
 * MCP server entry point.
 *
 * stdout is the JSON-RPC channel: nothing else may write to it. Every
 * diagnostic goes to stderr through the logger.
 */

import { serveStdio } from '@modelcontextprotocol/server/stdio';

import { createApiClient } from './api-client.js';
import { loadConfig } from './config.js';
import { resolveToken } from './credentials.js';
import { createLogger } from './logger.js';
import { assertNodeVersion } from './node-version.js';
import { RateLimiter } from './rate-limit.js';
import { createServer } from './server.js';

function main(): void {
  assertNodeVersion();

  const config = loadConfig();
  const log = createLogger(config.logLevel);
  const limiter = new RateLimiter({
    maxCallsPerMinute: config.maxCallsPerMinute,
    maxMutationsPerMinute: config.maxMutationsPerMinute,
    maxConcurrent: config.maxConcurrentRequests,
  });

  const api = createApiClient({
    config,
    log,
    getToken: async () => {
      const resolved = await resolveToken(config);
      return resolved?.token ?? null;
    },
    limiter,
  });

  serveStdio(() => createServer({ config, api, log, limiter }), {
    onerror: (error) => log.error('transport_error', { message: error.message }),
  });

  log.info('server_started', {
    apiUrl: config.apiUrl,
    readOnly: config.readOnly,
  });
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : 'Unknown startup error';
  process.stderr.write(`${JSON.stringify({ level: 'error', event: 'startup_failed', message })}\n`);
  process.exitCode = 1;
}
