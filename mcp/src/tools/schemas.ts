/**
 * Allowlist schemas for the read-only tools.
 *
 * These schemas are the primary privacy control. Each tool constructs its
 * response from explicitly selected fields and then parses it through the
 * schema, which drops anything the schema does not name. A future backend field
 * is therefore invisible unless someone deliberately adds it here, and nested
 * arrays cannot smuggle new fields through `z.unknown()`.
 *
 * `stripSensitive` still runs first as a second line of defence.
 */

import * as z from 'zod/v4';

/** ISO-8601 strings are opaque to the model; we never send raw Date objects. */
export const iso = z.string();
export const nullableIso = z.string().nullable();

// ---------------------------------------------------------------- job summaries

export const jobSourceSchema = z.object({
  id: z.string(),
  name: z.string(),
  tier: z.string(),
});

export const jobApplicationStateSchema = z.object({
  stage: z.string(),
  stageSince: nullableIso,
});

export const jobMatchBriefSchema = z.object({
  score: z.number(),
  summary: z.string().nullable(),
});

export const jobSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  company: z.string(),
  location: z.string(),
  locationClass: z.string(),
  workPlace: z.string(),
  employmentType: z.string(),
  experienceLevel: z.string(),
  status: z.string(),
  salary: z.number().nullable(),
  currency: z.string().nullable(),
  postedDate: iso,
  deadline: nullableIso,
  source: jobSourceSchema,
  tags: z.array(z.string()),
  skills: z.array(z.string()),
  url: z.string(),
  saved: z.boolean(),
  application: jobApplicationStateSchema.nullable(),
  match: jobMatchBriefSchema.nullable(),
});

// ---------------------------------------------------------------- match detail

export const requirementVerdictSchema = z.object({
  name: z.string(),
  kind: z.string(),
  importance: z.string(),
  status: z.string(),
  evidence: z.string(),
});

export const scorePartsSchema = z.object({
  role: z.number().nullable(),
  skill: z.number().nullable(),
  experience: z.number().nullable(),
  location: z.number().nullable(),
  employment: z.number().nullable(),
  freshness: z.number().nullable(),
  salary: z.number().nullable(),
});

export const matchExplanationSchema = z.object({
  score: z.number(),
  matchedSkills: z.array(z.string()),
  relatedSkills: z.array(z.string()),
  missingSkills: z.array(z.string()),
  reasons: z.array(z.string()),
  summary: z.string().nullable(),
  requiredRequirements: z.array(requirementVerdictSchema),
  preferredRequirements: z.array(requirementVerdictSchema),
  missingRequirements: z.array(z.string()),
  unknownRequirements: z.array(z.string()),
  evidence: z.array(z.string()),
  vacancyRisk: z.string(),
  matcherVersion: z.string().nullable(),
  parts: scorePartsSchema,
});

export const salaryRangeSchema = z.object({
  min: z.number(),
  median: z.number(),
  max: z.number(),
  currency: z.string(),
});

export const salaryBenchmarkSchema = z.object({
  hasSalary: z.boolean(),
  salary: z.number().optional(),
  currency: z.string().optional(),
  benchmark: z
    .object({
      role: z.string(),
      level: z.string(),
      etb: salaryRangeSchema,
      usd: salaryRangeSchema,
      notes: z.string().optional(),
    })
    .nullable(),
  percentile: z.number().nullable().optional(),
  comparison: z.string().nullable().optional(),
  percentAboveMedian: z.number().nullable().optional(),
});

export const jobListingSchema = z.object({
  sourceId: z.string(),
  sourceName: z.string().nullable(),
  url: z.string(),
  firstSeenAt: iso,
  lastSeenAt: iso,
});

export const jobDetailSchema = jobSummarySchema.extend({
  description: z.string().nullable(),
  descriptionTruncated: z.boolean(),
  descriptionOriginalLength: z.number(),
  descriptionLimit: z.number(),
  listings: z.array(jobListingSchema),
  parseConfidence: z.number(),
  applyMethod: z.string(),
  applyUrl: z.string(),
  applyEmail: z.string().nullable(),
  urlStatus: z.string().nullable(),
  firstSeenAt: iso,
  lastSeenAt: iso,
  match: matchExplanationSchema.nullable(),
  salaryBenchmark: salaryBenchmarkSchema.nullable(),
});

// ---------------------------------------------------------------- recommendations

export const recommendationJobSchema = z.object({
  id: z.string(),
  title: z.string(),
  company: z.string(),
  location: z.string(),
  locationClass: z.string(),
  employmentType: z.string(),
  experienceLevel: z.string(),
  url: z.string(),
  postedDate: iso,
  status: z.string(),
  source: z.string(),
  skills: z.array(z.string()),
});

