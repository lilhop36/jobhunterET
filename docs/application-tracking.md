# Application Tracking (Phase 10)

Phase 9 ends with an application the candidate has actually sent and confirmed.
Phase 10 answers the next question honestly: **what happened after that?**

JobPilot is not the employer's system. It does not receive the employer's email,
sit in the employer's ATS, or know that a recruiter opened the application. So it
cannot know that a reply, interview invitation, offer or rejection happened unless
the candidate tells it. Phase 10 is therefore **candidate-controlled application
tracking**, built around one rule:

> JobPilot tracks what happens to your applications; it does not pretend to know
> what happens outside the system.

Nothing in this module manufactures an employer event. Every employer response,
interview, assessment, offer, rejection and withdrawal on the timeline exists
because the candidate recorded it (or because a future authorized integration
proposed it and the candidate confirmed it).

## Three ways JobPilot can learn about a response

| Method | How it works | Status |
|--------|--------------|--------|
| Manual entry | The candidate records replies, interviews, offers, rejections and withdrawals | **Phase 10** |
| Email integration | With permission, JobPilot reads relevant mail and *proposes* timeline events for review | Future phase |
| Employer integration | An employer sends status updates through an authorized API | Optional future |

Only manual entry is implemented. The model already carries the fields a future
importer needs (`source`, `confidence`), but the Phase 10 API has no route that
creates an unconfirmed row.

## Data model

| Model | Role |
|-------|------|
| `ApplicationEvent` | Append-only timeline: stage changes, submissions, employer responses, interviews, assessments, offers, rejections, withdrawals, follow-ups, evidence and private notes |
| `Interview` | One interview round (type, schedule, location/link, interviewer, status, outcome) |
| `ApplicationFollowUp` | A reminder the candidate scheduled (follow-up, thank-you, deadline, nudge) |
| `ApplicationEvidence` | A file, link or note backing a timeline entry |

Every `ApplicationEvent` records where it came from:

| Field | Values | Meaning |
|-------|--------|---------|
| `source` | `CANDIDATE` | The candidate entered it |
| | `SYSTEM` | JobPilot observed its own action (e.g. an automated submission) |
| | `INTEGRATION` | A future authorized import proposed it |
| `confidence` | `CONFIRMED` | A human affirmed the fact; it may move the pipeline |
| | `UNCONFIRMED` | An import's suggestion; it may **not** move the pipeline or count as an outcome |

`mayAdvanceStage(kind, confidence)` is the single invariant: only a `CONFIRMED`
event whose kind maps to a stage can move the application. An `UNCONFIRMED`
import is inert until the candidate confirms it.

## Derived lifecycle

The user-facing lifecycle is derived, not stored twice:

```
Discovered → Saved → Draft → Approved → Submitted → Under review → Assessment → Interview → Offer
                                                                                        ↘ Rejected
                                                                                        ↘ Withdrawn
```

`deriveLifecycleStage(application, draft, submission)` reads the durable
`Application` row plus the latest draft approval and confirmed submission. It
never mutates anything; the `Application` row remains the durable pipeline state.

## Recording an event

The candidate can record:

- **Employer response** — an acknowledgement, question or any other message. It
  does not change the stage.
- **Assessment** — moves the application to `ASSESSMENT` by default.
- **Offer** — moves the application to `OFFER`.
- **Rejection** — moves the application to `REJECTED`.
- **Private note** — never changes the stage.
- **Interview** — creates an `Interview` and moves the application to `INTERVIEW`.

Each form also asks *when* it happened, so a response received yesterday is not
stamped with today's date. Stage changes go through `ApplicationsService`, so the
transition history and live SSE events stay consistent.

## Withdrawal: prepare → send yourself → confirm

JobPilot cannot withdraw an application by changing its internal status. The flow
is deliberately three steps:

1. `POST /api/tracking/:jobId/withdrawal/prepare` explains the official channel
   and returns a suggested message. **It writes nothing.**
2. The candidate sends the withdrawal themselves (email, application page, etc.).
3. `POST /api/tracking/:jobId/withdrawal/confirm` requires the explicit
   attestation `{ "sent": true }`. Only then is the stage moved to `WITHDRAWN`
   and a `WITHDRAWAL` event recorded with the date, optional reference and note.

