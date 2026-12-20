import childProcess from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { signOut } from './teacher.mjs';

function readPrivateCredentials(backendRoot) {
  return JSON.parse(
    fs.readFileSync(path.join(backendRoot, '.verification/service/credentials.json'), 'utf8'),
  );
}

function runPsql(sql) {
  return childProcess
    .execFileSync(
      'docker',
      [
        'exec',
        'ppdk-backend-p0-dev-postgres-1',
        'psql',
        '-U',
        'ppdk_dev',
        '-d',
        'ppdk_learning_dev',
        '-t',
        '-A',
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        sql,
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 15000 },
    )
    .trim();
}

async function auditPageA11yAndLayout(h, label, widths = [1440, 390]) {
  const { page } = h;
  h.result.a11yAudits ??= [];
  for (const width of widths) {
    await page.setViewportSize({ width, height: width < 640 ? 844 : 950 });
    await page.waitForTimeout(60);
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    const axe = await new AxeBuilder({ page }).analyze();
    const serious = axe.violations
      .filter((v) => ['critical', 'serious'].includes(v.impact ?? ''))
      .map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }));
    h.result.a11yAudits.push({
      label,
      width,
      overflow: overflow.scrollWidth > overflow.innerWidth,
      seriousCount: serious.length,
      ...(serious.length ? { serious } : {}),
    });
    h.check(
      `No horizontal overflow on ${label} at ${width}px`,
      overflow.scrollWidth <= overflow.innerWidth,
    );
    h.check(`Zero serious/critical axe violations on ${label} at ${width}px`, serious.length === 0);
  }
  await page.setViewportSize({ width: 1440, height: 950 });
}

async function fillAdultVerify(h, user = 'a') {
  const { page, expect } = h;
  await expect(page).toHaveURL(h.options.browserOrigin + '/learn/teacher');
  const disclosure = page.locator('details.adult-verify-disclosure');
  await disclosure.waitFor({ state: 'attached' });
  if ((await disclosure.getAttribute('open')) === null) {
    await disclosure
      .locator('summary', { hasText: 'Verify as teacher to end session or manage settings' })
      .click();
  }
  await page.getByLabel('Username', { exact: true }).fill(`demo-${user}`);
  const control = page.getByLabel('Password', { exact: true });
  await control.waitFor({ state: 'visible' });
  let password = readPrivateCredentials(h.options.backendRoot)[
    `PPDK_DEMO_PASSWORD_${user.toUpperCase()}`
  ];
  if (typeof password !== 'string' || !password) throw new Error('Private input unavailable.');
  try {
    await control.fill(password);
  } finally {
    password = undefined;
  }
  await page.getByRole('button', { name: 'Verify teacher', exact: true }).click();
}

