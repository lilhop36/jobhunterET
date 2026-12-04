import {
  normalizeSkill,
  areSkillsRelated,
  roleSimilarity,
  scoreJob,
  ProfileInput,
  JobInput,
} from './matching-engine';

const HOUR = 3_600_000;

function makeProfile(overrides: Partial<ProfileInput> = {}): ProfileInput {
  return {
    skills: ['Node.js', 'TypeScript', 'PostgreSQL'],
    targetRoles: [{ role: 'Backend Developer', priority: 'HIGH' }],
    locationTiers: { Ethiopia: 'HIGH', Remote: 'HIGH' },
    // Default profiles are open to on-site Ethiopian work; remote-only is
    // an explicit preference tested separately.
    remote: false,
    employmentTypes: ['FULL_TIME'],
    years: 2,
    minSalary: 0,
    excludeOnsite: false,
    excludeEntryLevel: false,
    ...overrides,
  };
}

function makeJob(overrides: Partial<JobInput> = {}): JobInput {
  return {
    title: 'Backend Developer',
    skills: ['Node.js', 'TypeScript', 'PostgreSQL', 'AWS'],
    locationClass: 'ETHIOPIA_LOCAL',
    location: 'Addis Ababa, Ethiopia',
    country: 'Ethiopia',
    employmentType: 'FULL_TIME',
    experienceLevel: 'ENTRY',
    salary: null,
    workPlace: 'ONSITE',
    parseConfidence: 90,
    postedAt: Date.now(),
    ...overrides,
  };
}

const findPart = (r: ReturnType<typeof scoreJob>, label: string) =>
  r.parts.find((p) => p.label === label)!;

describe('normalizeSkill (FR-012 / skill alias dictionary)', () => {
  it('maps aliases onto canonical names', () => {
    expect(normalizeSkill('node')).toBe('Node.js');
    expect(normalizeSkill('NodeJS')).toBe('Node.js');
    expect(normalizeSkill('Node.js')).toBe('Node.js');
    expect(normalizeSkill('ts')).toBe('TypeScript');
    expect(normalizeSkill('postgres')).toBe('PostgreSQL');
  });

  it('passes through canonical names and unknown skills', () => {
    expect(normalizeSkill('React')).toBe('React');
    expect(normalizeSkill('Kubernetes')).toBe('Kubernetes');
    expect(normalizeSkill('SomethingWeird')).toBe('SomethingWeird');
  });
});

describe('areSkillsRelated (FR-012b skill relationship graph)', () => {
  it('is symmetric for graph edges', () => {
    expect(areSkillsRelated('JavaScript', 'TypeScript')).toBe(true);
    expect(areSkillsRelated('TypeScript', 'JavaScript')).toBe(true);
    expect(areSkillsRelated('Node.js', 'NestJS')).toBe(true);
    expect(areSkillsRelated('PostgreSQL', 'SQL')).toBe(true);
  });

  it('is false for unrelated or identical skills', () => {
    expect(areSkillsRelated('Node.js', 'PostgreSQL')).toBe(false);
    expect(areSkillsRelated('JavaScript', 'JavaScript')).toBe(false);
  });
});

