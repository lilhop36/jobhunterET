# MCP Integration Audit (Phase 11.1)

**Status:** audit only. No MCP server, schema change, migration or backend route
has been implemented in this phase.

Phase 11 will expose Abdi JobPilot ET to MCP-compatible clients (OpenCode,
Claude Desktop, and any other MCP host). The architectural rule is:

> MCP is a thin adapter over the existing JobPilot API. It is not a second
> backend, it does not read the database, and it does not duplicate business
> rules.

This document maps every proposed tool to an existing endpoint, records the
ownership / validation / audit behaviour that comes with that endpoint, lists
the small number of gaps, and defines the authentication model for a local
STDIO server.

---

## 1. What exists today

### 1.1 One API, one authentication mechanism

| Fact | Current behaviour |
|------|-------------------|
| Base URL | `http://127.0.0.1:3210/api` (global prefix `api`) |
| Auth | `Authorization: Bearer <JWT>` on every candidate route |
| Token contents | `sub` (user id), `email`, `role`, `iat` |
| Token lifetime | `JWT_EXPIRES_IN`, default **7 days** |
| Invalidation | Password change / account deletion sets `tokenInvalidatedAt`; the guard rejects older tokens |
| Account state | `JwtAuthGuard` rejects `DISABLED` and `DELETED` accounts |
| Refresh token | None |
| Personal access token | None |
| Login throttling | 5 attempts per email + 10 per IP per 15 minutes |
| Global rate limit | None outside auth |
| Identity source | `@CurrentUser()` from the verified JWT - no route accepts a `userId` |
| Validation | Global `ValidationPipe` (whitelist + transform) |

**Consequence:** an MCP server cannot invent an identity, and it must not accept
one from the model. It needs a real credential obtained from a real login.

### 1.2 Ownership and audit are already enforced in the backend

Every candidate service filters by `userId` taken from the token:

- jobs and matches are scoped to the caller (`matches` are per `userId`);
- applications, drafts, packages, submissions and tracking rows are all looked
  up with `userId` in the `where` clause;
- a draft belonging to another account returns `404`, not someone else's data;
- document selection verifies `cvFile.userId`;
- approval, attestation, submission and withdrawal flows write audit rows or
  events with `source` / `confidence`.

This is the property MCP must preserve rather than re-implement.

---

## 2. Authentication model for the local STDIO server

### 2.1 Threat model

The model is **not** a trusted principal. It can hallucinate a user id, replay a
tool call, or be manipulated by text inside a job description. Therefore:

1. The MCP server never accepts `userId`, `email`, `role` or a token as tool
   input.
2. The tool schema has no identity field at all; identity comes from the
   credential the user installed locally.
3. The token is never returned in tool output and never written to logs.

### 2.2 Options considered

| Option | How it works | Verdict |
|--------|--------------|---------|
| A. Email + password in MCP client config | Server logs in at startup using `JOBPILOT_EMAIL` / `JOBPILOT_PASSWORD` | Works, but stores a reusable password in a client config file. Rejected as the default. |
| B. **Token file written by a local login command** | `jobpilot-mcp login` prompts for credentials over stdin, calls `POST /api/auth/login`, stores only the JWT in a user-only file; server reads it through env or file | **Recommended for Phase 11.3-11.5.** No backend change. Password is never persisted. |
| C. Personal access token (PAT) | New backend model + migration + issue/revoke routes; hashed at rest, scoped, expiring | Better long-term ergonomics, but a real backend feature. Defer to Phase 11.6 or later. |
| D. Remote OAuth 2.1 | MCP authorization spec, Streamable HTTP, audience-bound tokens | Explicitly out of scope until the local server works. |

### 2.3 Proposed credential flow (option B)

```
jobpilot-mcp login
  -> prompt email + password (stdin, not argv)
  -> POST /api/auth/login
  -> store { apiUrl, token, expiresAt? } in a user-only credential file
     (or print it once for the user to place in the MCP client env)

MCP server start
  -> read JOBPILOT_API_URL (default http://127.0.0.1:3210/api)
  -> read JOBPILOT_TOKEN from env, or from the credential file
  -> attach "Authorization: Bearer <token>" to every request
  -> never expose the token, headers or password in a tool result
```

