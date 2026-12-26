import { signOut } from './teacher.mjs';

async function createStudentWithOptions(h, suffix, { language = 'en', optionCount = 3 } = {}) {
  const { page, expect } = h;
  await page.goto(h.options.browserOrigin + '/teacher/students');
  const alias = `${h.result.runTag}-${suffix}`.slice(0, 40);
  await page.getByRole('button', { name: 'Add student', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Alias', { exact: true }).fill(alias);
  if (language === 'ms') {
    await dialog.getByRole('radio', { name: 'Bahasa Melayu (BM)', exact: true }).check();
  }
  if (optionCount === 2) {
    await dialog.getByRole('radio', { name: 'Two options', exact: true }).check();
  } else {
    await dialog.getByRole('radio', { name: 'Three options', exact: true }).check();
  }
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/v1/students' && r.request().method() === 'POST',
    ),
    dialog.getByRole('button', { name: 'Save student', exact: true }).click(),
  ]);
  const student = await response.json();
  h.check(`Created classroom test student ${suffix}`, response.status() === 201);
  await expect(page.getByRole('heading', { name: alias, exact: true })).toBeVisible();
  return student;
}

async function saveStudentPlanViaApi(h, studentId, activityIds) {
  const plan = await h.call(`/api/v1/students/${studentId}/plan`);
  const saved = await h.call(`/api/v1/students/${studentId}/plan`, {
    method: 'PUT',
    etag: plan.etag,
    body: {
      entries: activityIds.map((activityId) => ({ activityId, activityVersion: 1 })),
    },
  });
  h.check(`Saved plan for ${studentId}`, saved.status === 200);
}

async function unpairTrackedDevices(h, deviceIds) {
  for (const id of deviceIds) {
    await h.call(`/api/v1/classroom/devices/${id}`, { method: 'DELETE' }).catch(() => undefined);
  }
}