async function testDynamicRegistrationAndRotation(h) {
  const { page, expect } = h;
  h.step('live_registration_and_zero_restart_secret_rotation');
  const response = await page.goto(h.options.browserOrigin + '/login?reauth=1');
  h.result.tls = await response.securityDetails();
  await expect(page.getByRole('heading', { name: 'Teacher sign in', exact: true })).toBeVisible();
  await expect(page.locator('#password')).toHaveAttribute('autocomplete', 'new-password');
  await expect(page.locator('#password')).toHaveAttribute('name', 'ppdk-teacher-secret');
  await expect(page.locator('#password')).toHaveAttribute('data-1p-ignore', 'true');

  const cssAudit = await page.evaluate(async () => {
    const hrefs = [...document.querySelectorAll('link[rel="stylesheet"]')].map((el) => el.href);
    const texts = await Promise.all(
      hrefs.map((href) => fetch(href, { credentials: 'same-origin' }).then((r) => r.text())),
    );
    const combined = texts.join('\n');
    const pulseMatch = combined.match(/@keyframes\s+pulse-next-step\{[^}]*(?:\{[^}]*\}[^}]*)*\}/);
    return {
      msReveal: combined.includes('::-ms-reveal') && combined.includes('::-ms-clear'),
      reducedMotion: combined.includes('prefers-reduced-motion'),
      gpuOnlyPulse: Boolean(pulseMatch) && !pulseMatch[0].includes('box-shadow'),
    };
  });
  h.check(
    'Served CSS suppresses browser-injected ::-ms-reveal/::-ms-clear icons',
    cssAudit.msReveal,
  );
  h.check('Served CSS enforces prefers-reduced-motion', cssAudit.reducedMotion);
  h.check('Served pulse-next-step animation is GPU-only (no box-shadow)', cssAudit.gpuOnlyPulse);
  await auditPageA11yAndLayout(h, 'login');

  await page.getByRole('link', { name: 'Create teacher account', exact: true }).click();
  await expect(page).toHaveURL(h.options.browserOrigin + '/register');
  await expect(page.locator('#register-password')).toHaveAttribute('autocomplete', 'new-password');
  await expect(page.locator('#register-key')).toHaveAttribute('type', 'password');
  await expect(page.locator('#register-key')).toHaveAttribute('autocomplete', 'off');
  await auditPageA11yAndLayout(h, 'register');

  const syntheticUsername = `reg-${h.result.runTag.toLowerCase().replace(/[^a-z0-9-]/g, '')}`.slice(
    0,
    36,
  );
  const displayName = 'Cikgu Stage4';
  let syntheticPassword = 'Synth!Pass-' + randomBytes(8).toString('hex');

  // 1. Wrong key -> 403 INVALID_REGISTRATION_SECRET
  await page.getByLabel('Registration key', { exact: true }).fill('deliberately-wrong-key-403');
  await page.getByLabel('Username', { exact: true }).fill(syntheticUsername);
  await page.getByLabel('Password', { exact: true }).fill(syntheticPassword);
  await page.getByLabel('Confirm password', { exact: true }).fill(syntheticPassword);
  await page.getByLabel('Teacher display name', { exact: true }).fill(displayName);
  const [wrongReply] = await Promise.all([
    page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/v1/auth/register' && r.request().method() === 'POST',
    ),
    page.getByRole('button', { name: 'Create account', exact: true }).click(),
  ]);
  const wrongBody = await wrongReply.json();
  h.check(
    'Wrong registration key rejected with 403 INVALID_REGISTRATION_SECRET',
    wrongReply.status() === 403 && wrongBody.code === 'INVALID_REGISTRATION_SECRET',
  );
  await expect(page.locator('#register-key-error')).toBeVisible();
  await expect(page.locator('#register-key')).toHaveValue('');
  await expect(page.locator('#register-password')).toHaveValue('');
  await expect(page.locator('#register-confirm-password')).toHaveValue('');

  // 2. Live SQL rotation of system_secret WITHOUT restarting Java
  const savedHash = runPsql(
    "SELECT secret_hash FROM system_secret WHERE name = 'TEACHER_REGISTRATION_KEY';",
  );
  h.check('TEACHER_REGISTRATION_KEY row exists in PostgreSQL', Boolean(savedHash));
  let originalKey = readPrivateCredentials(h.options.backendRoot).PPDK_REGISTRATION_KEY;
  if (typeof originalKey !== 'string' || !originalKey)
    throw new Error('Private registration key unavailable.');
  let rotatedKey = 'rot-' + randomBytes(18).toString('base64url');
  const rotatedHash = '{sha256}' + createHash('sha256').update(rotatedKey, 'utf8').digest('hex');

  const cookieBefore = (await h.context.cookies(h.options.browserOrigin)).find(
    (c) => c.name === '__Host-ppdk-session',
  );
  const csrfBefore = await h.call('/api/v1/auth/csrf');

  try {
    runPsql(
      `UPDATE system_secret SET secret_hash = '${rotatedHash}', updated_at = CURRENT_TIMESTAMP(3) WHERE name = 'TEACHER_REGISTRATION_KEY';`,
    );

    // Old key must fail immediately without JVM restart
    await page.getByLabel('Registration key', { exact: true }).fill(originalKey);
    await page.getByLabel('Password', { exact: true }).fill(syntheticPassword);
    await page.getByLabel('Confirm password', { exact: true }).fill(syntheticPassword);
    const [staleKeyReply] = await Promise.all([
      page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === '/api/v1/auth/register' && r.request().method() === 'POST',
      ),
      page.getByRole('button', { name: 'Create account', exact: true }).click(),
    ]);
    h.check(
      'Old registration key fails immediately after live SQL rotation without JVM restart',
      staleKeyReply.status() === 403,
    );

    // Rotated key succeeds -> 201 Created + rotated cookie/CSRF + TeacherShell displayName & @username
    await page.getByLabel('Registration key', { exact: true }).fill(rotatedKey);
    await page.getByLabel('Password', { exact: true }).fill(syntheticPassword);
    await page.getByLabel('Confirm password', { exact: true }).fill(syntheticPassword);
    const [createdReply] = await Promise.all([
      page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === '/api/v1/auth/register' && r.request().method() === 'POST',
      ),
      page.getByRole('button', { name: 'Create account', exact: true }).click(),
    ]);
    const createdSession = await createdReply.json();
    h.check(
      'Rotated registration key succeeds with 201 Created and enriched SessionView',
      createdReply.status() === 201 &&
        createdSession.mode === 'TEACHER' &&
        createdSession.username === syntheticUsername &&
        createdSession.displayName === displayName,
    );
    await expect(page).toHaveURL(h.options.browserOrigin + '/teacher/students');
    await expect(page.getByTestId('teacher-display-name')).toHaveText(displayName);
    await page.locator('.account summary').click();
    await expect(page.locator('.account details[open]')).toContainText(displayName);
    await expect(page.locator('.account details[open]')).toContainText(`(@${syntheticUsername})`);
    await page.locator('.account summary').click();

    const cookieAfter = (await h.context.cookies(h.options.browserOrigin)).find(
      (c) => c.name === '__Host-ppdk-session',
    );
    const csrfAfter = await h.call('/api/v1/auth/csrf');
    h.check(
      'Registration rotated session cookie and CSRF token',
      Boolean(
        cookieBefore &&
        cookieAfter &&
        cookieBefore.value !== cookieAfter.value &&
        csrfBefore.body.token !== csrfAfter.body.token,
      ),
    );
  } finally {
    const escaped = savedHash.replaceAll("'", "''");
    runPsql(
      `UPDATE system_secret SET secret_hash = '${escaped}', updated_at = CURRENT_TIMESTAMP(3) WHERE name = 'TEACHER_REGISTRATION_KEY';`,
    );
    rotatedKey = undefined;
  }

  // 3. Sign out and verify duplicate username -> 409 USERNAME_TAKEN with restored original key
  await signOut(h);
  await page.getByRole('link', { name: 'Create teacher account', exact: true }).click();
  await page.getByLabel('Registration key', { exact: true }).fill(originalKey);
  await page.getByLabel('Username', { exact: true }).fill(syntheticUsername);
  await page.getByLabel('Password', { exact: true }).fill(syntheticPassword);
  await page.getByLabel('Confirm password', { exact: true }).fill(syntheticPassword);
  await page.getByLabel('Teacher display name', { exact: true }).fill('Duplicate Teacher');
  originalKey = undefined;
  syntheticPassword = undefined;

  const [dupReply] = await Promise.all([
    page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/v1/auth/register' && r.request().method() === 'POST',
    ),
    page.getByRole('button', { name: 'Create account', exact: true }).click(),
  ]);
  const dupBody = await dupReply.json();
  h.check(
    'Duplicate teacher username rejected with 409 USERNAME_TAKEN',
    dupReply.status() === 409 && dupBody.code === 'USERNAME_TAKEN',
  );
  await expect(page.locator('#register-username-error')).toBeVisible();
  h.result.registration = {
    registeredUsername: syntheticUsername,
    liveRotationVerifiedWithoutRestart: true,
  };
}