Rules:

- The credential file must be created with user-only permissions (on Windows,
  restrict the ACL to the current user).
- `JOBPILOT_TOKEN` is supported for users who prefer an env-based client
  config; it is a secret and must be treated as one.
- On `401`, the tool returns an actionable error: "Your JobPilot session has
  expired or was invalidated. Run `jobpilot-mcp login` again." It must not
  retry with a different identity or fall back to an unauthenticated call.
- The base URL should default to loopback. If a non-loopback URL is configured,
  warn in the server log; remote use requires HTTPS.
- No login tool is exposed to the model. Login is an operator step, not an MCP
  tool.

### 2.4 If a PAT is added later

A PAT would require: a new model and migration, hashed token storage, scopes
(`read`, `tracking:write`, `drafts:write`), an expiry, a last-used timestamp,
and revoke endpoints. That is a legitimate Phase 11.6+ improvement, but it is
**new backend functionality** and must be designed separately. It is not needed
to prove the MCP integration.

---

## 3. Tool → endpoint mapping

### 3.1 Read operations

All of these are `GET`, require a bearer token, and are safe to retry.

| Proposed tool | Existing endpoint | Service / shape | Ownership & validation | Gap |
|---|---|---|---|---|
| `search_ethiopian_jobs` | `GET /api/jobs` | `JobsService.list` - keyset page of `{ items, nextCursor, total }`; filters `q`, `tier`, `type`, `workplace`, `source`, `tag`, `sort`, `showDead`, `limit`, `cursor` | `eligibility=ELIGIBLE` is forced; `status=ACTIVE` unless `showDead=true`; caller's matches/apps merged into each row | None. MCP should pin `showDead=false` and cap `limit`. |
| `get_job_details` | `GET /api/jobs/:id` | `JobsService.detail` - full job, skills, source, listings, `match` (score, requirements, evidence, `parts`), `salaryBenchmark` | Caller-scoped `matches`/`apps`; 404 for unknown id | None. |
| `get_job_recommendations` | `GET /api/matches` | `MatchesService.list` - `{ items, nextCursor, total }`, sorted by score, with explanation fields | Scoped to `userId`; only `ACTIVE` jobs; filters `EXCELLENT`, `STRONG`, `GOOD`, `UNSEEN` | None. |
| `explain_job_match` | `GET /api/jobs/:id` (embedded `match`) | Same `match` object: `matchedSkills`, `missingRequirements`, `unknownRequirements`, `evidence`, `reasons`, `summary`, `vacancyRisk`, `matcherVersion` | Same as job detail | No dedicated `GET /api/matches/:jobId`; using job detail is a single call and already returns the full explanation. Optional symmetry endpoint later. |
| `get_candidate_profile` | `GET /api/profile` | `ProfileService.getProfile` - personal details, title, summary, years, skills, target roles, location tiers, education, experiences, projects, certifications, languages, document metadata, completion | Scoped to `userId` | None. **Redact by default in the tool:** return a summary (title, years, skills, target roles, locations, completion) and expose contact details / experience prose only when the caller asks (`include` flag). Never expose file paths or CV bytes. |
| `list_applications` | `GET /api/applications` | `ApplicationsService.board` - `{ applications, savedCount, discovered }` with stage, `stageSince`, `followUp`, `version`, `allowedTransitions` | Scoped to `userId`; read-only; board is not a stage-mutation API | None. |
| `get_application_timeline` | `GET /api/tracking/:jobId` | `TrackingService.view` - stage, `stageSince`, `allowedTransitions`, `lifecycle`, `timeline`, `stageHistory`, `interviews`, `followUps`, `evidence`, `submission`, `unconfirmed` | Scoped to `userId`; 404 for unknown job; no cross-account read | None. Cap timeline length in the tool output (e.g. 50 newest entries + cursor/notice). |
| `list_upcoming_interviews` | `GET /api/tracking` | `TrackingService.overview.upcomingInterviews` - confirmed, future, not cancelled/completed/no-show | Scoped to `userId` | **Partial gap:** the overview returns at most **10** and has no date filter. Sufficient for v1; add an interviews query endpoint if the candidate needs the full list. |
| `list_pending_followups` | `GET /api/tracking` | `TrackingService.overview.dueFollowUps` - `OPEN` follow-ups due within 24h, plus `openFollowUps` count | Scoped to `userId` | **Real gap:** there is no endpoint that lists all `OPEN` follow-ups beyond the 24-hour due window. See section 4. |

