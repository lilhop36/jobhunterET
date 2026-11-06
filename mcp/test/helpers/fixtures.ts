/**
 * Shared backend-response fixtures for tool tests.
 *
 * Shapes mirror the real backend serializers, plus deliberately planted extra
 * fields (passwordHash, userId, filePath, internalPath) that must never appear
 * in a tool response.
 */

export const ISO = '2026-11-01T09:00:00.000Z';

export function jobFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'job-1',
    title: 'Backend Engineer',
    company: 'ACME',
    location: 'Addis Ababa',
    locationClass: 'ETHIOPIA',
    workPlace: 'ONSITE',
    employmentType: 'FULL_TIME',
    experienceLevel: 'MID',
    status: 'ACTIVE',
    salary: 40_000,
    currency: 'ETB',
    postedDate: ISO,
    deadline: '2026-12-01T00:00:00.000Z',
    firstSeenAt: ISO,
    lastSeenAt: ISO,
    missedCycles: 0,
    url: 'https://example.com/job-1',
    description: 'Build things. '.repeat(20),
    descriptionSource: 'FETCHED',
    descriptionQuality: 90,
    parseConfidence: 92,
    applyMethod: 'ONLINE_URL',
    applyUrl: 'https://example.com/apply',
    applyEmail: null,
    urlStatus: 'OK',
    tags: ['tech', 'ethiopian'],
    skills: ['node', 'postgres'],
    source: { id: 'ethiojobs', name: 'Ethiojobs.net', priorityTier: 'ETHIOPIA' },
    listings: [],
    saved: false,
    application: null,
    match: null,
    salaryBenchmark: null,
    // planted secrets that must be dropped
    passwordHash: 'hunter2',
    userId: 'user-1',
    filePath: '/srv/secret/cv.pdf',
    internalPath: '/var/data/job-1.json',
    ...overrides,
  };
}

export function matchExplanationFixture(overrides: Record<string, unknown> = {}) {
  return {
    score: 82,
    matchedSkills: ['node'],
    relatedSkills: ['typescript'],
    missingSkills: ['kubernetes'],
    reasons: ['Strong skill overlap'],
    summary: 'Good fit for backend roles.',
    requiredRequirements: [
      { name: 'node', kind: 'SKILL', importance: 'REQUIRED', status: 'MET', evidence: 'Verified in profile' },
    ],
    preferredRequirements: [
      { name: 'docker', kind: 'SKILL', importance: 'PREFERRED', status: 'MISSING', evidence: 'Not found in your verified profile' },
    ],
    missingRequirements: ['kubernetes'],
    unknownRequirements: ['legacy asp'],
    evidence: ['Skills: 1 required skill(s) met, 1 transferable, 1 missing'],
    vacancyRisk: 'OK',
    matcherVersion: 'v3.0-requirements',
    // planted noise that must be dropped
    secretToken: 'abc123',
    ...overrides,
  };
}

export function profileFixture(overrides: Record<string, unknown> = {}) {
  const skills = Array.from({ length: 25 }, (_, i) => `skill-${i + 1}`);
  const education = Array.from({ length: 25 }, (_, i) => ({
    id: `edu-${i + 1}`,
    institution: `University ${i + 1}`,
    degree: 'BSc',
    field: 'CS',
    startYear: 2010,
    endYear: 2014,
    grade: 'A',
  }));
  return {
    personal: {
      fullName: 'Abdi Test',
      email: 'abdi@example.com',
      phone: '+251900000000',
      city: 'Addis Ababa',
      country: 'Ethiopia',
      linkedinUrl: 'https://linkedin.com/in/abdi',
      githubUrl: 'https://github.com/abdi',
      portfolioUrl: null,
    },
    title: 'Backend Engineer',
    summary: 'Backend engineer with five years of experience.'.repeat(2),
    years: 5,
    remote: 1,
    minSalary: 30_000,
    excludeOnsite: 0,
    excludeEntryLevel: 1,
    employmentTypes: ['FULL_TIME'],
    onboardDone: 1,
    skills,
    targetRoles: Array.from({ length: 25 }, (_, i) => ({
      role: `Role ${i + 1}`,
      priority: 'HIGH',
    })),
    locationTiers: [{ region: 'Addis Ababa', tier: 'HIGH' }],
    education,
    experiences: [
      {
        id: 'exp-1',
        title: 'Developer',
        company: 'ACME',
        location: 'Addis Ababa',
        startYear: 2021,
        endYear: null,
        current: 1,
        description: 'Worked on things. '.repeat(400),
      },
    ],
    projects: [
      {
        id: 'proj-1',
        name: 'JobPilot',
        description: 'Built a job tracker. '.repeat(300),
        url: 'https://example.com/repo',
        year: 2026,
      },
    ],
    certifications: [
      { id: 'cert-1', name: 'AWS CCP', issuer: 'Amazon', year: 2024, credentialUrl: 'https://example.com/cert' },
    ],
    languages: [{ id: 'lang-1', language: 'Amharic', proficiency: 'NATIVE' }],
    documents: [
      {
        id: 'cv-1',
        kind: 'CV',
        label: null,
        originalName: 'cv.pdf',
        sizeBytes: 1234,
        uploadedAt: ISO,
        filePath: '/srv/uploads/cv.pdf',
      },
    ],
    completion: 85,
    ...overrides,
  };
}