The same distinction applies to offers and rejections: JobPilot records what the
employer communicated; it does not manufacture those events.

## Imported proposals (future seam)

`TrackingService.recordImportedEvent()` exists so a later, authorized integration
can write an `UNCONFIRMED` proposal without weakening the rule. It is **not
exposed by the Phase 10 API**. A proposal:

- never advances the stage,
- never appears in response/interview/offer rates,
- is listed under `GET /api/tracking/unconfirmed`, and
- only takes effect after `POST /api/tracking/events/:id/confirm`.

## Analytics

`GET /api/tracking` returns counts and rates across the caller's applications:
applied, responded, interviewed, offers, rejected, withdrawn, response rate,
interview rate, offer rate, upcoming interviews and due follow-ups.

Only `CONFIRMED` facts count. An unconfirmed import cannot inflate a rate, because
it is not evidence that anything happened.

## API

All routes require authentication and are scoped to the caller.

| Route | Purpose |
|-------|---------|
| `GET /api/tracking` | Dashboard analytics, upcoming interviews, due follow-ups |
| `GET /api/tracking/unconfirmed` | Imported proposals awaiting review (empty in Phase 10) |
| `GET /api/tracking/:jobId` | Full timeline, interviews, follow-ups, evidence for one vacancy |
| `GET /api/tracking/follow-ups` | Paginated follow-ups across all applications (MCP Phase 11.4) |
| `POST /api/tracking/:jobId/events` | Record an employer response, assessment, offer, rejection or note |
| `POST /api/tracking/events/:id/confirm` | Confirm an imported proposal |
| `POST /api/tracking/:jobId/interviews` | Add an interview |
| `PATCH /api/tracking/interviews/:id` | Update an interview (schedule, status, outcome) |
| `DELETE /api/tracking/interviews/:id` | Remove an interview |
| `POST /api/tracking/:jobId/follow-ups` | Schedule a follow-up |
| `POST /api/tracking/follow-ups/:id/complete` | Mark a follow-up done |
| `POST /api/tracking/follow-ups/:id/cancel` | Cancel a follow-up |
| `POST /api/tracking/:jobId/evidence` | Attach a file, link or note |
| `DELETE /api/tracking/evidence/:id` | Remove evidence |
| `POST /api/tracking/:jobId/withdrawal/prepare` | Show the official channel and a draft message; writes nothing |
| `POST /api/tracking/:jobId/withdrawal/confirm` | Record a withdrawal the candidate sent (`sent: true`) |

### Follow-up listing (Phase 11.4)

`GET /api/tracking/follow-ups` lists follow-ups across every application for the
caller. It is read-only, scoped by the JWT `userId`, and exists so the MCP tool
`list_pending_followups` can page reminders without loading every tracking view.

| Query | Rules |
|-------|-------|
| `status` | `OPEN` (default) / `DONE` / `CANCELLED`; anything else is `400` |
| `limit` | integer 1-100, default 50; clamped by the pagination helper |
| `cursor` | opaque keyset cursor; an invalid value is `400` |

Response `200`: `{ items, nextCursor, hasMore }`, where each item is the
follow-up view plus `job: { id, title, company }`.

- Ordering is stable: `dueAt ASC, id ASC` — overdue, due-today and future items
  are all included.
- The cursor encodes the last row's `(dueAt, id)`; `limit + 1` rows are fetched
  to detect the next page, so pages never overlap or skip rows.
- The controller declares this route **before** `@Get(':jobId')` so the static
  path is matched before the per-vacancy parameter route.
- It does not change `GET /api/tracking`, and it never accepts a `userId`
  parameter; ownership always comes from the token.

## UI

The vacancy page shows an **Application tracking** panel with actions for every
record type above, a timeline whose entries are badged **Candidate-entered**,
**System-generated** or **Imported**, and a review block for any unconfirmed
import. The applications page shows the analytics summary and links each
application to its record. The board is read-only: stage changes are made by
recording what actually happened, not by dragging a card.

## What this does not do

- It does not read email, connect to Gmail, or scrape the employer's systems.
  That is a separate future capability.
- It does not infer an interview, offer or rejection from anything.
- It does not withdraw an application on the candidate's behalf.
- It does not let one account see or change another account's records.
- It does not invent employment history, projects, qualifications, certifications
  or skills. Tracking records events; it never generates them.