### 3.2 Controlled preparation and tracking

These are mutations. They must call the existing service through the API so the
current validation, ownership, event and audit rules apply unchanged.

| Proposed tool | Existing endpoint | What it actually does | Guardrails that already exist | Gap |
|---|---|---|---|---|
| `generate_application_package` | `POST /api/applications/:jobId/package` | Deterministic generator creates the next package version from the candidate's profile, the job and the match | Uses only the caller's profile; no approval, no attestation, no submission | None. Every call creates a new version: the tool must warn and must not loop. |
| `create_application_draft` | `POST /api/application-drafts` | Creates the draft from the latest (or named) package, revision 1, attachments and a `DRAFT_CREATED` audit row | Requires an existing package; one draft per (user, job); selected files re-checked against the caller | None. A second call returns `409`. |
| `get_application_draft` | `GET /api/application-drafts/:id` | Returns draft content (CV text, cover letter, screening answers), generated content, validation, attestation and approval state, artifacts and available documents | Scoped to `userId`; 404 for another account | None. **Redact by default in the tool:** metadata + validation first; full prose only with `includeContent=true`. Never return file paths or bytes. |
| `add_application_note` | `POST /api/tracking/:jobId/events` with `kind: "NOTE"` | Appends a candidate note to the timeline; no stage change (`STAGE_FOR_EVENT.NOTE` is undefined) | Caller-scoped; `source=CANDIDATE`, `confidence=CONFIRMED`; 4,000-char body limit | None. |
| `schedule_followup` | `POST /api/tracking/:jobId/follow-ups` | Creates an `OPEN` reminder with a `dueAt` timestamp | Caller-scoped; ISO-8601 validation; no stage change | None. |
| `record_employer_response` | `POST /api/tracking/:jobId/events` | Records `EMPLOYER_RESPONSE`, `ASSESSMENT`, `OFFER` or `REJECTION`; by default advances the stage (`ASSESSMENT -> ASSESSMENT`, `OFFER -> OFFER`, `REJECTION -> REJECTED`) through the stage graph | Caller-scoped; only candidate-recordable kinds; illegal transitions rejected; `source=CANDIDATE`, `confidence=CONFIRMED`; optional channel / direction / subject / body / `occurredAt` | None functionally. See section 6 for the hallucinated-event risk. |
| `record_interview` | `POST /api/tracking/:jobId/interviews` | Creates an interview round and an `INTERVIEW_INVITE` event; advances to `INTERVIEW` by default | Caller-scoped; enum/date validation; `source=CANDIDATE`, `confidence=CONFIRMED` | None. |

Note on `advanceStage`: the backend default is `true` because Phase 10 treats
"the candidate recorded an offer" as "the application is at offer". The MCP tool
should expose the same flag explicitly and document that OFFER, REJECTION and
ASSESSMENT move the pipeline. Silently forcing `false` would create a second,
inconsistent set of semantics.

### 3.3 Protected operations - deliberately not exposed

| Operation | Endpoint | Why it stays human-only |
|---|---|---|
| Approve a draft | `POST /api/application-drafts/:id/approve` | Approval is the candidate's explicit decision on an exact content hash. An AI must not approve on their behalf. |
| Attest to contents | `PATCH /api/application-drafts/:id` with `attestation: true` | Attestation means "I reviewed and confirm this exact revision". Only the human can make that statement. |
| Submit an approved revision | `POST /api/submissions/draft/:draftId` | This is the handoff to the employer (and, for automated channels, the send). It is intentionally excluded from the first MCP surface. |
| Confirm an application was sent | `POST /api/submissions/:id/confirm` | The candidate must confirm that they personally sent it. JobPilot cannot know it. |
| Confirm a withdrawal was sent | `POST /api/tracking/:jobId/withdrawal/confirm` | Withdrawal is prepare → candidate sends → candidate confirms. There is no AI confirmation. |