export async function run(h) {
  const { page: teacherPage, expect } = h;
  const createdDeviceIds = [];
  const kiosks = [];

  await h.login('a');

  // Ensure any pre-existing devices from interrupted sessions don't exhaust the 10-device cap
  const existingBefore = await h.call('/api/v1/classroom/devices');
  if (existingBefore.status === 200) {
    for (const d of existingBefore.body.devices) {
      if (/^Tablet [123]$/.test(d.label) || existingBefore.body.devices.length > 7) {
        await h.call(`/api/v1/classroom/devices/${d.classroomDeviceId}`, { method: 'DELETE' });
      }
    }
  }

  try {
    h.step('create_four_classroom_students');
    const student1 = await createStudentWithOptions(h, 't1-en', { language: 'en', optionCount: 3 });
    const student2 = await createStudentWithOptions(h, 't2-en', { language: 'en', optionCount: 3 });
    const student3 = await createStudentWithOptions(h, 't3-bm', { language: 'ms', optionCount: 3 });
    const student4 = await createStudentWithOptions(h, 't4-rot', {
      language: 'en',
      optionCount: 2,
    });
    await saveStudentPlanViaApi(h, student4.id, ['object-recognition']);

    // 1. Pair 3 isolated Kiosk BrowserContexts (2 via QR URL /pair?code=<token>, 1 via manual 6-char short code)
    h.step('pair_three_tablets_qr_and_short_code');
    await teacherPage.goto(h.options.browserOrigin + '/teacher/classroom');
    await expect(
      teacherPage.getByRole('heading', { name: 'Classroom', exact: true }),
    ).toBeVisible();
    await teacherPage.getByRole('button', { name: 'Pair a tablet', exact: true }).first().click();
    const pairDialog = teacherPage.getByRole('dialog', { name: 'Pair a student tablet' });
    await expect(pairDialog.getByTestId('pairing-short-code')).toBeVisible();

    const kiosk1 = await h.openKioskContext();
    kiosks.push(kiosk1);
    const qrUrl1 = (await pairDialog.locator('.classroom-pair-url').innerText()).trim();
    h.check('Pairing QR URL points to /pair?code=...', qrUrl1.includes('/pair?code='));
    await kiosk1.page.goto(qrUrl1);
    await kiosk1.page.getByLabel('Tablet name (optional)', { exact: true }).fill('Tablet 1');
    await kiosk1.page.getByRole('button', { name: 'Pair this tablet', exact: true }).click();
    await expect(kiosk1.page).toHaveURL(h.options.browserOrigin + '/learn');
    await expect(
      kiosk1.page.getByRole('heading', { name: 'Tablet 1 · Ready for your teacher', exact: true }),
    ).toBeVisible();
    const k1Initial = await kiosk1.call('/api/v1/auth/session');
    if (k1Initial.body?.classroomDeviceId) createdDeviceIds.push(k1Initial.body.classroomDeviceId);

    // Teacher sees live SSE pairing confirmation inside modal
    const tPair1 = Date.now();
    await expect(pairDialog.getByText('Tablet paired!', { exact: true })).toBeVisible({
      timeout: 3000,
    });
    const pair1LatencyMs = Date.now() - tPair1;
    await pairDialog.getByRole('button', { name: 'Pair another tablet', exact: true }).click();
    await expect(pairDialog.getByTestId('pairing-short-code')).toBeVisible();

    // Tablet 2 pairs manually via 6-char short code (typed lowercase without hyphen to verify normalization)
    const kiosk2 = await h.openKioskContext();
    kiosks.push(kiosk2);
    const shortCode2 = (await pairDialog.getByTestId('pairing-short-code').innerText()).trim();
    h.check(
      'Short code matches Crockford Base32 XXX-XXX format',
      /^[ABCDEFGHJKMNPQRSTVWXYZ23456789]{3}-[ABCDEFGHJKMNPQRSTVWXYZ23456789]{3}$/.test(shortCode2),
    );
    await kiosk2.page.goto(h.options.browserOrigin + '/pair');
    await kiosk2.page
      .getByLabel('Pairing code', { exact: true })
      .fill(shortCode2.replace('-', '').toLowerCase());
    await kiosk2.page.getByLabel('Tablet name (optional)', { exact: true }).fill('Tablet 2');
    await kiosk2.page.getByRole('button', { name: 'Pair this tablet', exact: true }).click();
    await expect(kiosk2.page).toHaveURL(h.options.browserOrigin + '/learn');
    await expect(
      kiosk2.page.getByRole('heading', { name: 'Tablet 2 · Ready for your teacher', exact: true }),
    ).toBeVisible();
    const k2Initial = await kiosk2.call('/api/v1/auth/session');
    if (k2Initial.body?.classroomDeviceId) createdDeviceIds.push(k2Initial.body.classroomDeviceId);
    await expect(pairDialog.getByText('Tablet paired!', { exact: true })).toBeVisible({
      timeout: 3000,
    });

    await pairDialog.getByRole('button', { name: 'Pair another tablet', exact: true }).click();
    await expect(pairDialog.locator('.classroom-pair-url')).toBeVisible();

    // Tablet 3 pairs via QR link
    const kiosk3 = await h.openKioskContext();
    kiosks.push(kiosk3);
    const qrUrl3 = (await pairDialog.locator('.classroom-pair-url').innerText()).trim();
    await kiosk3.page.goto(qrUrl3);
    await kiosk3.page.getByLabel('Tablet name (optional)', { exact: true }).fill('Tablet 3');
    await kiosk3.page.getByRole('button', { name: 'Pair this tablet', exact: true }).click();
    await expect(kiosk3.page).toHaveURL(h.options.browserOrigin + '/learn');
    await expect(
      kiosk3.page.getByRole('heading', { name: 'Tablet 3 · Ready for your teacher', exact: true }),
    ).toBeVisible();
    const k3Initial = await kiosk3.call('/api/v1/auth/session');
    if (k3Initial.body?.classroomDeviceId) createdDeviceIds.push(k3Initial.body.classroomDeviceId);
    await expect(pairDialog.getByText('Tablet paired!', { exact: true })).toBeVisible({
      timeout: 3000,
    });
    await pairDialog.getByRole('button', { name: 'Done', exact: true }).click();

    // Verify all 3 tablets on Classroom wall using exact paired classroomDeviceIds
    const devicesRes = await h.call('/api/v1/classroom/devices');
    const tablet1 = devicesRes.body.devices.find(
      (d) => d.classroomDeviceId === k1Initial.body.classroomDeviceId,
    );
    const tablet2 = devicesRes.body.devices.find(
      (d) => d.classroomDeviceId === k2Initial.body.classroomDeviceId,
    );
    const tablet3 = devicesRes.body.devices.find(
      (d) => d.classroomDeviceId === k3Initial.body.classroomDeviceId,
    );
    h.check(
      'All 3 paired tablets present on live Classroom API',
      Boolean(tablet1 && tablet2 && tablet3),
    );

    for (const t of [tablet1, tablet2, tablet3]) {
      const card = teacherPage.getByTestId(`classroom-device-card-${t.classroomDeviceId}`);
      await expect(card).toBeVisible();
      await expect(card).toContainText('Standby');
    }

    // Verify Kiosk least privilege (BR-32)
    h.step('verify_kiosk_least_privilege');
    const k1Session = await kiosk1.call('/api/v1/auth/session');
    const k1Students = await kiosk1.call('/api/v1/students');
    const k1Classroom = await kiosk1.call('/api/v1/classroom/devices');
    const k1Logout = await kiosk1.call('/api/v1/auth/logout', { method: 'POST' });
    h.check(
      'Kiosk session has mode KIOSK and receives 403 on teacher & logout endpoints',
      k1Session.status === 200 &&
        k1Session.body.mode === 'KIOSK' &&
        k1Session.body.classroomDeviceId === tablet1.classroomDeviceId &&
        k1Students.status === 403 &&
        k1Classroom.status === 403 &&
        k1Logout.status === 403,
    );

    // 2. Batch dispatch 3 students from Students -> Set activities -> Assign to paired tablets
    h.step('batch_dispatch_three_students_to_tablets');
    await teacherPage.goto(h.options.browserOrigin + '/teacher/students');
    await expect(teacherPage.getByRole('heading', { name: 'Students', exact: true })).toBeVisible();
    for (const s of [student1, student2, student3]) {
      await teacherPage.getByRole('checkbox', { name: `Select ${s.alias}`, exact: true }).check();
    }
    await teacherPage.getByRole('button', { name: 'Set activities', exact: true }).click();
    await expect(
      teacherPage.getByRole('heading', { name: 'Set activities for 3 students', exact: true }),
    ).toBeVisible();
    await teacherPage.getByRole('button', { name: 'Add Everyday objects', exact: true }).click();
    await teacherPage.getByRole('button', { name: 'Add Daily sequences', exact: true }).click();
    const reviewAll = teacherPage.getByRole('button', { name: 'Review all', exact: true });
    if (await reviewAll.isVisible()) await reviewAll.click();
    await teacherPage.getByRole('button', { name: 'Apply to 3 students', exact: true }).click();
    await expect(
      teacherPage.getByRole('button', { name: 'Assign to paired tablets', exact: true }),
    ).toBeVisible();
    await teacherPage
      .getByRole('button', { name: 'Assign to paired tablets', exact: true })
      .click();

    const assignDialog = teacherPage.getByRole('dialog', {
      name: 'Assign 3 students to paired tablets',
    });
    await expect(assignDialog).toBeVisible();
    await expect(assignDialog.locator('select').first()).toBeEnabled({ timeout: 5000 });
    const assignSelects = assignDialog.locator('select');
    const assignSelectCount = await assignSelects.count();
    for (let i = 0; i < assignSelectCount; i++) {
      await assignSelects.nth(i).selectOption('');
    }
    await assignDialog
      .getByLabel(`Tablet for ${student1.alias}`, { exact: true })
      .selectOption(tablet1.classroomDeviceId);
    await assignDialog
      .getByLabel(`Tablet for ${student2.alias}`, { exact: true })
      .selectOption(tablet2.classroomDeviceId);
    await assignDialog
      .getByLabel(`Tablet for ${student3.alias}`, { exact: true })
      .selectOption(tablet3.classroomDeviceId);

    await assignDialog.getByRole('button', { name: 'Send to 3 tablets', exact: true }).click();

    // All 3 Kiosks automatically download, activate, and transition STANDBY -> PREPARING -> PLAN!
    await Promise.all([
      expect(
        kiosk1.page.getByRole('heading', { name: 'Your activities', exact: true }),
      ).toBeVisible({ timeout: 15000 }),
      expect(
        kiosk2.page.getByRole('heading', { name: 'Your activities', exact: true }),
      ).toBeVisible({ timeout: 15000 }),
      expect(kiosk3.page.getByRole('heading', { name: 'Aktiviti anda', exact: true })).toBeVisible({
        timeout: 15000,
      }),
    ]);

    await expect(assignDialog.getByText('Tablet 1 · Ready', { exact: true })).toBeVisible({
      timeout: 5000,
    });
    await expect(assignDialog.getByText('Tablet 2 · Ready', { exact: true })).toBeVisible({
      timeout: 5000,
    });
    await expect(assignDialog.getByText('Tablet 3 · Ready', { exact: true })).toBeVisible({
      timeout: 5000,
    });
    await assignDialog.getByRole('button', { name: 'Open Classroom wall', exact: true }).click();
    await expect(teacherPage).toHaveURL(h.options.browserOrigin + '/teacher/classroom');

    // 3. Live stage mirror sync < 1.5s in /teacher/classroom/observe/:deviceId
    h.step('live_observer_mirror_sync_and_inert_silence');
    const card1 = teacherPage.getByTestId(`classroom-device-card-${tablet1.classroomDeviceId}`);
    await card1.getByRole('button', { name: 'Observe', exact: true }).click();
    await expect(teacherPage).toHaveURL(
      h.options.browserOrigin + '/teacher/classroom/observe/' + tablet1.classroomDeviceId,
    );
    const mirror = teacherPage.getByTestId('observer-mirror-surface');
    await expect(mirror).toContainText(`${student1.alias}’s activity plan`);

    // Start Everyday objects on Tablet 1 and measure mirror sync latency (< 1500ms)
    const tStartAttempt = Date.now();
    await kiosk1.page.getByRole('button', { name: 'Start activity', exact: true }).click();
    await expect(kiosk1.page).toHaveURL(/\/learn\/attempt\//);
    await expect(mirror.locator('.learning-stage-observer')).toBeVisible({ timeout: 3000 });
    const attemptMirrorMs = Date.now() - tStartAttempt;
    h.check('Observer transitions PLAN -> ATTEMPT live in < 1.5s', attemptMirrorMs < 1500, {
      attemptMirrorMs,
    });

    // Verify inert + silent + zero live-regions inside inert stage + exact displaySeed choice order
    const observerInvariants = await mirror.evaluate((root) => {
      const stage = root.querySelector('.learning-stage-observer');
      const labels = [
        ...root.querySelectorAll('.learning-stage-observer .choice-card span:first-of-type'),
      ].map((el) => el.textContent?.trim());
      const liveRegions = stage
        ? stage.querySelectorAll('[aria-live], [role="status"], [role="alert"]').length
        : -1;
      const replayButtons = root.querySelectorAll(
        '.replay-button, button[aria-label*="Replay"]',
      ).length;
      return {
        hasInert: Boolean(stage?.hasAttribute('inert')),
        labels,
        liveRegions,
        replayButtons,
      };
    });
    const kiosk1Labels = await kiosk1.page.evaluate(() =>
      [...document.querySelectorAll('.choice-card span:first-of-type')].map((el) =>
        el.textContent?.trim(),
      ),
    );
    h.check(
      'Observer stage is inert, silent, suppresses nested aria-live, and matches exact displaySeed card order',
      observerInvariants.hasInert &&
        observerInvariants.liveRegions === 0 &&
        observerInvariants.replayButtons === 0 &&
        observerInvariants.labels.length === 3 &&
        observerInvariants.labels.join('|') === kiosk1Labels.join('|'),
      { observerInvariants, kiosk1Labels },
    );

    // Wrong choice -> TRY_AGAIN sync < 1.5s
    const wrongLabel1 = kiosk1Labels.find((l) => l !== 'Cup');
    const tWrong = Date.now();
    await kiosk1.page.getByRole('button', { name: wrongLabel1, exact: true }).click();
    await expect(mirror.getByText('Try again', { exact: true })).toBeVisible({ timeout: 2500 });
    const wrongSyncMs = Date.now() - tWrong;
    h.check('Observer mirrors selected wrong choice & TRY_AGAIN in < 1.5s', wrongSyncMs < 1500, {
      wrongSyncMs,
    });

    // Help Step 1 -> dimmed card + Help step 1 badge < 1.5s
    const tHelp1 = Date.now();
    await kiosk1.page.getByRole('button', { name: 'Help', exact: true }).click();
    await expect(mirror.locator('[data-help-dimmed="true"]')).toHaveCount(1, { timeout: 2500 });
    const help1SyncMs = Date.now() - tHelp1;
    h.check('Observer mirrors Help step 1 dimmed distractor in < 1.5s', help1SyncMs < 1500, {
      help1SyncMs,
    });

    // Help Step 2 -> target highlight + Help step 2 < 1.5s
    const tHelp2 = Date.now();
    await kiosk1.page.getByRole('button', { name: 'More help', exact: true }).click();
    await expect(mirror.locator('[data-help-target="true"]')).toHaveCount(1, { timeout: 2500 });
    const help2SyncMs = Date.now() - tHelp2;
    h.check('Observer mirrors Help step 2 target highlight in < 1.5s', help2SyncMs < 1500, {
      help2SyncMs,
    });

    // Correct choice -> CORRECT + Item resolved < 1.5s
    const tCorrect = Date.now();
    await kiosk1.page.getByRole('button', { name: 'Cup', exact: true }).click();
    await expect(mirror.getByText("That's right", { exact: true }).first()).toBeVisible({
      timeout: 2500,
    });
    const correctSyncMs = Date.now() - tCorrect;
    h.check('Observer mirrors CORRECT resolution in < 1.5s', correctSyncMs < 1500, {
      correctSyncMs,
    });

    // Break -> frosted BREAK mirror, then finish Everyday objects -> RESULT mirror (Done 1/2 · Next)
    await kiosk1.page.getByRole('button', { name: 'Continue', exact: true }).click();
    await kiosk1.page.getByRole('button', { name: 'Break', exact: true }).click();
    await expect(mirror.locator('[data-mirror-overlay="ON_BREAK"]')).toBeVisible({ timeout: 2500 });
    await expect(mirror).toContainText(`${student1.alias} is taking a break`, { timeout: 2500 });
    await kiosk1.page
      .getByRole('dialog')
      .getByRole('button', { name: 'Continue learning', exact: true })
      .click();
    for (const [idx, answer] of ['Shoe', 'Book', 'Spoon', 'Bag'].entries()) {
      await kiosk1.page.getByRole('button', { name: answer, exact: true }).click();
      await kiosk1.page
        .getByRole('button', { name: idx === 3 ? 'Finish activity' : 'Continue', exact: true })
        .click();
    }
    await expect(
      kiosk1.page.getByRole('heading', { name: 'Activity completed', exact: true }),
    ).toBeVisible();
    await expect(mirror).toContainText('Activity completed', { timeout: 2500 });

    // UX2-07: Full-Screen Observer Switcher Bar instant keyboard switching (`]` / `[`) & `Esc` back to Classroom
    const switcherBar = teacherPage.getByTestId('observer-switcher-bar');
    await expect(switcherBar).toBeVisible();
    const tSwitch = Date.now();
    await teacherPage.keyboard.press(']');
    await expect(teacherPage).not.toHaveURL(
      h.options.browserOrigin + '/teacher/classroom/observe/' + tablet1.classroomDeviceId,
      { timeout: 2000 },
    );
    const switchMs = Date.now() - tSwitch;
    h.check('ObserverSwitcherBar switches tablets rapidly via ] shortcut', switchMs < 1500, {
      switchMs,
    });
    await teacherPage.keyboard.press('[');
    await expect(teacherPage).toHaveURL(
      h.options.browserOrigin + '/teacher/classroom/observe/' + tablet1.classroomDeviceId,
      { timeout: 2000 },
    );
    await teacherPage.keyboard.press('Escape');
    await expect(teacherPage).toHaveURL(h.options.browserOrigin + '/teacher/classroom', {
      timeout: 3000,
    });

    // UX2-06: Verify 16:10 MiniLiveCanvas on Monitor Wall cards
    const mini1 = teacherPage.getByTestId(`mini-live-canvas-${tablet1.classroomDeviceId}`);
    await expect(mini1).toBeVisible();
    await expect(mini1).toHaveAttribute('data-mini-state', 'ACTIVITY_DONE');

    // 4. 1-tap bilingual Ask teacher -> Top Help Alert Dock on /teacher/students -> Acknowledge -> Continue learning -> V10 Resumed persists until Dismiss
    h.step('ask_teacher_bilingual_alert_acknowledge_resumed_and_dismiss');
    await teacherPage
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Students', exact: true })
      .click();
    await expect(teacherPage).toHaveURL(h.options.browserOrigin + '/teacher/students');
    await kiosk2.page.getByRole('button', { name: 'Start activity', exact: true }).click();
    await expect(kiosk2.page).toHaveURL(/\/learn\/attempt\//);
    const tHelpReq = Date.now();
    await kiosk2.page.getByRole('button', { name: 'Ask teacher', exact: true }).click();

    const askCard = kiosk2.page.getByTestId('kiosk-ask-teacher-card');
    await expect(askCard).toBeVisible();
    await expect(askCard).toContainText('Your teacher has been notified. Please wait calmly.');
    await expect(askCard).toContainText('Guru anda telah dimaklumkan. Sila tunggu sebentar.');
    h.check(
      'Ask teacher Kiosk card contains zero password inputs',
      (await kiosk2.page.locator('input[type="password"]').count()) === 0,
    );

    const helpStrip = teacherPage.getByTestId('classroom-help-alert-strip');
    await expect(helpStrip).toBeVisible({ timeout: 3000 });
    const helpStripMs = Date.now() - tHelpReq;
    await expect(helpStrip).toContainText(`Tablet 2 · ${student2.alias} asked for help`);
    h.check('Top Help Alert Strip appears across teacher tabs in < 1.5s', helpStripMs < 1500, {
      helpStripMs,
    });

    // Teacher clicks Acknowledge -> Kiosk updates to "Your teacher is on the way."
    const tAck = Date.now();
    await helpStrip.getByRole('button', { name: 'Acknowledge', exact: true }).click();
    await expect(askCard).toContainText('Your teacher is on the way.', { timeout: 3000 });
    const ackSyncMs = Date.now() - tAck;
    await expect(askCard).toContainText('Guru anda sedang datang. Sila tunggu sebentar.');
    h.check(
      'Acknowledge updates Kiosk in < 1.5s without password UI',
      ackSyncMs < 1500 && (await kiosk2.page.locator('input[type="password"]').count()) === 0,
      {
        ackSyncMs,
      },
    );

    // Child taps Continue learning -> back to Question 1 & V10 Resumed alert stays in blue dock until teacher clicks Dismiss
    await askCard.getByRole('button', { name: 'Continue learning', exact: true }).click();
    await expect(kiosk2.page.getByText('Question 1 of 5', { exact: true })).toBeVisible();
    await expect(helpStrip).toContainText('Resumed learning', { timeout: 3000 });
    await helpStrip.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect(helpStrip).toHaveCount(0, { timeout: 3000 });

    // 5. Idle / Stuck amber highlight (60s threshold check; voluntary BREAK excluded)
    h.step('idle_stuck_60s_amber_and_break_exclusion');
    await teacherPage
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: /^Classroom\b/ })
      .click();
    await expect(teacherPage).toHaveURL(h.options.browserOrigin + '/teacher/classroom');
    await teacherPage.getByRole('button', { name: 'Idle alert 60s', exact: true }).click();
    const card2 = teacherPage.getByTestId(`classroom-device-card-${tablet2.classroomDeviceId}`);
    // Wait past the 300ms trailing telemetry throttle from Kiosk 2 resuming ATTEMPT
    await kiosk2.page.waitForTimeout(500);

    // Send real Kiosk live-state heartbeat with lastInteractionAt 65s ago (same contract as 15s heartbeat after 65s idle)
    const t2Devices = await h.call('/api/v1/classroom/devices');
    const t2Current = t2Devices.body.devices.find(
      (d) => d.classroomDeviceId === tablet2.classroomDeviceId,
    );
    const staleIso = new Date(Date.now() - 65_000).toISOString();
    const hbRes = await kiosk2.call('/api/v1/kiosk/live-state', {
      method: 'PUT',
      body: {
        screen: 'ATTEMPT',
        contextId: t2Current.currentContext.contextId,
        activityId: t2Current.liveState.activityId,
        activityVersion: t2Current.liveState.activityVersion,
        attemptId: t2Current.liveState.attemptId,
        itemIndex: 0,
        itemCount: 5,
        displaySeed: t2Current.liveState.displaySeed,
        stage: { ...(t2Current.liveState.stage ?? {}), paused: false },
        lastInteractionAt: staleIso,
      },
    });
    h.check('Real Kiosk heartbeat accepted for 65s idle state', hbRes.status === 200);
    await expect(card2).toHaveClass(/\bis-idle\b/, { timeout: 3000 });
    await expect(card2.locator('.classroom-pill--idle')).toContainText(/^Idle · 1m \d+s$/);

    // Voluntary BREAK must immediately clear amber Idle highlight
    await kiosk2.page.getByRole('button', { name: 'Break', exact: true }).click();
    await expect(card2).toContainText('On break', { timeout: 3000 });
    await expect(card2).not.toHaveClass(/\bis-idle\b/);

    // Confirm Stop practice inside Break modal -> clean 2-line SessionStoppedView + Back-button lock + direct End & release (no Acknowledge/Resolve help)
    const stopModal2 = kiosk2.page.getByRole('dialog');
    await stopModal2.getByRole('button', { name: 'Stop practice', exact: true }).click();
    await stopModal2.getByRole('button', { name: 'Stop practice', exact: true }).click();
    const stoppedView2 = kiosk2.page.getByTestId('session-stopped-view');
    await expect(stoppedView2).toBeVisible({ timeout: 5000 });
    await expect(
      stoppedView2.getByRole('heading', { name: 'Practice stopped', exact: true }),
    ).toBeVisible();
    await expect(stoppedView2).toContainText('Your teacher has been notified.');
    await expect(stoppedView2.getByTestId('result-submission-status')).toContainText(
      'Submitted to your teacher',
      { timeout: 5000 },
    );
    await kiosk2.page.goBack();
    await expect(stoppedView2).toBeVisible();
    await expect(card2).toHaveAttribute('data-fsm-state', 'SESSION_STOPPED', { timeout: 4000 });
    await expect(card2.getByRole('button', { name: 'Acknowledge' })).toHaveCount(0);
    await expect(card2.getByRole('button', { name: /Resolve help|Mark helped/ })).toHaveCount(0);
    await card2.getByRole('button', { name: 'End & release', exact: true }).click();
    await expect(
      kiosk2.page.getByRole('heading', { name: 'Tablet 2 · Ready for your teacher', exact: true }),
    ).toBeVisible({ timeout: 8000 });

    // 6. Offline Kiosk attempt completion -> Teacher Force release now -> Kiosk reconnects & uploads 201 Created (BR-41)
    h.step('offline_attempt_force_release_and_br41_reconnect_upload');
    await kiosk3.page.getByRole('button', { name: 'Mula aktiviti', exact: true }).click();
    await expect(kiosk3.page).toHaveURL(/\/learn\/attempt\//);
    await expect(kiosk3.page.getByText('Soalan 1 daripada 5', { exact: true })).toBeVisible();

    // Take Tablet 3 completely offline and finish Objek harian locally
    await kiosk3.context.setOffline(true);
    await expect(kiosk3.page.getByTestId('kiosk-corner-badge')).toContainText('Offline');
    for (const [idx, answer] of ['Cawan', 'Kasut', 'Buku', 'Sudu', 'Beg'].entries()) {
      await kiosk3.page.getByRole('button', { name: answer, exact: true }).click();
      await kiosk3.page
        .getByRole('button', { name: idx === 4 ? 'Tamatkan aktiviti' : 'Teruskan', exact: true })
        .click();
    }
    await expect(
      kiosk3.page.getByRole('heading', { name: 'Aktiviti selesai', exact: true }),
    ).toBeVisible();
    await expect(kiosk3.page.getByText('Disimpan pada peranti ini', { exact: true })).toBeVisible();

    // Teacher clicks End & release -> waits 8s for Force release now -> force releases Tablet 3
    const card3 = teacherPage.getByTestId(`classroom-device-card-${tablet3.classroomDeviceId}`);
    await card3.getByRole('button', { name: 'End & release', exact: true }).click();
    const forceBtn = card3.getByRole('button', { name: 'Force release now', exact: true });
    await expect(forceBtn).toBeVisible({ timeout: 12000 });
    await forceBtn.click();
    await expect(card3).toContainText('Standby', { timeout: 5000 });

    const beforeReconnectSummary = await h.call(`/api/v1/students/${student3.id}/summary`);
    h.check(
      'Student 3 has 0 confirmed attempts while Tablet 3 is still offline',
      beforeReconnectSummary.status === 200 && beforeReconnectSummary.body.completedCount === 0,
    );

    // Tablet 3 reconnects -> BR-41 uploads delayed attempt 201 Created and returns to Kiosk Standby!
    const uploadPromise = kiosk3.page.waitForResponse(
      (r) =>
        /^\/api\/v1\/attempts\/[a-f0-9-]+$/.test(new URL(r.url()).pathname) &&
        r.request().method() === 'PUT',
      { timeout: 15000 },
    );
    await kiosk3.context.setOffline(false);
    const delayedUpload = await uploadPromise;
    h.check(
      'BR-41 delayed offline attempt uploads 201 Created after Teacher force-release',
      delayedUpload.status() === 201,
    );
    await expect(
      kiosk3.page.getByRole('heading', { name: 'Tablet 3 · Ready for your teacher', exact: true }),
    ).toBeVisible({ timeout: 10000 });

    const afterReconnectSummary = await h.call(`/api/v1/students/${student3.id}/summary`);
    h.check(
      'PostgreSQL confirmed Student 3 completedCount=1 & rewardCount=1 with zero data loss',
      afterReconnectSummary.status === 200 &&
        afterReconnectSummary.body.completedCount === 1 &&
        afterReconnectSummary.body.rewardCount === 1,
    );

    // 7. Tablet Standby rotation for Student #4 + Unpair instant 401 session revocation
    h.step('standby_rotation_student4_and_unpair_401_revocation');
    await card3.getByRole('button', { name: 'Assign student', exact: true }).click();
    const rotDialog = teacherPage.getByRole('dialog');
    await expect(rotDialog).toBeVisible();
    const student4Select = rotDialog.getByLabel(`Tablet for ${student4.alias}`, { exact: true });
    await expect(student4Select).toBeEnabled({ timeout: 5000 });
    await student4Select.selectOption(tablet3.classroomDeviceId);
    await rotDialog.getByRole('button', { name: 'Send to tablet', exact: true }).click();
    await expect(
      kiosk3.page.getByRole('heading', { name: 'Your activities', exact: true }),
    ).toBeVisible({ timeout: 15000 });
    await expect(kiosk3.page).toHaveURL(h.options.browserOrigin + '/learn');
    await rotDialog
      .getByRole('button', { name: /^(Done|Close)$/ })
      .last()
      .click();

    // Unpair Tablet 3 -> instant 401 session revocation
    await card3.getByRole('button', { name: 'Unpair Tablet 3', exact: true }).click();
    await teacherPage
      .getByRole('dialog', { name: 'Unpair Tablet 3?' })
      .getByRole('button', { name: 'Unpair tablet', exact: true })
      .click();
    await expect(card3).toHaveCount(0, { timeout: 5000 });
    await expect(kiosk3.page).toHaveURL(h.options.browserOrigin + '/pair', { timeout: 5000 });

    const revokedState = await kiosk3.call('/api/v1/kiosk/state');
    const revokedSession = await kiosk3.call('/api/v1/auth/session');
    h.check(
      'Unpaired Kiosk immediately receives 401 on /kiosk/state and ANONYMOUS on /auth/session',
      revokedState.status === 401 &&
        revokedSession.status === 200 &&
        revokedSession.body.mode === 'ANONYMOUS',
    );

    // Graceful release on Tablet 1 & Tablet 2 to verify online release_requested -> release-ack
    h.step('graceful_release_and_cleanup');
    await teacherPage
      .getByTestId(`classroom-device-card-${tablet1.classroomDeviceId}`)
      .getByRole('button', { name: 'End & release', exact: true })
      .click();
    await expect(
      kiosk1.page.getByRole('heading', { name: 'Tablet 1 · Ready for your teacher', exact: true }),
    ).toBeVisible({ timeout: 8000 });

    h.result.classroom = {
      pair1LatencyMs,
      attemptMirrorMs,
      wrongSyncMs,
      help1SyncMs,
      help2SyncMs,
      correctSyncMs,
      helpStripMs,
      ackSyncMs,
      br41UploadStatus: delayedUpload.status(),
      unpairedKioskStateStatus: revokedState.status,
    };
  } finally {
    await unpairTrackedDevices(h, createdDeviceIds);
    for (const k of kiosks) {
      await k.close().catch(() => undefined);
    }
  }

  await signOut(h);
}