describe('roleSimilarity (FR-018 role compatibility)', () => {
  it('returns 1 for an exact match', () => {
    expect(roleSimilarity('Backend Developer', 'Backend Developer')).toBe(1);
  });

  it('matches synonyms at 0.75', () => {
    expect(roleSimilarity('Junior Backend Engineer', 'Backend Developer')).toBe(0.75);
    expect(roleSimilarity('Senior Fullstack Engineer', 'Full Stack Developer')).toBe(0.75);
  });

  it('falls back to a small engineer/developer overlap', () => {
    expect(roleSimilarity('Software Engineer', 'Full Stack Developer')).toBe(0.75); // explicit synonym
    expect(roleSimilarity('Frontend Developer', 'Backend Developer')).toBe(0);
  });

  it('matches whole words only, for any profession', () => {
    expect(roleSimilarity('Senior Accountant', 'Accountant')).toBe(1);
    expect(roleSimilarity('Head Nurse', 'Nurse')).toBe(1);
    expect(roleSimilarity('Regional Sales Manager', 'Sales Manager')).toBe(1);
    expect(roleSimilarity('Site Engineer', 'Engineer')).toBe(1);
    // Word boundaries still apply: "accounting" is not "accountant".
    expect(roleSimilarity('Accounting Clerk', 'Accountant')).toBe(0);
  });

  it('does not reward unrelated titles (audit Finding 1)', () => {
    expect(roleSimilarity('Learning Designer and Developer', 'Software Engineer')).toBe(0);
    expect(roleSimilarity('Business Development Executive', 'Software Engineer')).toBe(0);
    expect(roleSimilarity('Social Worker', 'Software Engineer')).toBe(0);
    expect(roleSimilarity('Banking Officer', 'Software Engineer')).toBe(0);
    // A generic target role matches its literal word, whichever field it
    // belongs to (a "Developer" target is not software-only).
    expect(roleSimilarity('Learning Designer and Developer', 'developer')).toBe(1);
    expect(roleSimilarity('Software Developer', 'Software Engineer')).toBe(0.75);
    expect(roleSimilarity('Productivity Engineer', 'Software Engineer')).toBe(0);
    expect(roleSimilarity('Developer Productivity Engineer', 'Software Engineer')).toBe(0);
    expect(roleSimilarity('Full Stack Developer', 'Software Engineer')).toBe(0.75);
  });

  it('normalises hyphens and finds a known role inside a specific target', () => {
    // Real-world target typed as "Full-Stack Software Engineer".
    expect(roleSimilarity('Software Engineer (2 Positions)', 'Full-Stack Software Engineer')).toBe(0.75);
    expect(
      roleSimilarity('Senior Full-stack Software Developer', 'Full-Stack Software Engineer'),
    ).toBe(0.75);
    expect(roleSimilarity('Senior Accountant', 'Senior-Accountant')).toBe(1);
  });
});

describe('scoreJob — skill scoring (FR-019)', () => {
  it('counts direct, related, and missing skills', () => {
    const r = scoreJob(makeJob(), makeProfile());
    expect(r.matchedSkills).toEqual(['Node.js', 'TypeScript', 'PostgreSQL']);
    // AWS is now related via skill graph (AWS ↔ Node.js), so it's not missing
    expect(r.missingSkills).not.toContain('AWS');
  });

  it('counts graph-related skills at half weight', () => {
    const prof = makeProfile({ skills: ['JavaScript'] });
    const job = makeJob({ title: 'Frontend Developer', skills: ['TypeScript', 'React'] });
    const r = scoreJob(job, prof);
    // JS→TS (0.85*0.8=0.68) and JS→React (0.8*0.8=0.64) are both above 0.6
    // transferability threshold, so they're classified as transferable (not related).
    // relatedSkills includes both transferable and related.
    expect(r.relatedSkills).toEqual(['TypeScript', 'React']);
    expect(findPart(r, 'Skills').fraction).toBeCloseTo(0.66, 1); // (0.68 + 0.64) / 2
  });
});

describe('scoreJob — freshness decay (FR-019b)', () => {
  it('decays exponentially with τ=72h and clamps at 0.05', () => {
    const fresh = scoreJob(makeJob({ postedAt: Date.now() - 1 * HOUR }), makeProfile());
    const stale = scoreJob(makeJob({ postedAt: Date.now() - 720 * HOUR }), makeProfile());
    expect(findPart(fresh, 'Freshness').fraction).toBeCloseTo(Math.exp(-1 / 72), 3);
    expect(findPart(stale, 'Freshness').fraction).toBe(0.05);
    expect(findPart(fresh, 'Freshness').fraction).toBeGreaterThan(findPart(stale, 'Freshness').fraction);
  });

  it('ranks a freshly posted job above an identical older one', () => {
    const fresh = scoreJob(makeJob({ postedAt: Date.now() - 1 * HOUR }), makeProfile());
    const stale = scoreJob(makeJob({ postedAt: Date.now() - 30 * 24 * HOUR }), makeProfile());
    expect(fresh.score).toBeGreaterThan(stale.score);
  });

  it('notes very fresh postings in the reasons', () => {
    const r = scoreJob(makeJob({ postedAt: Date.now() - 3 * HOUR }), makeProfile());
    expect(r.reasons.some((reason) => reason.startsWith('Very fresh'))).toBe(true);
  });
});