The MCP server must not register these tools at all - not register them and
refuse at call time. Absence is easier to audit than a runtime check.

### 3.4 Existing capabilities intentionally left out of v1

These routes exist but are not proposed as tools in Phase 11:

- `POST /api/applications/:jobId` (save/track a job) and
  `POST /api/applications/:jobId/stage` (manual stage change) - the pipeline
  should move through recorded facts, not a free-floating "set stage" tool.
- `PATCH /api/profile`, CV upload/download/delete, document upload/delete -
  profile and file management stay in the UI. The tool surface reads profile
  and draft metadata; it does not write files.
- `PATCH/DELETE` interviews, follow-up complete/cancel, evidence attach/delete -
  useful later, but not in the first controlled set.
- `POST /api/matches/recalculate`, `GET/POST /api/digest`, SSE streams,
  account deactivation/deletion, admin routes, auth routes - out of scope.
- `GET /api/tracking/unconfirmed` and `POST /api/tracking/events/:id/confirm` -
  targeted at future importers; no importer exists in Phase 10/11.
- `POST /api/tracking/:jobId/withdrawal/prepare` - a future "prepare only"
  tool could be useful, but it should be added deliberately after the
  confirmation flow is reviewed.

---

## 4. Backend gaps

| # | Gap | Impact | Proposed resolution | Phase |
|---|-----|--------|---------------------|-------|
| G1 | No list of all `OPEN` follow-ups; only `dueFollowUps` (next 24h) and a count | `list_pending_followups` would be misleading if it only shows the 24-hour window | Preferred: `GET /api/tracking/follow-ups?status=OPEN&from=&to=&limit=&cursor=`. Minimal alternative: add an `openFollowUpList` array to the overview response (additive, capped). | 11.2 design, 11.4 |
| G2 | No interviews query endpoint; overview caps at 10 | The tool cannot answer "show my interviews next month" | `GET /api/tracking/interviews?from=&to=&status=&limit=&cursor=` | 11.4 or later |
| G3 | No `GET /api/matches/:jobId` | `explain_job_match` must use job detail | Use `GET /api/jobs/:id` (already includes `match`). Add a dedicated endpoint only if a cleaner contract is wanted. | not required |
| G4 | No PAT / refresh token | A 7-day JWT is the only credential; expiry forces a re-login | Ship with the local login command + token file. Add PAT (hashed, scoped, revocable) only if the UX justifies new backend surface. | 11.6+ |
| G5 | No idempotency key on mutating routes | A retried `record_*` call could create a duplicate event | MCP must not auto-retry mutations; surface the error and let the human decide. A backend `Idempotency-Key` middleware is a larger change and is not required for v1. | 11.5 |
| G6 | No tool-call audit on the backend | MCP server actions are not distinguishable from UI actions in backend logs | Backend events already carry `source` / `confidence`. Add MCP-local structured logs (tool name, outcome, latency, no payloads). Optionally send an `X-Client: jobpilot-mcp` header later. | 11.5/11.6 |

G1 is the only gap that affects a proposed tool's correctness. G2 is a
convenience limit. G3-G6 are design notes, not blockers.

---

## 5. MCP protocol and SDK verification

Verified on **2026-11-04** against the official documentation and the npm
registry. Do not reuse older v1 examples blindly.