export function boardFixture(overrides: Record<string, unknown> = {}) {
  return {
    applications: [
      {
        jobId: 'job-1',
        title: 'Backend Engineer',
        company: 'ACME',
        location: 'Addis Ababa',
        stage: 'APPLIED',
        stageSince: ISO,
        followUp: '2026-11-10T09:00:00.000Z',
        version: 3,
        allowedTransitions: ['UNDER_REVIEW', 'WITHDRAWN'],
      },
      {
        jobId: 'job-2',
        title: 'Frontend Engineer',
        company: 'Beta',
        location: 'Remote',
        stage: 'SAVED',
        stageSince: '2026-10-20T09:00:00.000Z',
        followUp: null,
        version: 1,
        allowedTransitions: ['APPLIED', 'REJECTED'],
      },
    ],
    savedCount: 1,
    discovered: [{ jobId: 'job-3', title: 'QA Engineer', company: 'Gamma' }],
    ...overrides,
  };
}

export function eventFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'ev-1',
    kind: 'EMPLOYER_RESPONSE',
    title: 'Employer response',
    detail: { direction: 'INBOUND', channel: 'EMAIL', body: 'Thanks, we will be in touch.'.repeat(200) },
    stage: 'UNDER_REVIEW',
    source: 'CANDIDATE',
    confidence: 'CONFIRMED',
    occurredAt: ISO,
    recordedAt: ISO,
    confirmedAt: ISO,
    evidenceId: null,
    system: false,
    ...overrides,
  };
}

export function interviewFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'iv-1',
    jobId: 'job-1',
    round: 1,
    kind: 'VIDEO',
    scheduledAt: '2026-11-20T14:00:00.000Z',
    durationMins: 60,
    timezone: 'Africa/Addis_Ababa',
    location: null,
    meetingUrl: 'https://meet.example.com/x',
    interviewer: 'Dereje',
    status: 'CONFIRMED',
    outcome: 'PENDING',
    notes: 'Prepare system design. '.repeat(200),
    source: 'CANDIDATE',
    confidence: 'CONFIRMED',
    confirmedAt: ISO,
    createdAt: ISO,
    updatedAt: ISO,
    ...overrides,
  };
}

export function followUpFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'fu-1',
    jobId: 'job-1',
    kind: 'FOLLOW_UP',
    title: 'Check status',
    note: 'Ask about the decision. '.repeat(200),
    dueAt: '2026-11-10T09:00:00.000Z',
    status: 'OPEN',
    completedAt: null,
    source: 'CANDIDATE',
    createdAt: ISO,
    updatedAt: ISO,
    ...overrides,
  };
}

export function evidenceFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'evd-1',
    jobId: 'job-1',
    kind: 'EMAIL_SCREENSHOT',
    label: 'Offer email',
    fileId: null,
    externalUrl: 'https://example.com/shot',
    note: 'Screenshot of the offer email. '.repeat(200),
    source: 'CANDIDATE',
    confidence: 'CONFIRMED',
    createdAt: ISO,
    ...overrides,
  };
}

