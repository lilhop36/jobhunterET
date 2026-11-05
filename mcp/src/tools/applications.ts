/**
 * Read-only application-tracking tools.
 *
 * These tools surface what the candidate has already recorded. They never
 * confirm an event, move a stage, mark a follow-up done or submit anything.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import type { ServerDependencies } from '../server.js';
import {
  LIMITS,
  limitCollection,
  mapEvent,
  mapEvidence,
  mapFollowUp,
  mapFollowUpWithJob,
  mapInterview,
  mapStageHistory,
  mapSubmission,
} from './map.js';
import { READ_ONLY_ANNOTATIONS, queryString, runRead } from './runner.js';
import {
  applicationListSchema,
  followUpPageSchema,
  timelineSchema,
  upcomingInterviewsSchema,
} from './schemas.js';

const JOB_ID = z.string().trim().min(1).max(200);

export const listApplicationsInput = z.strictObject({});

export const getApplicationTimelineInput = z.strictObject({
  jobId: JOB_ID,
  limit: z.number().int().min(1).max(LIMITS.timeline).default(50),
});

export const listUpcomingInterviewsInput = z.strictObject({});

export const listPendingFollowUpsInput = z.strictObject({
  limit: z.number().int().min(1).max(50).default(20),
  cursor: z.string().min(1).max(500).optional(),
});

const TIMELINE_NOTE =
  'Entries with source=CANDIDATE are candidate-reported, not employer-verified. ' +
  'Entries with confidence=UNCONFIRMED are imported proposals awaiting the candidate\'s ' +
  'review and never move the pipeline. A missing entry does not mean nothing happened.';

const INTERVIEW_NOTE =
  'Only CONFIRMED interviews scheduled in the future and not cancelled, completed or ' +
  'marked no-show are included. At most the 10 nearest interviews are returned, so the ' +
  'list may be truncated.';

const FOLLOW_UP_NOTE =
  'Returns OPEN follow-ups only, including overdue and future-due items, ordered by due ' +
  'date ascending. hasMore=true means another page exists.';

export function registerApplicationTools(server: McpServer, deps: ServerDependencies): void {
  server.registerTool(
    'list_applications',
    {
      title: 'List applications',
      description:
        'List the candidate\'s application records with stage, stage date and allowed next ' +
        'stages, newest stage activity first. At most 100 records are returned; truncated ' +
        'reports when the list was capped. Read-only; never changes a stage.',
      inputSchema: listApplicationsInput,
      outputSchema: applicationListSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) =>
      runRead(deps, 'list_applications', applicationListSchema, async () => {
        const board = await deps.api.get<any>('/applications');
        const all = Array.isArray(board.applications) ? board.applications : [];
        const capped = limitCollection(all, LIMITS.applications);

        return {
          applications: capped.items.map((entry: any) => ({
            jobId: String(entry.jobId),
            title: String(entry.title),
            company: String(entry.company),
            location: String(entry.location),
            stage: String(entry.stage),
            stageSince: entry.stageSince ?? null,
            followUp: entry.followUp ?? null,
            version: typeof entry.version === 'number' ? entry.version : null,
            allowedTransitions: Array.isArray(entry.allowedTransitions)
              ? entry.allowedTransitions.filter(
                  (stage: unknown): stage is string => typeof stage === 'string',
                )
              : [],
          })),
          savedCount: Number(board.savedCount ?? 0),
          discoveredCount: Array.isArray(board.discovered) ? board.discovered.length : 0,
          total: capped.total,
          truncated: capped.truncated,
          limit: LIMITS.applications,
        };
      }),
  );

  server.registerTool(
    'get_application_timeline',
    {
      title: 'Get application timeline',
      description:
        'Retrieve the tracking history for one vacancy: timeline entries, stage history, ' +
        'interviews, follow-ups, evidence metadata and any confirmed submission. Does not ' +
        'record or confirm anything.',
      inputSchema: getApplicationTimelineInput,
      outputSchema: timelineSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) =>
      runRead(deps, 'get_application_timeline', timelineSchema, async () => {
        const view = await deps.api.get<any>(`/tracking/${encodeURIComponent(args.jobId)}`);

        const timeline = limitCollection(view.timeline, args.limit);
        const stageHistory = limitCollection(view.stageHistory, LIMITS.stageHistory);
        const interviews = limitCollection(view.interviews, LIMITS.interviews);
        const followUps = limitCollection(view.followUps, LIMITS.followUps);
        const evidence = limitCollection(view.evidence, LIMITS.evidence);
        const unconfirmed = limitCollection(view.unconfirmed, LIMITS.unconfirmed);

        return {
          jobId: String(view.jobId ?? args.jobId),
          stage: String(view.stage ?? 'DISCOVERED'),
          stageSince: view.stageSince ?? null,
          allowedTransitions: Array.isArray(view.allowedTransitions)
            ? view.allowedTransitions.filter(
                (stage: unknown): stage is string => typeof stage === 'string',
              )
            : [],
          lifecycle: String(view.lifecycle ?? view.stage ?? 'DISCOVERED'),
          timeline: timeline.items.map(mapEvent),
          timelineTotal: timeline.total,
          timelineTruncated: timeline.truncated,
          stageHistory: stageHistory.items.map(mapStageHistory),
          interviews: interviews.items.map(mapInterview),
          followUps: followUps.items.map(mapFollowUp),
          evidence: evidence.items.map(mapEvidence),
          submission: mapSubmission(view.submission),
          unconfirmed: unconfirmed.items.map(mapEvent),
          collections: {
            timeline: sectionInfo(timeline),
            stageHistory: sectionInfo(stageHistory),
            interviews: sectionInfo(interviews),
            followUps: sectionInfo(followUps),
            evidence: sectionInfo(evidence),
            unconfirmed: sectionInfo(unconfirmed),
          },
          note: TIMELINE_NOTE,
        };
      }),
  );

  server.registerTool(
    'list_upcoming_interviews',
    {
      title: 'List upcoming interviews',
      description:
        'Return the nearest upcoming confirmed interviews, earliest first, capped at 10. ' +
        'mayBeTruncated reports when the cap was reached, so the list is never implied to ' +
        'be complete.',
      inputSchema: listUpcomingInterviewsInput,
      outputSchema: upcomingInterviewsSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () =>
      runRead(deps, 'list_upcoming_interviews', upcomingInterviewsSchema, async () => {
        const overview = await deps.api.get<any>('/tracking');
        const interviews = Array.isArray(overview.upcomingInterviews)
          ? overview.upcomingInterviews.slice(0, 10)
          : [];
        return {
          interviews: interviews.map(mapInterview),
          limit: 10 as const,
          mayBeTruncated: interviews.length === 10,
          note: INTERVIEW_NOTE,
        };
      }),
  );

  server.registerTool(
    'list_pending_followups',
    {
      title: 'List pending follow-ups',
      description:
        'List the candidate\'s open follow-ups across all applications, including overdue ' +
        'and future-due items, ordered by due date. Uses stable keyset pagination.',
      inputSchema: listPendingFollowUpsInput,
      outputSchema: followUpPageSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) =>
      runRead(deps, 'list_pending_followups', followUpPageSchema, async () => {
        const query = queryString({
          status: 'OPEN',
          limit: args.limit,
          cursor: args.cursor,
        });
        const page = await deps.api.get<any>(`/tracking/follow-ups${query}`);
        return {
          items: Array.isArray(page.items) ? page.items.map(mapFollowUpWithJob) : [],
          nextCursor: page.nextCursor ?? null,
          hasMore: Boolean(page.hasMore),
          note: FOLLOW_UP_NOTE,
        };
      }),
  );
}

function sectionInfo(collection: { total: number; returned: number; truncated: boolean }) {
  return {
    total: collection.total,
    returned: collection.returned,
    truncated: collection.truncated,
  };
}
