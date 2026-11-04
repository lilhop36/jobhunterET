-- Candidate-controlled application tracking (Abdi JobPilot ET, Phase 10).
--
-- JobPilot is not the employer's system. An employer reply, interview invite,
-- offer or rejection only exists here because the candidate recorded it (or,
-- in a future phase, because an authorized integration proposed it and the
-- candidate confirmed it). Nothing is inferred from the outside world.
--
-- ApplicationEvent is the append-only timeline; Interview, ApplicationFollowUp
-- and ApplicationEvidence hold the structured records the timeline points at.

CREATE TABLE "ApplicationEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "applicationId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'NOTE',
    "stage" TEXT,
    "title" TEXT,
    "detail" TEXT NOT NULL DEFAULT '{}',
    "source" TEXT NOT NULL DEFAULT 'CANDIDATE',
    "confidence" TEXT NOT NULL DEFAULT 'CONFIRMED',
    "occurredAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recordedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" DATETIME,
    "evidenceId" TEXT,
    "actorUserId" TEXT,
    CONSTRAINT "ApplicationEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ApplicationEvent_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ApplicationEvent_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "ApplicationEvent_userId_occurredAt_idx" ON "ApplicationEvent"("userId", "occurredAt");
CREATE INDEX "ApplicationEvent_applicationId_occurredAt_idx" ON "ApplicationEvent"("applicationId", "occurredAt");
CREATE INDEX "ApplicationEvent_userId_confidence_idx" ON "ApplicationEvent"("userId", "confidence");

CREATE TABLE "Interview" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "applicationId" TEXT,
    "round" INTEGER NOT NULL DEFAULT 1,
    "kind" TEXT NOT NULL DEFAULT 'VIDEO',
    "scheduledAt" DATETIME,
    "durationMins" INTEGER,
    "timezone" TEXT,
    "location" TEXT,
    "meetingUrl" TEXT,
    "interviewer" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PROPOSED',
    "outcome" TEXT,
    "notes" TEXT,
    "source" TEXT NOT NULL DEFAULT 'CANDIDATE',
    "confidence" TEXT NOT NULL DEFAULT 'CONFIRMED',
    "confirmedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Interview_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Interview_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Interview_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "Interview_userId_scheduledAt_idx" ON "Interview"("userId", "scheduledAt");
CREATE INDEX "Interview_applicationId_idx" ON "Interview"("applicationId");

CREATE TABLE "ApplicationFollowUp" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "applicationId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'FOLLOW_UP',
    "title" TEXT,
    "note" TEXT,
    "dueAt" DATETIME NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "completedAt" DATETIME,
    "source" TEXT NOT NULL DEFAULT 'CANDIDATE',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ApplicationFollowUp_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ApplicationFollowUp_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ApplicationFollowUp_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "ApplicationFollowUp_userId_dueAt_idx" ON "ApplicationFollowUp"("userId", "dueAt");
CREATE INDEX "ApplicationFollowUp_status_dueAt_idx" ON "ApplicationFollowUp"("status", "dueAt");

CREATE TABLE "ApplicationEvidence" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "applicationId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'OTHER',
    "label" TEXT,
    "fileId" TEXT,
    "externalUrl" TEXT,
    "note" TEXT,
    "source" TEXT NOT NULL DEFAULT 'CANDIDATE',
    "confidence" TEXT NOT NULL DEFAULT 'CONFIRMED',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ApplicationEvidence_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ApplicationEvidence_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ApplicationEvidence_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ApplicationEvidence_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "CvFile" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "ApplicationEvidence_userId_idx" ON "ApplicationEvidence"("userId");
CREATE INDEX "ApplicationEvidence_applicationId_idx" ON "ApplicationEvidence"("applicationId");