export const recommendationSchema = z.object({
  jobId: z.string(),
  score: z.number(),
  matchedSkills: z.array(z.string()),
  relatedSkills: z.array(z.string()),
  missingSkills: z.array(z.string()),
  reasons: z.array(z.string()),
  summary: z.string().nullable(),
  requiredRequirements: z.array(requirementVerdictSchema),
  preferredRequirements: z.array(requirementVerdictSchema),
  missingRequirements: z.array(z.string()),
  unknownRequirements: z.array(z.string()),
  evidence: z.array(z.string()),
  vacancyRisk: z.string(),
  matcherVersion: z.string().nullable(),
  job: recommendationJobSchema,
});

// ---------------------------------------------------------------- tracking

/**
 * Timeline detail is candidate-authored, so only the fields the tracking module
 * itself writes are permitted. Long bodies pair the text with explicit
 * truncation metadata.
 */
export const eventDetailSchema = z.object({
  direction: z.string().optional(),
  channel: z.string().optional(),
  subject: z.string().optional(),
  from: z.string().optional(),
  body: z.string().optional(),
  bodyTruncated: z.boolean().optional(),
  bodyOriginalLength: z.number().optional(),
  bodyLimit: z.number().optional(),
  reference: z.string().nullable().optional(),
  mode: z.string().optional(),
});

export const eventViewSchema = z.object({
  id: z.string(),
  kind: z.string(),
  title: z.string(),
  detail: eventDetailSchema,
  stage: z.string().nullable(),
  source: z.string(),
  confidence: z.string(),
  occurredAt: iso,
  recordedAt: iso,
  confirmedAt: nullableIso,
  evidenceId: z.string().nullable(),
  system: z.boolean(),
});

export const interviewViewSchema = z.object({
  id: z.string(),
  jobId: z.string(),
  round: z.number(),
  kind: z.string(),
  scheduledAt: nullableIso,
  durationMins: z.number().nullable(),
  timezone: z.string().nullable(),
  location: z.string().nullable(),
  meetingUrl: z.string().nullable(),
  interviewer: z.string().nullable(),
  status: z.string(),
  outcome: z.string().nullable(),
  notes: z.string().nullable(),
  notesTruncated: z.boolean(),
  notesOriginalLength: z.number(),
  notesLimit: z.number(),
  source: z.string(),
  confidence: z.string(),
  confirmedAt: nullableIso,
  createdAt: iso,
  updatedAt: iso,
});

export const followUpViewSchema = z.object({
  id: z.string(),
  jobId: z.string(),
  kind: z.string(),
  title: z.string().nullable(),
  note: z.string().nullable(),
  noteTruncated: z.boolean(),
  noteOriginalLength: z.number(),
  noteLimit: z.number(),
  dueAt: iso,
  status: z.string(),
  completedAt: nullableIso,
  source: z.string(),
  createdAt: iso,
});

export const followUpWithJobSchema = followUpViewSchema.extend({
  job: z.object({ id: z.string(), title: z.string(), company: z.string() }),
});

export const evidenceViewSchema = z.object({
  id: z.string(),
  jobId: z.string(),
  kind: z.string(),
  label: z.string().nullable(),
  fileId: z.string().nullable(),
  externalUrl: z.string().nullable(),
  note: z.string().nullable(),
  noteTruncated: z.boolean(),
  noteOriginalLength: z.number(),
  noteLimit: z.number(),
  source: z.string(),
  confidence: z.string(),
  createdAt: iso,
});

export const submissionEntrySchema = z.object({
  id: z.string(),
  kind: z.literal('SUBMITTED'),
  title: z.string(),
  detail: z.object({
    reference: z.string().nullable(),
    mode: z.string(),
    channel: z.string(),
  }),
  source: z.string(),
  confidence: z.literal('CONFIRMED'),
  stage: z.null(),
  evidenceId: z.null(),
  occurredAt: iso,
  system: z.boolean(),
});

export const stageHistorySchema = z.object({
  id: z.string(),
  fromStage: z.string().nullable(),
  toStage: z.string(),
  transitionedAt: iso,
  source: z.string(),
  confidence: z.string(),
});

// ---------------------------------------------------------------- profile

export const profileSummarySchema = z.object({
  fullName: z.string().nullable(),
  title: z.string().nullable(),
  summary: z.string().nullable(),
  summaryTruncated: z.boolean(),
  summaryOriginalLength: z.number(),
  summaryLimit: z.number(),
  years: z.number(),
  completion: z.number(),
});

export const profileContactSchema = z.object({
  email: z.string().nullable(),
  phone: z.string().nullable(),
  city: z.string().nullable(),
  country: z.string().nullable(),
  linkedinUrl: z.string().nullable(),
  githubUrl: z.string().nullable(),
  portfolioUrl: z.string().nullable(),
});