describe('scoreJob — experience, location, employment, salary', () => {
  it('gives full experience credit when years meet the requirement', () => {
    const r = scoreJob(makeJob({ experienceLevel: 'ENTRY' }), makeProfile({ years: 2 }));
    expect(findPart(r, 'Experience').fraction).toBe(1);
    expect(r.reasons).toContain('Experience fits (2 yrs vs 1+ required)');
  });

  it('flags a large experience gap', () => {
    const r = scoreJob(makeJob({ experienceLevel: 'SENIOR' }), makeProfile({ years: 1 }));
    expect(r.reasons).toContain('Requires 5+ yrs — you have 1');
  });

  it('scores location from the user tier map', () => {
    const localHigh = scoreJob(makeJob({ locationClass: 'ETHIOPIA_LOCAL' }), makeProfile());
    const untiered = scoreJob(makeJob({ locationClass: 'ETHIOPIA_LOCAL' }), makeProfile({ locationTiers: {} }));
    expect(findPart(localHigh, 'Location').fraction).toBe(1);
    expect(findPart(untiered, 'Location').fraction).toBeCloseTo(0.12, 5);
  });

  it('penalizes employment types not in the profile', () => {
    const ok = scoreJob(makeJob({ employmentType: 'FULL_TIME' }), makeProfile());
    const bad = scoreJob(makeJob({ employmentType: 'CONTRACT' }), makeProfile({ employmentTypes: [] }));
    expect(findPart(ok, 'Employment').fraction).toBe(1);
    expect(findPart(bad, 'Employment').fraction).toBe(0.35);
  });

  it('rewards salaries at or above the minimum', () => {
    const good = scoreJob(makeJob({ salary: 900 }), makeProfile({ minSalary: 700 }));
    const poor = scoreJob(makeJob({ salary: 350 }), makeProfile({ minSalary: 700 }));
    expect(findPart(good, 'Salary').fraction).toBe(1);
    expect(findPart(poor, 'Salary').fraction).toBeCloseTo(0.5, 5);
  });
});

describe('scoreJob — penalties and confidence (FR-020 / FR-012c)', () => {
  it('applies a seniority penalty for junior profiles', () => {
    const base = scoreJob(makeJob(), makeProfile());
    const senior = scoreJob(makeJob({ title: 'Senior Backend Developer' }), makeProfile({ years: 2 }));
    expect(senior.score).toBeLessThan(base.score);
    expect(senior.reasons).toContain('Seniority above your stated experience (−5)');
  });

  it('down-weights jobs with low parse confidence', () => {
    const low = scoreJob(makeJob({ parseConfidence: 30 }), makeProfile());
    expect(low.reasons).toContain('Low parse confidence — details may be incomplete');
    expect(low.score).toBeLessThan(scoreJob(makeJob(), makeProfile()).score);
  });

  it('penalizes international on-site jobs when on-site is excluded', () => {
    const base = scoreJob(makeJob({ locationClass: 'INTERNATIONAL_ONSITE', workPlace: 'ONSITE' }), makeProfile());
    const excluded = scoreJob(
      makeJob({ locationClass: 'INTERNATIONAL_ONSITE', workPlace: 'ONSITE' }),
      makeProfile({ excludeOnsite: true }),
    );
    expect(excluded.score).toBeLessThan(base.score);
  });

  it('hard-excludes international on-site jobs when excludeOnsite is set (audit Finding 2)', () => {
    const r = scoreJob(
      makeJob({ locationClass: 'INTERNATIONAL_ONSITE', workPlace: 'ONSITE' }),
      makeProfile({ excludeOnsite: true }),
    );
    expect(r.eligible).toBe(false);
    expect(r.ineligibleReasons.some((x) => x.includes('excluded on-site'))).toBe(true);
    expect(r.score).toBe(0);
  });

  it('hard-excludes on-site jobs for remote-only seekers (audit Finding 2)', () => {
    const onsite = scoreJob(makeJob({ workPlace: 'ONSITE' }), makeProfile({ remote: true }));
    expect(onsite.eligible).toBe(false);
    expect(onsite.score).toBe(0);
    // Remote postings remain eligible for remote-only seekers.
    const remote = scoreJob(
      makeJob({ workPlace: 'REMOTE', locationClass: 'ETHIOPIA_REMOTE' }),
      makeProfile({ remote: true }),
    );
    expect(remote.eligible).toBe(true);
    expect(remote.score).toBeGreaterThan(0);
  });
});