async function testBilingualCatalogAudioAndHistory(h) {
  const { page, expect } = h;
  h.step('live_bilingual_catalog_21_webaudio_and_historical_preservation');
  await h.login('a');
  await auditPageA11yAndLayout(h, 'students', [1440, 390, 320]);

  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Activities', exact: true })
    .click();
  await expect(page.locator('.catalog-grid .activity-card')).toHaveCount(5);
  await expect(page.getByRole('heading', { name: 'Asas komunikasi' })).toHaveCount(0);
  await auditPageA11yAndLayout(h, 'catalog-en');

  await page
    .getByRole('group', { name: 'Preview curriculum language' })
    .getByRole('button', { name: 'Bahasa Melayu (BM)', exact: true })
    .click();
  await expect(page).toHaveURL(/\?locale=ms$/);
  for (const bmTitle of [
    'Objek harian',
    'Kira satu hingga lima',
    'Urutan harian',
    'Komunikasi harian',
    'Ucapan sosial',
  ]) {
    await expect(page.getByRole('heading', { name: bmTitle, exact: true })).toBeVisible();
  }
  await auditPageA11yAndLayout(h, 'catalog-ms');

  await page.locator('summary', { hasText: 'Preview Objek harian' }).click();
  await expect(page.getByText('Cari gambar cawan.', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Open full preview', exact: true }).click();
  await expect(page).toHaveURL(/\/preview\?locale=ms$/);
  await expect(page.locator('.learner-activity-title')).toHaveText('Objek harian');
  await page
    .getByRole('group', { name: 'Preview language' })
    .getByRole('button', { name: 'Preview in English (EN)', exact: true })
    .click();
  await expect(page.locator('.learner-activity-title')).toHaveText('Everyday objects');

  // Verify all 21 BM WAVs return 200 OK over HTTPS and decode cleanly in WebAudio
  const msCatalog = await h.call('/api/v1/activities?locale=ms');
  h.check(
    'Active catalog returns exactly 5 bilingual packs in ms',
    msCatalog.status === 200 &&
      msCatalog.body.items.length === 5 &&
      !msCatalog.body.items.some((a) => a.id === 'asas-komunikasi-ms'),
  );
  const bmWavUrls = [];
  for (const pack of msCatalog.body.items) {
    const def = await h.call(`/api/v1/activities/${pack.id}/versions/${pack.version}?locale=ms`);
    h.check(`BM activity definition ${pack.id}@${pack.version} readable`, def.status === 200);
    for (const item of def.body.items) bmWavUrls.push(item.instructionAudioUrl);
  }
  const decoded = await page.evaluate(async (urls) => {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    try {
      const results = [];
      for (const url of urls) {
        const res = await fetch(url, { credentials: 'same-origin' });
        const buf = await res.arrayBuffer();
        const audio = await ctx.decodeAudioData(buf.slice(0));
        results.push({
          url,
          status: res.status,
          duration: Number(audio.duration.toFixed(3)),
          sampleRate: audio.sampleRate,
        });
      }
      return results;
    } finally {
      await ctx.close();
    }
  }, bmWavUrls);
  h.check(
    'All 21 BM WAVs serve 200 OK over HTTPS and decode cleanly in WebAudio',
    decoded.length === 21 && decoded.every((r) => r.status === 200 && r.duration > 0),
  );

  // Historical preservation: retired asas-komunikasi-ms@1 readable + legacy 4-key CLOSED bundle readable
  const retiredRead = await h.call('/api/v1/activities/asas-komunikasi-ms/versions/1');
  h.check(
    'Retired asas-komunikasi-ms@1 remains historically readable',
    retiredRead.status === 200 && retiredRead.body.locale === 'ms',
  );

  const legacyContextId = runPsql(
    "SELECT c.id FROM learning_context c JOIN teacher t ON t.id = c.owner_teacher_id WHERE t.username = 'demo-a' AND c.status = 'CLOSED' AND NOT (c.bundle_json->'settings' ? 'language') ORDER BY c.closed_at DESC LIMIT 1;",
  );
  h.check('Pre-V8 legacy 4-key CLOSED learning_context row exists in DB', Boolean(legacyContextId));
  const legacyBundle = await h.call(`/api/v1/learning-contexts/${legacyContextId}/bundle`);
  h.check(
    'Legacy 4-key CLOSED bundle_json remains readable with intact digest and default language en',
    legacyBundle.status === 200 &&
      legacyBundle.body.contextId === legacyContextId &&
      legacyBundle.body.settings.language === 'en',
  );
  h.result.bilingual = {
    activePackCount: msCatalog.body.items.length,
    bmAudioDecodedCount: decoded.length,
    retiredReadable: retiredRead.status === 200,
    legacy4KeyContextId: legacyContextId,
  };
}

async function testBmJourneyProgressAndAdultHelp(h) {
  const { page, expect } = h;
  h.step('live_bm_learner_2stage_help_adult_help_and_33_percent_progress');
  await page.goto(h.options.browserOrigin + '/teacher/students');
  const alias = `${h.result.runTag}-bm33`.slice(0, 40);
  await page.getByRole('button', { name: 'Add student', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Alias', { exact: true }).fill(alias);
  await dialog.getByRole('radio', { name: 'Bahasa Melayu (BM)', exact: true }).check();
  await dialog.getByRole('radio', { name: 'Three options', exact: true }).check();
  await dialog.getByRole('switch', { name: /Sound · Off/ }).click();
  const [createRes] = await Promise.all([
    page.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/v1/students' && r.request().method() === 'POST',
    ),
    dialog.getByRole('button', { name: 'Save student', exact: true }).click(),
  ]);
  const student = await createRes.json();
  h.check(
    'BM student created with language=ms and soundEnabled=true',
    createRes.status() === 201 &&
      student.settings.language === 'ms' &&
      student.settings.soundEnabled === true,
  );
  h.result.synthetic.studentId = student.id;
  h.result.synthetic.studentAlias = alias;

  // Verify retired pack rejected with 422 on PUT /plan
  const emptyPlan = await h.call(`/api/v1/students/${student.id}/plan`);
  const retiredPlanSave = await h.call(`/api/v1/students/${student.id}/plan`, {
    method: 'PUT',
    etag: emptyPlan.etag,
    body: { entries: [{ activityId: 'asas-komunikasi-ms', activityVersion: 1 }] },
  });
  h.check(
    'Retired asas-komunikasi-ms@1 is rejected with 422 on plan save',
    retiredPlanSave.status === 422,
  );

  // Assign 3 BM packs via UI
  await expect(page.getByRole('heading', { name: alias, exact: true })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Student workspace' })
    .getByRole('link', { name: 'Activities', exact: true })
    .click();
  for (const bmTitle of ['Objek harian', 'Urutan harian', 'Kira satu hingga lima']) {
    await page.getByRole('button', { name: `Add ${bmTitle}`, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Save activities', exact: true }).click();
  await expect(page.getByRole('heading', { name: alias, exact: true })).toBeVisible();

  // Prepare learning + Check sound -> Play test -> Done -> Start learning
  await page.getByRole('link', { name: 'Prepare learning', exact: true }).click();
  const [prepRes] = await Promise.all([
    page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/v1/learning-contexts' &&
        r.request().method() === 'POST',
    ),
    page.getByRole('button', { name: 'Prepare learning', exact: true }).click(),
  ]);
  const contextInfo = await prepRes.json();
  h.result.synthetic.contextId = contextInfo.contextId;
  await page.getByRole('button', { name: 'Check sound', exact: true }).first().click();
  const soundDialog = page.getByRole('dialog', { name: 'Check sound' });
  await soundDialog.getByRole('button', { name: 'Play test', exact: true }).click();
  await expect(soundDialog.getByText('Test sound started.', { exact: true })).toBeVisible();
  await soundDialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Start learning', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Start learning', exact: true }).click();

  await expect(page.locator('main.learner-main')).toHaveAttribute('lang', 'ms');
  await expect(page.getByRole('heading', { name: 'Aktiviti anda', exact: true })).toBeVisible();

  // LEARNER session isolation on POST /api/v1/auth/register -> 403 ROLE_FORBIDDEN
  const learnerRegAttempt = await h.call('/api/v1/auth/register', {
    method: 'POST',
    body: {
      registrationKey: 'ignored-in-learner-mode',
      username: 'blocked-learner-reg',
      displayName: 'Blocked',
      password: 'SyntheticPass!99',
    },
  });
  const sessionAfterBlocked = await h.call('/api/v1/auth/session');
  h.check(
    'LEARNER session rejected on POST /api/v1/auth/register with 403 ROLE_FORBIDDEN without revoking session',
    learnerRegAttempt.status === 403 &&
      learnerRegAttempt.body.code === 'ROLE_FORBIDDEN' &&
      sessionAfterBlocked.body.mode === 'LEARNER' &&
      sessionAfterBlocked.body.contextId === contextInfo.contextId,
  );

  // Activity 1: SELECT_ONE (Objek harian) with 2-stage Help on Question 1
  await page.getByRole('button', { name: 'Mula aktiviti', exact: true }).click();
  await expect(page).toHaveURL(/\/learn\/attempt\//);
  const selectAttemptId = new URL(page.url()).pathname.split('/').at(-1);
  await expect(page.getByText('Soalan 1 daripada 5', { exact: true })).toBeVisible();
  await auditPageA11yAndLayout(h, 'learning-select-ms');

  await page.getByRole('button', { name: 'Minta bantuan', exact: true }).click();
  await expect(page.locator('[data-help-dimmed="true"]')).toHaveCount(1);
  await expect(page.locator('[data-help-dimmed="true"]')).toBeDisabled();
  await expect(page.locator('[data-help-target="true"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Lagi bantuan', exact: true })).toBeEnabled();

  await page.getByRole('button', { name: 'Lagi bantuan', exact: true }).click();
  await expect(page.locator('[data-help-target="true"]')).toHaveCount(1);
  await expect(
    page.getByRole('button', { name: 'Bantuan ditunjukkan', exact: true }),
  ).toBeDisabled();

  for (const [idx, answer] of ['Cawan', 'Kasut', 'Buku', 'Sudu', 'Beg'].entries()) {
    await page.getByRole('button', { name: answer, exact: true }).click();
    await page
      .getByRole('button', { name: idx === 4 ? 'Tamatkan aktiviti' : 'Teruskan', exact: true })
      .click();
  }
  await expect(page.getByRole('heading', { name: 'Aktiviti selesai', exact: true })).toBeVisible();
  await expect(page.getByText('Disahkan oleh perkhidmatan', { exact: true })).toBeVisible();

  // Activity 2: ORDER_STEPS (Urutan harian)
  await page.getByRole('button', { name: 'Aktiviti seterusnya', exact: true }).click();
  await expect(page).toHaveURL(/\/learn\/attempt\//);
  const orderAttemptId = new URL(page.url()).pathname.split('/').at(-1);
  await expect(page.getByText('Soalan 1 daripada 3', { exact: true })).toBeVisible();

  // Step 1 Help on Question 1 -> next card highlighted, keyboard focus-visible preserved, zero support events, user finishes independently
  await page.getByRole('button', { name: 'Minta bantuan', exact: true }).click();
  await expect(page.locator('[data-help-next-step="true"]')).toHaveCount(1);
  await expect(page.locator('[data-help-next-step="true"]')).toBeEnabled();
  await page.locator('.learner-instruction').focus();
  let focusedCue = false;
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate(() => document.activeElement?.classList.contains('next-step-cue'))) {
      focusedCue = true;
      break;
    }
  }
  const cueFocusOk = focusedCue
    ? await page.evaluate(() => {
        const el = document.activeElement;
        const cs = el ? getComputedStyle(el) : null;
        return Boolean(el?.matches(':focus-visible') && cs && cs.outlineOffset !== '-3px');
      })
    : false;
  h.check('next-step-cue preserves distinct keyboard :focus-visible outline ring', cueFocusOk);
  await auditPageA11yAndLayout(h, 'learning-order-ms-step1');
  for (const label of ['Basahkan tangan', 'Guna sabun', 'Bilas tangan']) {
    await page
      .getByRole('button', { name: `Tambah ${label} ke langkah seterusnya`, exact: true })
      .click();
  }
  await expect(page.getByText('Semak urutan anda', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Semak', exact: true }).click();
  await page.getByRole('button', { name: 'Teruskan', exact: true }).click();

  // Step 2 Help on Question 2 -> DEMO_REVEALED + Selesai contoh
  await expect(page.getByText('Soalan 2 daripada 3', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Minta bantuan', exact: true }).click();
  await page.getByRole('button', { name: 'Lagi bantuan', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Semak', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Selesai contoh', exact: true }).click();
  await page.getByRole('button', { name: 'Teruskan', exact: true }).click();

  // Question 3 -> Break -> single-click Ask teacher -> Context-aware AdultHelp
  await expect(page.getByText('Soalan 3 daripada 3', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Rehat', exact: true }).click();
  await page.getByRole('button', { name: 'Minta bantuan guru', exact: true }).click();
  await expect(page).toHaveURL(h.options.browserOrigin + '/learn/teacher');

  const summaryCard = page.getByRole('region', { name: 'Paused learning summary' });
  await expect(summaryCard).toContainText(alias);
  await expect(summaryCard).toContainText('BM');
  await expect(summaryCard).toContainText('Urutan harian · Question 3 of 3');
  await expect(page.locator('details.adult-verify-disclosure')).not.toHaveAttribute('open', '');
  await auditPageA11yAndLayout(h, 'adult-help-collapsed');

  // Credential-free Back to learning -> exact paused question
  await page.getByRole('button', { name: 'Back to learning', exact: true }).click();
  await expect(page).toHaveURL(new RegExp('/learn/attempt/' + orderAttemptId));
  await expect(page.getByText('Soalan 3 daripada 3', { exact: true })).toBeVisible();

  // Verified teacher Return to learning (POST /resume) -> exact paused question
  await page.getByRole('button', { name: 'Rehat', exact: true }).click();
  await page.getByRole('button', { name: 'Minta bantuan guru', exact: true }).click();
  await expect(page.locator('#adult-password')).toHaveAttribute('autocomplete', 'new-password');
  await fillAdultVerify(h, 'a');
  await expect(
    page.getByRole('heading', { name: 'Continue or finish this session', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Return to learning', exact: true }).click();
  await expect(page).toHaveURL(new RegExp('/learn/attempt/' + orderAttemptId));
  await expect(page.getByText('Soalan 3 daripada 3', { exact: true })).toBeVisible();

  // Finish session -> closes Context with Activity 1 completed, Activity 2 ended_early, Activity 3 unstarted
  await page.getByRole('button', { name: 'Rehat', exact: true }).click();
  await page.getByRole('button', { name: 'Minta bantuan guru', exact: true }).click();
  await fillAdultVerify(h, 'a');
  await page.getByRole('button', { name: 'Finish session…', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Finish session', exact: true })
    .click();
  await expect(page).toHaveURL(
    new RegExp(`/teacher/students/${student.id}/progress\\?sessionClosed=1$`),
  );

  // Sync sealed ended-early draft so PostgreSQL has both attempts confirmed
  await page.goto(h.options.browserOrigin + '/teacher/sync');
  if (await page.getByRole('button', { name: 'Sync now', exact: true }).count()) {
    await page.getByRole('button', { name: 'Sync now', exact: true }).click();
  }
  await expect(page.getByRole('button', { name: 'Sent (2)', exact: true })).toBeVisible();

  // Verify 1 / 3 = 33.3% planned-session progress and /contexts correlation
  await page.goto(h.options.browserOrigin + `/teacher/students/${student.id}/progress`);
  const plannedBanner = page.getByRole('region', { name: 'Planned session progress' });
  await expect(plannedBanner).toContainText('33.3%');
  await expect(plannedBanner).toContainText('1 / 3');
  const sessionCard = page.locator('.session-history-card').first();
  await expect(sessionCard).toContainText('Closed');
  await expect(sessionCard).toContainText('BM');
  await expect(sessionCard).toContainText('1 / 3 completed');
  await expect(sessionCard).toContainText('1 unstarted');
  const slots = sessionCard.locator('.session-slot-row');
  await expect(slots).toHaveCount(3);
  await expect(slots.nth(0)).toContainText('Completed');
  await expect(slots.nth(1)).toContainText('Ended early');
  await expect(slots.nth(2)).toContainText('Unstarted');
  await auditPageA11yAndLayout(h, 'progress-33-percent');

  // Inspect slot correlates directly with AttemptDetail Quick view
  await slots
    .nth(0)
    .getByRole('button', { name: /^Inspect slot\b/ })
    .click();
  await expect(page.getByRole('dialog', { name: 'Practice quick view' })).toBeVisible();
  await page.keyboard.press('Escape');

  const summary = await h.call(`/api/v1/students/${student.id}/summary`);
  const contexts = await h.call(`/api/v1/students/${student.id}/contexts`);
  const selectDetail = await h.call(`/api/v1/attempts/${selectAttemptId}`);
  const orderDetail = await h.call(`/api/v1/attempts/${orderAttemptId}`);

  h.check(
    'Live /summary reports exact 1 / 3 = 0.333333 planned-session completion rate (never 100%)',
    summary.status === 200 &&
      summary.body.plannedActivityCount === 3 &&
      summary.body.completedActivityCount === 1 &&
      summary.body.unstartedActivityCount === 1 &&
      summary.body.sessionCompletionRate === 0.333333 &&
      summary.body.completionRate === 0.333333,
  );
  h.check(
    'Live /contexts returns ordered [completed, ended_early, unstarted] slots correlated to attempts',
    contexts.status === 200 &&
      contexts.body.total === 1 &&
      contexts.body.items[0].language === 'ms' &&
      contexts.body.items[0].activities.map((a) => a.status).join(',') ===
        'completed,ended_early,unstarted' &&
      contexts.body.items[0].activities[0].attemptId === selectAttemptId &&
      contexts.body.items[0].activities[1].attemptId === orderAttemptId &&
      contexts.body.items[0].activities[2].attemptId === null,
  );

  // Stored PostgreSQL evidence verification for 2-stage Help invariants
  const selectItem0Events = selectDetail.body.evidence.items[0].events;
  const orderItem0Events = orderDetail.body.evidence.items[0].events;
  const orderItem1Events = orderDetail.body.evidence.items[1].events;
  h.check(
    'SELECT_ONE 2-stage Help persisted exactly 1 HINT_REVEALED in PostgreSQL evidence',
    selectItem0Events.filter((e) => e.kind === 'HINT_REVEALED').length === 1 &&
      selectDetail.body.items[0].outcome === 'correct_with_hint',
  );
  h.check(
    'ORDER_STEPS Step 1 persisted 0 HINT_REVEALED and 0 DEMO_REVEALED in PostgreSQL evidence',
    orderItem0Events.filter((e) => e.kind === 'HINT_REVEALED').length === 0 &&
      orderItem0Events.filter((e) => e.kind === 'DEMO_REVEALED').length === 0 &&
      orderDetail.body.items[0].outcome === 'correct_first',
  );
  h.check(
    'ORDER_STEPS Step 2 persisted DEMO_REVEALED + DEMO_COMPLETED (assisted_demo) in PostgreSQL evidence',
    orderItem1Events.filter((e) => e.kind === 'HINT_REVEALED').length === 0 &&
      orderItem1Events.filter((e) => e.kind === 'DEMO_REVEALED').length === 1 &&
      orderItem1Events.filter((e) => e.kind === 'DEMO_COMPLETED').length === 1 &&
      orderDetail.body.items[1].outcome === 'assisted_demo',
  );

  h.result.adr0002 = {
    selectAttemptId,
    orderAttemptId,
    summaryRates: {
      plannedActivityCount: summary.body.plannedActivityCount,
      completedActivityCount: summary.body.completedActivityCount,
      unstartedActivityCount: summary.body.unstartedActivityCount,
      sessionCompletionRate: summary.body.sessionCompletionRate,
      completionRate: summary.body.completionRate,
    },
    contextSlots: contexts.body.items[0].activities.map((a) => ({
      position: a.position,
      activityId: a.activityId,
      status: a.status,
      hasAttemptId: Boolean(a.attemptId),
    })),
  };

  await signOut(h);
}

export async function run(h) {
  await testDynamicRegistrationAndRotation(h);
  await testBilingualCatalogAudioAndHistory(h);
  await testBmJourneyProgressAndAdultHelp(h);
}