export const profileEducationSchema = z.object({
  id: z.string(),
  institution: z.string(),
  degree: z.string().nullable(),
  field: z.string().nullable(),
  startYear: z.number().nullable(),
  endYear: z.number().nullable(),
  grade: z.string().nullable(),
});

export const profileExperienceSchema = z.object({
  id: z.string(),
  title: z.string(),
  company: z.string(),
  location: z.string().nullable(),
  startYear: z.number().nullable(),
  endYear: z.number().nullable(),
  current: z.boolean(),
  description: z.string().nullable(),
  descriptionTruncated: z.boolean(),
  descriptionOriginalLength: z.number(),
  descriptionLimit: z.number(),
});

export const profileProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  descriptionTruncated: z.boolean(),
  descriptionOriginalLength: z.number(),
  descriptionLimit: z.number(),
  url: z.string().nullable(),
  year: z.number().nullable(),
});

export const profileCertificationSchema = z.object({
  id: z.string(),
  name: z.string(),
  issuer: z.string().nullable(),
  year: z.number().nullable(),
  credentialUrl: z.string().nullable(),
});

export const profileLanguageSchema = z.object({
  id: z.string(),
  language: z.string(),
  proficiency: z.string().nullable(),
});

export const profilePreferencesSchema = z.object({
  remote: z.boolean(),
  minSalary: z.number(),
  employmentTypes: z.array(z.string()),
  excludeOnsite: z.boolean(),
  excludeEntryLevel: z.boolean(),
  targetRoles: z.array(z.object({ role: z.string(), priority: z.string().nullable() })),
  targetRolesTotal: z.number(),
  targetRolesTruncated: z.boolean(),
  locationTiers: z.array(z.object({ region: z.string(), tier: z.string() })),
  locationTiersTotal: z.number(),
  locationTiersTruncated: z.boolean(),
});

/** Per-section size accounting, present only for sections that were requested. */
export const sectionInfoSchema = z.object({
  total: z.number(),
  returned: z.number(),
  truncated: z.boolean(),
});

export const candidateProfileSchema = z.object({
  summary: profileSummarySchema,
  contact: profileContactSchema.optional(),
  skills: z.array(z.string()).optional(),
  education: z.array(profileEducationSchema).optional(),
  experiences: z.array(profileExperienceSchema).optional(),
  projects: z.array(profileProjectSchema).optional(),
  certifications: z.array(profileCertificationSchema).optional(),
  languages: z.array(profileLanguageSchema).optional(),
  preferences: profilePreferencesSchema.optional(),
  sections: z.record(z.string(), sectionInfoSchema).optional(),
});

// ---------------------------------------------------------------- applications

export const applicationRowSchema = z.object({
  jobId: z.string(),
  title: z.string(),
  company: z.string(),
  location: z.string(),
  stage: z.string(),
  stageSince: nullableIso,
  followUp: nullableIso,
  version: z.number().nullable(),
  allowedTransitions: z.array(z.string()),
});

export const applicationListSchema = z.object({
  applications: z.array(applicationRowSchema),
  savedCount: z.number(),
  discoveredCount: z.number(),
  total: z.number(),
  truncated: z.boolean(),
  limit: z.number(),
});

export const collectionCountSchema = z.object({
  total: z.number(),
  returned: z.number(),
  truncated: z.boolean(),
});

export const timelineSchema = z.object({
  jobId: z.string(),
  stage: z.string(),
  stageSince: nullableIso,
  allowedTransitions: z.array(z.string()),
  lifecycle: z.string(),
  timeline: z.array(eventViewSchema),
  timelineTotal: z.number(),
  timelineTruncated: z.boolean(),
  stageHistory: z.array(stageHistorySchema),
  interviews: z.array(interviewViewSchema),
  followUps: z.array(followUpViewSchema),
  evidence: z.array(evidenceViewSchema),
  submission: submissionEntrySchema.nullable(),
  unconfirmed: z.array(eventViewSchema),
  collections: z.record(z.string(), collectionCountSchema),
  note: z.string(),
});

export const upcomingInterviewsSchema = z.object({
  interviews: z.array(interviewViewSchema),
  limit: z.literal(10),
  mayBeTruncated: z.boolean(),
  note: z.string(),
});

// ---------------------------------------------------------------- pages

export const jobPageSchema = z.object({
  items: z.array(jobSummarySchema),
  nextCursor: z.string().nullable(),
  total: z.number(),
  note: z.string(),
});

export const recommendationPageSchema = z.object({
  items: z.array(recommendationSchema),
  nextCursor: z.string().nullable(),
  total: z.number(),
  note: z.string(),
});

export const followUpPageSchema = z.object({
  items: z.array(followUpWithJobSchema),
  nextCursor: z.string().nullable(),
  hasMore: z.boolean(),
  note: z.string(),
});

export const explainMatchSchema = z.object({
  job: jobSummarySchema,
  match: matchExplanationSchema.nullable(),
  note: z.string(),
});