export function timelineViewFixture(overrides: Record<string, unknown> = {}) {
  const events = Array.from({ length: 60 }, (_, i) =>
    eventFixture({ id: `ev-${i + 1}`, occurredAt: ISO, detail: {} }),
  );
  return {
    jobId: 'job-1',
    stage: 'APPLIED',
    stageSince: ISO,
    allowedTransitions: ['UNDER_REVIEW', 'WITHDRAWN'],
    lifecycle: 'SUBMITTED',
    timeline: events,
    stageHistory: [
      { id: 'tr-1', fromStage: null, toStage: 'APPLIED', transitionedAt: ISO, source: 'SYSTEM', confidence: 'CONFIRMED' },
    ],
    interviews: [interviewFixture()],
    followUps: [followUpFixture()],
    evidence: [evidenceFixture()],
    submission: {
      id: 'submission:sub-1',
      kind: 'SUBMITTED',
      title: 'Application submitted',
      detail: { reference: 'REF-1', mode: 'MANUAL', channel: 'WEB' },
      source: 'CANDIDATE',
      confidence: 'CONFIRMED',
      stage: null,
      evidenceId: null,
      occurredAt: ISO,
      system: true,
    },
    unconfirmed: [
      eventFixture({ id: 'ev-unc', kind: 'EMPLOYER_RESPONSE', confidence: 'UNCONFIRMED' }),
    ],
    ...overrides,
  };
}

export function overviewFixture(overrides: Record<string, unknown> = {}) {
  return {
    applied: 1,
    analytics: { submitted: 1, responded: 0, interviewed: 1, offers: 0, rejected: 0, withdrawn: 0, outcomes: 0, responseRate: 0, interviewRate: 1, offerRate: 0, outcomeRate: 0 },
    stageCounts: { APPLIED: 1 },
    upcomingInterviews: [interviewFixture()],
    openFollowUps: 1,
    dueFollowUps: [followUpFixture()],
    unconfirmedCount: 0,
    ...overrides,
  };
}

export function followUpPageFixture(overrides: Record<string, unknown> = {}) {
  return {
    items: [
      followUpFixture({ job: { id: 'job-1', title: 'Backend Engineer', company: 'ACME' } }),
      followUpFixture({
        id: 'fu-2',
        jobId: 'job-2',
        dueAt: '2026-12-10T09:00:00.000Z',
        job: { id: 'job-2', title: 'Frontend Engineer', company: 'Beta' },
      }),
    ],
    nextCursor: null,
    hasMore: false,
    ...overrides,
  };
}

export function packageFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pkg-1',
    jobId: 'job-1',
    version: 1,
    createdAt: ISO,
    generatorVersion: 'gen-v1',
    cv: 'Curriculum vitae. ',
    coverLetter: 'Cover letter. ',
    screeningAnswers: [{ question: 'Q1', answer: 'A1', basis: 'Profile fact' }],
    requirementMapping: [
      { name: 'node', kind: 'SKILL', importance: 'REQUIRED', status: 'MET', evidence: 'Verified in profile' },
    ],
    warnings: [],
    // planted secrets that must be dropped
    passwordHash: 'hunter2',
    userId: 'user-1',
    filePath: '/srv/secret/pkg.json',
    ...overrides,
  };
}

export function draftViewFixture(overrides: Record<string, unknown> = {}) {
  const prose = {
    cv: 'Curriculum vitae. ',
    coverLetter: 'Cover letter. ',
    screeningAnswers: [{ question: 'Q1', answer: 'A1', basis: 'Profile fact' }],
    requirementMapping: [],
    generatorVersion: 'gen-v1',
  };
  return {
    id: 'draft-1',
    status: 'READY_FOR_APPROVAL',
    createdAt: ISO,
    updatedAt: ISO,
    revision: 1,
    contentHash: 'hash-1',
    content: prose,
    generated: prose,
    edited: false,
    job: {
      id: 'job-1',
      title: 'Backend Engineer',
      company: 'ACME',
      location: 'Addis Ababa',
      deadline: ISO,
      status: 'ACTIVE',
      eligibility: 'ELIGIBLE',
    },
    package: { id: 'pkg-1', version: 1, generatorVersion: 'gen-v1', createdAt: ISO },
    latestPackageVersion: 1,
    requirementMapping: [
      { name: 'node', kind: 'SKILL', importance: 'REQUIRED', status: 'MET', evidence: 'Verified in profile' },
    ],
    artifacts: [
      { id: 'art-1', fileId: 'file-1', kind: 'CV', label: null, originalName: 'cv.pdf', sizeBytes: 1234 },
    ],
    availableDocuments: [
      { id: 'doc-1', kind: 'CV', label: null, originalName: 'cv.pdf', uploadedAt: ISO, filePath: '/srv/uploads/cv.pdf' },
    ],
    attestation: { hash: null, at: null, current: false },
    validation: { valid: true, errors: [], warnings: [], editedFields: [] },
    approval: { approved: false, invalidated: false, latestAt: null, latestHash: null, latestNote: null },
    // planted secrets that must be dropped
    passwordHash: 'hunter2',
    userId: 'user-1',
    filePath: '/srv/secret/draft.json',
    ...overrides,
  };
}