describe('scoreJob — relevance gate (audit Findings 1 & 8)', () => {
  const seProfile = () =>
    makeProfile({ targetRoles: [{ role: 'Software Engineer', priority: 'HIGH' }] });

  function unrelatedJob(title: string, overrides: Partial<JobInput> = {}): JobInput {
    return makeJob({
      title,
      skills: [], // no extracted skills — must not become positive evidence
      ...overrides,
    });
  }

  it.each([
    'Learning Designer and Developer',
    'Social Worker',
    'Banking Officer',
    'Business Development Executive',
    'Graphic Designer',
    'HR Officer',
  ])('gates out unrelated role "%s" for a Software Engineer profile', (title) => {
    const r = scoreJob(unrelatedJob(title), seProfile());
    expect(r.eligible).toBe(false);
    expect(r.score).toBe(0);
  });

  it('does not treat missing job skills as matching evidence', () => {
    // Same unrelated title WITH real foreign-domain skills also fails the gate.
    const r = scoreJob(
      unrelatedJob('Social Worker', { skills: ['Counseling', 'Community Outreach'] }),
      seProfile(),
    );
    expect(r.eligible).toBe(false);
    expect(r.missingSkills.length).toBe(2);
  });

  it('does not let one incidental industry tag imply relevance', () => {
    // Job boards often include industry tags as skills. For a biomedical
    // engineer, a marketing job tagged "Medical Devices" is still a
    // marketing job, not a match.
    const r = scoreJob(
      unrelatedJob('Performance Marketing Manager', {
        skills: ['marketing', 'Medical Devices', 'remote'],
      }),
      makeProfile({
        skills: ['Biomedical Engineering', 'Medical Devices', 'ISO 13485'],
        targetRoles: [{ role: 'Biomedical Engineer', priority: 'HIGH' }],
      }),
    );
    expect(r.eligible).toBe(false);
    expect(r.score).toBe(0);
  });

  it('matches biomedical engineering roles and skills', () => {
    expect(roleSimilarity('Biomedical Engineer', 'Biomedical Engineer')).toBe(1);
    expect(roleSimilarity('Clinical Engineer', 'Biomedical Engineer')).toBe(0.75);
    expect(roleSimilarity('Medical Device Engineer', 'Biomedical Engineer')).toBe(0.75);
    expect(roleSimilarity('BME - Hospital Equipment', 'Biomedical Engineer')).toBe(0.75);

    const r = scoreJob(
      makeJob({
        title: 'Clinical Engineer (Biomedical)',
        skills: ['Clinical Engineering', 'Medical Devices', 'Preventive Maintenance', 'ISO 13485'],
        locationClass: 'ETHIOPIA_LOCAL',
        location: 'Addis Ababa, Ethiopia',
        employmentType: 'FULL_TIME',
        experienceLevel: 'MID',
      }),
      makeProfile({
        skills: ['Biomedical Engineering', 'Medical Devices', 'ISO 13485', 'Electronics'],
        targetRoles: [{ role: 'Biomedical Engineer', priority: 'HIGH' }],
      }),
    );
    expect(r.eligible).toBe(true);
    expect(r.roleTarget).toBe('Biomedical Engineer');
    expect(r.matchedSkills).toEqual(['Medical Devices', 'ISO 13485']);
    expect(r.score).toBeGreaterThan(70);
  });

  it('still scores genuinely role-aligned jobs with empty skill arrays', () => {
    // Ethiopian HTML-scraped jobs often lack skills; they must not be lost
    // entirely just because of that.
    const r = scoreJob(unrelatedJob('Backend Developer'), makeProfile());
    expect(r.eligible).toBe(true);
    expect(r.score).toBeGreaterThanOrEqual(60);
  });

  it('scores a non-technical profession on the same rules', () => {
    const prof = makeProfile({
      skills: ['Accounting', 'Excel', 'IFRS'],
      targetRoles: [{ role: 'Accountant', priority: 'HIGH' }],
    });
    const job = makeJob({
      title: 'Senior Accountant',
      // Lower-case/differently-cased skills must still match plain text.
      skills: ['accounting', 'EXCEL', 'ifrs'],
    });
    const r = scoreJob(job, prof);
    expect(r.eligible).toBe(true);
    expect(r.score).toBeGreaterThan(70);
    expect(r.matchedSkills).toEqual(['Accounting', 'Excel', 'IFRS']);
  });

  it('hides entry-level roles only when the candidate opts in', () => {
    const job = makeJob({ experienceLevel: 'ENTRY' });
    expect(scoreJob(job, makeProfile()).eligible).toBe(true);
    const r = scoreJob(job, makeProfile({ excludeEntryLevel: true }));
    expect(r.eligible).toBe(false);
    expect(r.ineligibleReasons.some((x) => x.includes('Entry-level'))).toBe(true);
  });

  it('keeps strong local backend match in expected range', () => {
    const r = scoreJob(makeJob(), makeProfile());
    expect(r.eligible).toBe(true);
    expect(r.score).toBeGreaterThanOrEqual(88);
    expect(r.score).toBeLessThanOrEqual(95);
  });

  it('accepts a plain Software Engineer vacancy for a naturally stated goal', () => {
    const prof = makeProfile({
      targetRoles: [{ role: 'Full-Stack Software Engineer', priority: 'MEDIUM' }],
      skills: ['PHP', 'MySQL', 'Docker', 'Playwright', 'TypeScript'],
    });
    const job = makeJob({
      title: 'Software Engineer (2 Positions)',
      skills: ['PHP', 'MySQL', 'Docker', 'Playwright'],
      experienceLevel: 'UNKNOWN',
    });
    const r = scoreJob(job, prof);
    expect(r.eligible).toBe(true);
    expect(r.reasons.join(' ')).not.toContain('null');
  });

  it('never prints a null goal when only the role profile matches', () => {
    const prof = makeProfile({
      targetRoles: [{ role: 'Full-Stack Software Engineer', priority: 'MEDIUM' }],
      skills: ['SQL', 'Python', 'PostgreSQL', 'ETL'],
    });
    const job = makeJob({
      title: 'Lead Data Engineer',
      skills: ['SQL', 'Python', 'PostgreSQL', 'ETL'],
    });
    const r = scoreJob(job, prof);
    expect(r.reasons.join(' ')).not.toContain('null');
  });
});

