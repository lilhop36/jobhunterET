import { JobPilotError } from './errors.js';

export const MINIMUM_NODE_MAJOR = 24;

/**
 * Fails fast with an actionable message when the runtime is older than the
 * current v2 SDK guidance. The check runs before the transport starts so the
 * failure is a plain stderr line, not a broken MCP handshake.
 */
export function assertNodeVersion(version: string = process.versions.node): void {
  const major = Number.parseInt(version.split('.')[0] ?? '', 10);
  if (!Number.isFinite(major) || major < MINIMUM_NODE_MAJOR) {
    throw new JobPilotError(
      'CONFIG_INVALID',
      `JobPilot MCP requires Node.js ${MINIMUM_NODE_MAJOR} or later (found ${version}).`,
      {
        hint: 'Install a currently patched Node 24 or 26 release and start the server again.',
      },
    );
  }
}
