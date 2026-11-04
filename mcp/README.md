# JobPilot MCP

Local MCP adapter for a candidate's own JobPilot ET account.

The server is a thin, authenticated adapter: every tool call becomes a request
to the existing JobPilot API. Business rules, authorization, validation and
persistence stay in the NestJS backend.

- **Transport:** local STDIO only (no remote HTTP in this phase)
- **Runtime:** Node.js 24 or later (prefer a patched Node 24 or 26 release)
- **Mode:** read-only by default; `JOBPILOT_MCP_READ_ONLY=0` enables controlled
  tools

## Status

Phase 11.3 scaffold: configuration, credential storage, API client, error and
formatting helpers, rate limiting and the `login` / `logout` / `status` CLI.
Tools are added in Phases 11.4 and 11.5.

## Commands

```sh
npm install
npm run build
npm test
node dist/cli.js login
node dist/cli.js status
node dist/cli.js logout
node dist/index.js
```

The generated `jobpilot-mcp` binary points at `dist/cli.js` once the package is
linked or installed globally.

Full installation, client configuration and troubleshooting documentation is
written in Phase 11.7.
