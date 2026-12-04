import { test, expect, Page } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// Phase 0.2 — persistence. Run `-g "create data"` first, restart the stack,
// then run `-g "survives restart"` to prove the data is DB-backed, not in memory.
//
// Both tests mutate one shared account, so they must run in order and only once:
// running them in the mobile project too would race the same job on the same user.
test.describe.configure({ mode: 'serial' });
test.skip(({ viewport }) => (viewport?.width ?? 1280) < 768, 'shared-account state; desktop project only');

const ADMIN_EMAIL = process.env.QA_ADMIN_EMAIL || 'qa-admin-1@jobhunter.et';
const ADMIN_PASS = process.env.QA_ADMIN_PASSWORD || 'password123';

// The two tests run as separate commands (create → restart stack → survives),
// so the job ids created by the first test are handed over via this file.
const STATE_FILE = join(__dirname, '..', 'test-results', 'persistence-state.json');

function readState(): { savedJobId?: string; appliedJobId?: string } | null {
  try {
    return JSON.parse(readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return null;
  }
}

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(ADMIN_EMAIL);
  await page.getByLabel('Password').fill(ADMIN_PASS);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/dashboard');
}

async function api(page: Page, path: string, init: RequestInit = {}) {
  return page.evaluate(
    async ({ p, i }) => {
      const res = await fetch(p, {
        ...i,
        headers: { ...(i.headers as any), authorization: `Bearer ${localStorage.getItem('jh_token')}` },
      });
      return res.json();
    },
    { p: `/api${path}`, i: init },
  );
}

test('create data via UI: save job, move application, upload CV', async ({ page }) => {
  await login(page);

  // --- save a job via the UI (pick one that is genuinely not saved/applied yet) ---
  const jobsPage = await api(page, '/jobs');
  expect(jobsPage.items.length).toBeGreaterThan(0);
  const job = jobsPage.items.find((j: any) => !j.saved && !j.application) ?? jobsPage.items[0];
  if (job.saved) {
    // idempotency: clean slate via API before UI steps
    await api(page, `/saved-jobs/${job.id}`, { method: 'POST' });
  }
  await page.goto(`/jobs/${job.id}`);
  const saveBtn = page.getByRole('button', { name: /^Save$/ });
  await expect(saveBtn).toBeVisible();
  await saveBtn.click();
  await expect(page.getByRole('button', { name: /^Saved$/ })).toBeVisible();

  // Server-side truth while the row is still SAVED. The list endpoint must
  // report the same state as the detail endpoint (regression guard).
  // The UI toggles optimistically, so poll the API instead of racing it.
  await expect
    .poll(async () => {
      const rows = await api(page, '/saved-jobs');
      return rows.some((s: any) => s.id === job.id);
    })
    .toBe(true);
  await expect
    .poll(async () => {
      const page1 = await api(page, '/jobs');
      return page1.items.find((j: any) => j.id === job.id)?.saved;
    })
    .toBe(true);

  // --- create + move an application via the UI ---
  // Note: applying *moves* the Application row out of SAVED, so /saved-jobs
  // legitimately stops listing this job from here on.
  const applyBtn = page.getByRole('button', { name: 'Apply' });
  await applyBtn.click(); // arms
  await page.getByRole('button', { name: 'Confirm apply?' }).click(); // confirms
  await expect(page.getByText('Application tracked — good luck!')).toBeVisible();
  await page.goto('/applications');
  const appliedCard = page.locator('.card', { hasText: /^APPLIED/ }).first();
  await expect(appliedCard).toBeVisible();
  // Stage transitions live on the job's tracking panel, not on the board.
  await page.goto(`/jobs/${job.id}`);
  await page.getByRole('button', { name: 'Record assessment' }).click();
  await page.getByRole('button', { name: /^Record$/ }).click();
  await expect(page.getByText('Recorded on your timeline.')).toBeVisible();

  // --- upload a CV via the UI ---
  await page.goto('/profile');
  await page.setInputFiles('#cv-file', {
    name: 'qa-persistence-cv.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4 persistence-test\n%%EOF'),
  });
  await expect(page.getByText('qa-persistence-cv.pdf', { exact: true })).toBeVisible();

  // --- confirm via API (server-side truth) ---
  const apps: any = await api(page, '/applications');
  const mine = apps.applications.find((a: any) => a.jobId === job.id);
  expect(mine?.stage).toBe('ASSESSMENT');
  const cv = await api(page, '/profile/cv');
  expect(cv?.originalName).toBe('qa-persistence-cv.pdf');

  // --- leave a second job at SAVED so the restart test can prove saved rows persist ---
  const rest = await api(page, '/jobs');
  const stillUnsaved = rest.items.find((j: any) => !j.saved && !j.application);
  expect(stillUnsaved).toBeTruthy();
  await api(page, `/saved-jobs/${stillUnsaved.id}`, { method: 'POST' });
  const savedNow = await api(page, '/saved-jobs');
  expect(savedNow.some((s: any) => s.id === stillUnsaved.id)).toBe(true);
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify({ savedJobId: stillUnsaved.id, appliedJobId: job.id }));
});

test('data survives restart: saved job, application stage, CV all still present', async ({ page }) => {
  // Run this AFTER restarting the backend + frontend.
  await login(page);

  const state = readState();
  const saved: any[] = await api(page, '/saved-jobs');
  if (state?.savedJobId) {
    expect(saved.some((s: any) => s.id === state.savedJobId)).toBe(true);
  } else {
    expect(saved.length).toBeGreaterThan(0);
  }

  const apps: any = await api(page, '/applications');
  const applied = state?.appliedJobId
    ? apps.applications.find((a: any) => a.jobId === state.appliedJobId)
    : apps.applications.find((a: any) => a.stage === 'ASSESSMENT');
  expect(applied?.stage).toBe('ASSESSMENT');

  const cv = await api(page, '/profile/cv');
  expect(cv?.originalName).toBe('qa-persistence-cv.pdf');

  // UI-level check too
  await page.goto('/saved');
  await expect(page.locator('main .job-row').first()).toBeVisible();
  await page.goto('/profile');
  await expect(page.getByText('qa-persistence-cv.pdf', { exact: true })).toBeVisible();
});