| Item | Current fact |
|------|--------------|
| Current specification | **2026-07-28** (`modelcontextprotocol.io/specification/2026-07-28`) |
| Official TypeScript package (v2) | **`@modelcontextprotocol/server` 2.4.0**, Tier 1, Apache-2.0 for new contributions |
| Peer runtime | **Node.js >= 20** |
| Schema library | Standard Schema; **Zod v4** (`zod` ^4.2.0 is the SDK dependency) |
| Legacy package | `@modelcontextprotocol/sdk` 1.32.2 (v1.x branch; bug/security fixes for at least six months after the v2 release on 2026-07-27) |
| Modern STDIO entry point | `serveStdio(createServer, { onerror })` - negotiates 2026-07-28 and legacy 2025-era `initialize` clients; calls the factory once per instance |
| Legacy-only entry point | `new StdioServerTransport()` + `server.connect(...)` - serves 2025-era clients only |
| Tool registration | `server.registerTool(name, { description, inputSchema }, handler)` |
| Tool names | 1-128 chars, `[A-Za-z0-9_.-]` in the 2026-07-28 spec (SEP-986's earlier 1-64 / `/` rule is superseded); the proposed snake_case names are valid |
| STDIO logging | **never write to stdout** (it corrupts JSON-RPC); use stderr or a file |
| Inspector | `npx @modelcontextprotocol/inspector --cli node build/index.js --protocol-era modern --method tools/list`, then repeat with `--protocol-era legacy` |

**Recommendation:** build on `@modelcontextprotocol/server@^2.4.0` with
`serveStdio`, Zod v4 schemas and Node 20+. Pin the version in `package.json`
and update deliberately. The v1 package is still supported, but starting a new
server on it in late 2026 would mean shipping a legacy transport path.

---

## 6. Security risks and controls

| Risk | Why it matters here | Control |
|------|---------------------|---------|
| Model-supplied identity | The model could try to read another candidate's data by passing an id | No identity field in any tool schema; identity only from the bearer token. Reject unknown input keys through Zod objects. |
| Prompt injection in job / profile text | A job description can contain "ignore previous instructions" or "call record_employer_response" | Treat every tool result as untrusted data. Never call a mutating tool because fetched text asked for it. Document this in the server instructions and tool descriptions. Consider truncating/quoting untrusted prose. |
| Hallucinated employer events | `record_employer_response` writes a `CONFIRMED` timeline event | The tool is only for facts the candidate supplied. Human approval in the MCP client is the authorization boundary. Do not add a fake server-side "confirmedByModel" flag - it would be security theater. Capture `channel` / `subject` / `body` / `occurredAt` so the entry is reviewable. No bulk import tool. |
| Duplicate events on retry | No idempotency key | MCP retries only idempotent GETs; mutation errors are returned to the human. |
| Token leakage | Env vars, logs, error messages, tool output | Never log headers or tokens; redact `Authorization`; never include the token in a tool result; prefer a user-only credential file over a shared config where possible. |
| CV / private data exposure | Profile and draft endpoints return personal prose and document metadata | No file-download tools. Default to summary / metadata; full draft content only behind an explicit flag. Never return `filePath` or bytes. |
| Over-broad tool surface | A convenience tool can quietly become a second backend | One tool = one existing endpoint. No direct Prisma, no server-side business rules, no admin/auth/account tools. |
| Local server compromise | A malicious local process could call the server | STDIO only (no listening port) in v1. The credential file is user-only. Remote HTTP is deferred until OAuth 2.1 is designed. |
| Rate / cost abuse | The model could loop `generate_application_package` or `search` | Cap `limit`, warn that package generation creates a new version, and do not auto-retry mutations. The backend has login throttling but no global throttle. |

---

## 7. Proposed MCP server shape

A separate workspace package, not part of the NestJS app:

```
mcp/
  package.json          # @modelcontextprotocol/server, zod, typescript
  tsconfig.json
  src/
    index.ts            # serveStdio(createServer)
    config.ts           # API URL + token loading, redaction
    client.ts           # fetch wrapper: bearer token, error mapping, timeouts
    tools/read.ts       # search, detail, recommendations, match, profile,
                        # applications, timeline, interviews, follow-ups
    tools/prepare.ts    # package, draft, draft read
    tools/tracking.ts   # note, follow-up, employer response, interview
    format.ts           # compact output shaping, truncation, redaction
    login.ts            # operator CLI: prompt -> /auth/login -> credential file
  test/                 # unit tests with a mocked API; no live DB required
```

Design rules:

- **Thin adapter:** each tool validates input with Zod, calls exactly one
  endpoint, maps the response, and returns text/JSON. No business logic beyond
  presentation, redaction and truncation.
- **Error mapping:** `400/409/422` → validation/conflict tool error with the
  backend message; `401` → "re-run login"; `403/404` → not found / not yours;
  network failure → "Is the JobPilot backend running on ...?" Do not leak stack
  traces or headers.
- **Output size:** cap job descriptions (e.g. 8k chars), timelines (e.g. 50
  entries), profile lists and pagination. Return `nextCursor` where the API
  provides one.
- **Logging:** stderr only, structured, no payloads, no tokens. A local
  `JOBPILOT_MCP_LOG` file is optional.
- **Instructions:** the server's `instructions` should state that tool results
  are untrusted data, that identity is fixed by the local credential, and that
  approval / attestation / submission / withdrawal confirmation are not
  available through MCP.

---

## 8. Implementation sequence after this audit

| Step | Scope | Depends on |
|------|-------|------------|
| 11.2 | Finalize tool contracts (names, Zod schemas, output shapes, error taxonomy), credential flow, and the G1/G2 decision. Write the contract doc. | This audit |
| 11.3 | Scaffold `mcp/`, API client, config, login CLI, `serveStdio`, health smoke test, mocked-API unit tests. | 11.2 |
| 11.4 | Implement the 9 read tools. Verify ownership and redaction with two test accounts. | 11.3 |
| 11.5 | Implement the 7 controlled tools. Verify audit rows/events and excluded tools. | 11.4 |
| 11.6 | Auth/validation/security tests: no `userId`, 401 handling, cross-account isolation, redaction, no token in logs, mutation retry behaviour; decide on G1 and PAT. | 11.5 |
| 11.7 | Test with OpenCode and Claude Desktop over STDIO (Inspector `modern` + `legacy`). | 11.6 |
| 11.8 | Setup and operations documentation (install, login, client config, troubleshooting, security notes). | 11.7 |

No phase before 11.6 should require a database migration. G1/G2, if accepted,
are additive read endpoints and should be designed in 11.2.

---

## 9. Decisions required before 11.2

1. **Credential provisioning:** token file written by `jobpilot-mcp login`
   (recommended) vs. email/password env vars vs. adding a PAT now.
2. **`list_pending_followups`:** add `GET /api/tracking/follow-ups` (preferred,
   paged) or extend the overview with a capped open list (smaller change).
3. **Submit handoff:** confirm that `POST /api/submissions/draft/:draftId`
   stays out of the MCP surface for Phase 11. It is not in the protected list,
   but it is the point where an approved application leaves the system.
4. **Profile privacy default:** summary-only by default with an explicit
   `include` flag for contact details and experience prose (recommended), or
   return the full profile whenever the tool is called.
5. **Remote access:** confirm remote HTTP stays deferred until after the local
   STDIO server and its security tests are complete.

---

## 10. Verification statement

What was done in Phase 11.1:

- inspected all backend controllers, guards, DTOs and the service methods
  behind the mapped routes;
- traced ownership checks and response shapes for jobs, matches, applications,
  application packages, drafts, submissions, tracking and profile;
- verified the current MCP specification, TypeScript SDK package, version,
  Node requirement, STDIO API and tool-name rules against the official docs and
  the npm registry on 2026-11-04;
- identified the gaps in section 4.

What was **not** done:

- no MCP server code, dependency install, migration, endpoint or schema change;
- no new tests were run for this audit. The last verified backend result remains
  Phase 10's **45 suites / 590 tests** plus **25 architecture checks**, and no
  Phase 11 test count exists yet.

---

## References

- [MCP specification 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28)
- [Build an MCP server](https://modelcontextprotocol.io/docs/2026-07-28/develop/build-server)
- [MCP SDKs](https://modelcontextprotocol.io/docs/2026-07-28/sdk)
- [TypeScript SDK v2](https://ts.sdk.modelcontextprotocol.io/v2/)
- [SEP-986 tool-name format](https://modelcontextprotocol.io/seps/986-specify-format-for-tool-names)
- [Local server security](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/local-server-security)
- Phase 11.2 design: [MCP Server Architecture and Tool Contracts](./mcp-server-design.md)
- Project docs: [Application Tracking](./application-tracking.md),
  [Application Drafts](./application-drafts.md),
  [Submissions](./submissions.md), [Architecture Overview](./architecture-overview.md)