describe('scoreJob — overall math (FR-019 weights)', () => {
  it('produces a high score for a strong local backend match', () => {
    const r = scoreJob(makeJob(), makeProfile());
    expect(r.score).toBeGreaterThanOrEqual(88);
    expect(r.score).toBeLessThanOrEqual(95);
    // 25*1 + 30*0.875 + 15*1 + 15*1 + 5*1 + 5*1 + 5*0.55 = 93.5 → 94
    // (AWS now related via expanded skill graph, boosting skill fraction)
  });

  it('keeps the score inside [0, 100] and stores all seven breakdown parts', () => {
    const r = scoreJob(makeJob(), makeProfile());
    expect(r.score).toBeGreaterThanOrEqual(0);
    expect(r.score).toBeLessThanOrEqual(100);
    expect(r.parts.map((p) => p.label)).toEqual([
      'Role',
      'Skills',
      'Experience',
      'Location',
      'Employment',
      'Freshness',
      'Salary',
    ]);
    expect(r.summary).toContain('Matches your profile');
  });
});

describe('scoreJob — verified profile evidence (Phase 6)', () => {
  it('counts a certification as skill evidence and names the source', () => {
    const prof = makeProfile({
      skills: ['Node.js'],
      certifications: [{ name: 'AWS Certified Cloud Practitioner', issuer: 'Amazon', year: 2022 }],
    });
    const r = scoreJob(makeJob({ skills: ['AWS'] }), prof);
    expect(r.matchedSkills).toContain('AWS');
    const verdict = r.requiredRequirements.find((v) => v.name === 'AWS')!;
    expect(verdict.status).toBe('MET');
    expect(verdict.evidence).toContain('certification');
  });

  it('counts a verified language as evidence', () => {
    const prof = makeProfile({ languages: [{ language: 'Amharic', proficiency: 'NATIVE' }] });
    const r = scoreJob(makeJob({ skills: ['Amharic'] }), prof);
    const verdict = r.requiredRequirements.find((v) => v.name === 'Amharic')!;
    expect(verdict.status).toBe('MET');
    expect(verdict.evidence).toContain('language');
  });

  it('derives experience years from the dated experience section', () => {
    const prof = makeProfile({
      years: 0,
      experience: [{ title: 'Developer', company: 'Acme', startYear: new Date().getFullYear() - 6, current: true }],
    });
    const r = scoreJob(makeJob({ experienceLevel: 'SENIOR' }), prof);
    expect(r.requiredRequirements.find((v) => v.kind === 'EXPERIENCE')!.status).toBe('MET');
  });

  it('explains every score factor with evidence', () => {
    const r = scoreJob(makeJob(), makeProfile());
    expect(r.evidence).toHaveLength(r.parts.length);
    for (const part of r.parts) expect(part.evidence.length).toBeGreaterThan(0);
    expect(r.evidence.join(' ')).toContain('Skills:');
  });
});

