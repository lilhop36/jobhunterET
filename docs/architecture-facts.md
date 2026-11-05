# Architecture Facts (generated)

> Generated from source by `scripts/generate-architecture-facts.js`. Do not edit by hand.
> Regenerate with `npm run facts:generate`; verify with `npm run facts:check`.

## Stack
| Component | Version |
|---|---|
| Next.js | 15.5 |
| React | 19.2 |
| NestJS | 10.4 |
| Prisma | 5.20 |
| TypeScript | 5.5 |

## Database

- Authoritative production database: **sqlite**.
- Prisma provider in `schema.prisma`: `sqlite`.
- Docker `DATABASE_URL`: `file:/app/data/prod.db`.
- PostgreSQL: optional / not the current production target.

## Inventory
| Fact | Value |
|---|---|
| Prisma models | 40 |
| NestJS feature modules | 22 |
| Frontend page routes | 19 |
| Web job sources | 12 |
| Telegram channels | 3 |
| Collection endpoints | 15 |
| Adapter classes | 13 |
| Test spec files | 46 |
| Test declarations | 549 |
| CI jobs | 6 |

## Prisma models

- `User`
- `CandidateProfile`
- `CandidateEducation`
- `CandidateExperience`
- `CandidateProject`
- `CandidateCertification`
- `CandidateLanguage`
- `CvFile`
- `TelegramLink`
- `Skill`
- `CandidateSkill`
- `TargetRole`
- `LocationPreference`
- `JobSource`
- `JobSourceListing`
- `SourceRun`
- `SourceRunCategory`
- `Job`
- `JobSkill`
- `JobMatch`
- `ApplicationPackage`
- `ApplicationDraft`
- `ApplicationDraftRevision`
- `ApplicationApproval`
- `ApplicationArtifact`
- `ApplicationAuditLog`
- `ApplicationSubmission`
- `SubmissionEvent`
- `Application`
- `ApplicationTransition`
- `ApplicationEvent`
- `Interview`
- `ApplicationFollowUp`
- `ApplicationEvidence`
- `Notification`
- `SearchProfile`
- `Digest`
- `MatchCycle`
- `SystemLog`
- `BotState`

## Sources and adapters

| Source | Adapter | Frequency (min) |
|---|---|---:|
| ReliefWeb (Ethiopia) (`reliefweb`) | `reliefweb` | 30 |
| Remotive (`remotive`) | `remotive` | 60 |
| Arbeitnow (`arbeitnow`) | `arbeitnow` | 60 |
| EthioJobs (`ethiojobs`) | `ethiojobs` | 30 |
| Ethio NGO Jobs (`ethiongojobs`) | `ethiongojobs` | 30 |
| GeezJobs (`geez`) | `geezjobs` | 60 |
| ET Careers (`etcareers`) | `etcareers` | 30 |
| Jobicy (`jobicy`) | `jobicy` | 120 |
| RemoteOK (`remoteok`) | `remoteok` | 120 |
| Landing.jobs (`landingjobs`) | `landingjobs` | 120 |
| Hagere Jobs (`hagerejobs`) | `hagerejobs` | 60 |
| ElelanaJobs (`elelana`) | `elelana` | 60 |

Telegram channels: `tg-elelanajobs` (ElelanaJobs (Telegram)), `tg-shegarjob` (ShegerJobs (Telegram)), `tg-ethiojobvacancy1` (EthioJobVacancy (Telegram)).

Adapter classes (13): `arbeitnow.adapter.ts`, `elelanajobs.adapter.ts`, `etcareers.adapter.ts`, `ethiojobs.adapter.ts`, `ethiongojobs.adapter.ts`, `geezjobs.adapter.ts`, `hagerejobs.adapter.ts`, `jobicy.adapter.ts`, `landingjobs.adapter.ts`, `reliefweb.adapter.ts`, `remoteok.adapter.ts`, `remotive.adapter.ts`, `telegram-channel.adapter.ts`.

## Backend feature modules

- `account`
- `admin`
- `application-docs`
- `application-drafts`
- `applications`
- `auth`
- `dashboard`
- `digest`
- `events`
- `jobs`
- `lifecycle`
- `matches`
- `matching`
- `notifications`
- `profile`
- `salary`
- `saved-jobs`
- `searches`
- `sources`
- `submissions`
- `telegram`
- `tracking`

## Frontend routes

- `/admin/dashboard`
- `/admin/users`
- `/application-drafts/[id]`
- `/applications`
- `/dashboard`
- `/error`
- `/forbidden`
- `/inbox`
- `/jobs`
- `/jobs/[id]`
- `/login`
- `/matches`
- `/onboarding`
- `/profile`
- `/register`
- `/saved`
- `/searches`
- `/settings`
- `/sources`

## Matching weights

| Factor | Weight |
|---|---:|
| Role | 25 |
| Skills | 30 |
| Experience | 15 |
| Location | 15 |
| Employment | 5 |
| Freshness | 5 |
| Salary | 5 |

Match cycle default: `10m` (override with `MATCH_CYCLE_INTERVAL`).

## Test inventory

| File | Declarations |
|---|---:|
| `account.service.spec.ts` | 7 |
| `adapters.spec.ts` | 55 |
| `admin.service.spec.ts` | 8 |
| `application-docs.service.spec.ts` | 8 |
| `application-drafts.service.spec.ts` | 19 |
| `applications.service.spec.ts` | 6 |
| `auth.controller.spec.ts` | 4 |
| `auth.service.spec.ts` | 9 |
| `backup.service.spec.ts` | 5 |
| `category-mapper.spec.ts` | 9 |
| `cv-parser.spec.ts` | 9 |
| `digest.service.spec.ts` | 8 |
| `draft-content.spec.ts` | 7 |
| `draft-validation.spec.ts` | 10 |
| `elelanajobs.adapter.spec.ts` | 7 |
| `ethiopia-eligibility.spec.ts` | 13 |
| `events.controller.spec.ts` | 6 |
| `exclusive.spec.ts` | 4 |
| `fetch-timeout.spec.ts` | 3 |
| `generator.spec.ts` | 10 |
| `integration.spec.ts` | 10 |
| `job-fidelity.spec.ts` | 31 |
| `jobs.service.spec.ts` | 4 |
| `keyset.spec.ts` | 10 |
| `lifecycle.service.spec.ts` | 13 |
| `lifecycle.tasks.spec.ts` | 9 |
| `matching-engine.spec.ts` | 45 |
| `matching.service.spec.ts` | 5 |
| `notifications.service.spec.ts` | 7 |
| `parse-port.spec.ts` | 3 |
| `prisma.service.spec.ts` | 6 |
| `profile-import.spec.ts` | 4 |
| `profile.service.spec.ts` | 11 |
| `rate-limiter.spec.ts` | 5 |
| `security.spec.ts` | 14 |
| `sources.controller.spec.ts` | 4 |
| `sources.service.spec.ts` | 41 |
| `submission-channel.spec.ts` | 7 |
| `submission-validation.spec.ts` | 10 |
| `submissions.service.spec.ts` | 22 |
| `telegram-channel.spec.ts` | 11 |
| `telegram.service.spec.ts` | 16 |
| `tracking.follow-ups.spec.ts` | 12 |
| `tracking.service.spec.ts` | 19 |
| `tracking.types.spec.ts` | 12 |
| `url-safety.spec.ts` | 11 |
| **Total** | **549** |