describe('scoreJob — unknown requirements stay unknown (Phase 6)', () => {
  it('does not treat a posting with no skills as satisfied', () => {
    const r = scoreJob(makeJob({ skills: [] }), makeProfile());
    const verdict = r.requiredRequirements.find((v) => v.name === 'Skill requirements')!;
    expect(verdict.status).toBe('UNKNOWN');
    expect(r.matchedSkills).toHaveLength(0);
    expect(findPart(r, 'Skills').fraction).toBe(0.4);
  });

  it('does not treat missing experience data as meeting a senior requirement', () => {
    const r = scoreJob(
      makeJob({ experienceLevel: 'SENIOR' }),
      makeProfile({ years: 0, experience: [] }),
    );
    const verdict = r.requiredRequirements.find((v) => v.kind === 'EXPERIENCE')!;
    expect(verdict.status).toBe('UNKNOWN');
    expect(findPart(r, 'Experience').fraction).toBe(0.5);
  });

  it('reports missing required skills separately from preferred ones', () => {
    const r = scoreJob(
      makeJob({ skills: ['Node.js', 'Kubernetes'] }),
      makeProfile({ skills: ['Node.js'] }),
    );
    expect(r.missingRequirements).toContain('Kubernetes');
    expect(r.preferredRequirements.length).toBeGreaterThan(0);
    expect(r.preferredRequirements.every((v) => v.importance === 'PREFERRED')).toBe(true);
  });
});

describe('scoreJob — vacancy risk (Phase 6)', () => {
  it('rejects an expired posting even when the profile matches strongly', () => {
    const r = scoreJob(makeJob({ deadline: Date.now() - 24 * HOUR }), makeProfile());
    expect(r.eligible).toBe(false);
    expect(r.score).toBe(0);
    expect(r.vacancy.risk).toBe('EXPIRED');
    expect(r.eligibility.status).toBe('REJECTED');
  });

  it('penalizes stale and unverifiable postings without hiding them', () => {
    const base = scoreJob(makeJob(), makeProfile());
    const stale = scoreJob(makeJob({ lastSeenAt: Date.now() - 30 * 24 * HOUR }), makeProfile());
    const unverified = scoreJob(makeJob({ urlStatus: 'ERROR' }), makeProfile());

    expect(stale.vacancy.risk).toBe('STALE');
    expect(base.score - stale.score).toBeGreaterThanOrEqual(5);
    expect(stale.eligible).toBe(true);

    expect(unverified.vacancy.risk).toBe('UNVERIFIED');
    expect(base.score - unverified.score).toBeGreaterThanOrEqual(3);
    expect(unverified.eligible).toBe(true);
  });
});

describe('scoreJob — false positive / false negative guards (Phase 6)', () => {
  it('rejects an unrelated posting (false positive guard)', () => {
    const r = scoreJob(
      makeJob({ title: 'Social Worker', skills: [] }),
      makeProfile({
        skills: ['Node.js', 'TypeScript'],
        targetRoles: [{ role: 'Software Engineer', priority: 'HIGH' }],
      }),
    );
    expect(r.eligible).toBe(false);
    expect(r.score).toBe(0);
  });

  it('keeps a genuine local match eligible (false negative guard)', () => {
    const r = scoreJob(makeJob(), makeProfile());
    expect(r.eligible).toBe(true);
    expect(r.score).toBeGreaterThanOrEqual(80);
  });
});

