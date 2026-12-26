import { createStudent, setPlan, signOut } from './teacher.mjs';
import { guardedRoute, evidenceFingerprint } from '../live-harness.mjs';

export async function pairAndDispatchKiosk(
  h,
  { corruptResource = true, loseActivationAck = false, tabletLabel = 'Live Tablet' } = {},
) {
  const { page: teacherPage, expect, result } = h;
  h.step('real_kiosk_pair_resources_and_dispatch');

  // Ensure leftover test tablets never hit the 10-device cap
  const existing = await h.call('/api/v1/classroom/devices');
  if (existing.status === 200 && existing.body.devices.length >= 9) {
    for (const d of existing.body.devices) {
      await h.call(`/api/v1/classroom/devices/${d.classroomDeviceId}`, { method: 'DELETE' });
    }
  }

  // 1. Pair isolated Kiosk BrowserContext via Classroom QR URL
  await teacherPage.goto(h.options.browserOrigin + '/teacher/classroom');
  await teacherPage.getByRole('button', { name: 'Pair a tablet', exact: true }).first().click();
  const pairDialog = teacherPage.getByRole('dialog', { name: 'Pair a student tablet' });
  await expect(pairDialog.locator('.classroom-pair-url')).toBeVisible();
  const pairUrl = (await pairDialog.locator('.classroom-pair-url').innerText()).trim();

  const kiosk = await h.openKioskContext();
  await kiosk.page.goto(pairUrl);
  await kiosk.page.getByLabel('Tablet name (optional)', { exact: true }).fill(tabletLabel);
  await kiosk.page.getByRole('button', { name: 'Pair this tablet', exact: true }).click();
  await expect(kiosk.page).toHaveURL(h.options.browserOrigin + '/learn');
  await expect(
    kiosk.page.getByRole('heading', {
      name: `${tabletLabel} · Ready for your teacher`,
      exact: true,
    }),
  ).toBeVisible();
  await expect(pairDialog.getByText('Tablet paired!', { exact: true })).toBeVisible({
    timeout: 4000,
  });
  await pairDialog.getByRole('button', { name: 'Done', exact: true }).click();

  const kioskSessionInitial = await kiosk.call('/api/v1/auth/session');
  const classroomDeviceId = kioskSessionInitial.body.classroomDeviceId;
  h.check(
    'Paired Kiosk holds least-privilege KIOSK session',
    kioskSessionInitial.status === 200 &&
      kioskSessionInitial.body.mode === 'KIOSK' &&
      Boolean(classroomDeviceId),
  );
  result.synthetic.classroomDeviceId = classroomDeviceId;

  // Optional resource-corruption & activation-ACK fault injection on Kiosk context
  const resource = new URL('/content/object-recognition/v1/bag-c1.svg', h.options.browserOrigin)
    .href;
  let corrupted = 0;
  const corrupt = async (route) => {
    corrupted++;
    await route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg"/>',
    });
  };
  if (corruptResource) await kiosk.context.route(resource, corrupt);

  let discarded = false;
  let activateRouteUrl = '';
  const loseAck = guardedRoute(h, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch();
    h.check('Provider committed Kiosk activation before ACK loss', response.status() === 200);
    discarded = true;
    await route.abort('failed');
  });
  if (loseActivationAck) {
    activateRouteUrl = h.options.browserOrigin + '/api/v1/kiosk/contexts/*/activate';
    await kiosk.context.route(activateRouteUrl, loseAck);
  }

  // 2. Teacher dispatches student from StudentProfile -> Assign to tablet
  await teacherPage.goto(
    h.options.browserOrigin + '/teacher/students/' + result.synthetic.studentId,
  );
  await teacherPage.getByRole('button', { name: 'Assign to tablet', exact: true }).click();
  const assignDialog = teacherPage.getByRole('dialog');
  await expect(assignDialog).toBeVisible();
  await expect(assignDialog.locator('select').first()).toBeEnabled({ timeout: 5000 });
  await assignDialog
    .getByLabel(`Tablet for ${result.synthetic.studentAlias}`, { exact: true })
    .selectOption(classroomDeviceId);
  const [assignedRes] = await Promise.all([
    teacherPage.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        new URL(r.url()).pathname === `/api/v1/classroom/devices/${classroomDeviceId}/assign`,
    ),
    assignDialog.getByRole('button', { name: 'Send to tablet', exact: true }).click(),
  ]);
  const assignBody = await assignedRes.json();
  const info = assignBody.context;
  h.check(
    'Real provider prepared a stable Classroom Context',
    assignedRes.status() === 201 && info.contextId && info.status === 'PREPARED',
  );
  result.synthetic.contextId = info.contextId;

  if (corruptResource) {
    await expect(
      kiosk.page.getByRole('heading', { name: 'Ask your teacher for help', exact: true }),
    ).toBeVisible({ timeout: 15000 });
    await expect(
      kiosk.page.getByRole('button', { name: 'Check again', exact: true }),
    ).toBeVisible();
    await expect(
      kiosk.page.getByRole('heading', { name: 'Your activities', exact: true }),
    ).toHaveCount(0);
    h.check(
      'Observed consumer-injected corrupt bytes block Kiosk readiness',
      corrupted > 0,
      'Browser fault injection only; provider resource is separately verified valid.',
    );
    await kiosk.context.unroute(resource, corrupt);
    await kiosk.page.getByRole('button', { name: 'Check again', exact: true }).click();
  }

  if (loseActivationAck) {
    await expect(
      kiosk.page.getByRole('heading', { name: 'Ask your teacher for help', exact: true }),
    ).toBeVisible({ timeout: 15000 });
    h.check('Actual committed Kiosk activation acknowledgement was discarded', discarded);
    await kiosk.context.unroute(activateRouteUrl, loseAck);
    await kiosk.page.getByRole('button', { name: 'Check again', exact: true }).click();
  }

  await expect(
    kiosk.page.getByRole('heading', { name: /^(Your activities|Aktiviti anda)$/ }),
  ).toBeVisible({ timeout: 15000 });

  const session = await kiosk.call('/api/v1/auth/session');
  h.check(
    'Real Kiosk activation binds the tablet to the dispatched Context',
    session.status === 200 &&
      session.body.mode === 'KIOSK' &&
      session.body.contextId === info.contextId,
  );
  const denied = await kiosk.call('/api/v1/students');
  h.check('Real Kiosk cannot use teacher student list', denied.status === 403);
  const bundle = await kiosk.call('/api/v1/learning-contexts/' + info.contextId + '/bundle');
  h.check(
    'Bundle read uses the original frozen Context',
    bundle.status === 200 && bundle.body.contextId === info.contextId,
  );

  await assignDialog.getByRole('button', { name: 'Done', exact: true }).click();
  return { bundle: bundle.body, kiosk, classroomDeviceId, contextId: info.contextId };
}

export async function releaseAndUnpairKiosk(h, kiosk, classroomDeviceId, { force = false } = {}) {
  h.step('ui_release_kiosk_context_and_verify_closed');
  await h.page.goto(h.options.browserOrigin + '/teacher/classroom');
  const card = h.page.getByTestId(`classroom-device-card-${classroomDeviceId}`);
  await h.expect(card).toBeVisible();
  if (force) {
    await h.call(`/api/v1/classroom/devices/${classroomDeviceId}/release`, {
      method: 'POST',
      body: { force: true },
    });
  } else {
    await card.getByRole('button', { name: 'End & release', exact: true }).click();
    await h
      .expect(kiosk.page.getByRole('heading', { name: /Ready for your teacher$/ }))
      .toBeVisible({ timeout: 12000 });
  }
  const closed = await h.call('/api/v1/learning-contexts/' + h.result.synthetic.contextId);
  h.check(
    'Known Context is actually CLOSED on the provider after Classroom release',
    closed.status === 200 && closed.body.status === 'CLOSED',
  );
  await h
    .call(`/api/v1/classroom/devices/${classroomDeviceId}`, { method: 'DELETE' })
    .catch(() => undefined);
}

async function beginPractice(h, page, activity) {
  h.step('actual_ui_engine_' + activity.type);
  const startButton = page.getByRole('button', {
    name: /^(Start activity|Next activity)$/,
  });
  await startButton.first().click();
  await h.expect(page).toHaveURL(/\/learn\/attempt\//);
  await h.expect(page.getByText('Saved on this device', { exact: true })).toBeVisible();
  return new URL(page.url()).pathname.split('/').at(-1);
}

async function advanceItem(h, page, isLast) {
  const label = isLast ? 'Finish activity' : 'Continue';
  const next = page.getByRole('button', { name: label, exact: true });
  await h.expect(next).toBeEnabled();
  await next.click();
}

async function selectAnswer(page, item, id) {
  const label = item.choices.find((choice) => choice.id === id).label;
  await page.getByRole('button', { name: label, exact: true }).click();
}

async function finishPractice(h, page, id, title, confirmed = true) {
  await h.expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
  if (confirmed) {
    await h.expect(page.getByText('Confirmed with service', { exact: true })).toBeVisible();
  } else {
    await h.expect(page.getByText('Saved on this device', { exact: true })).toBeVisible();
  }
  h.result.synthetic.attemptIds ??= [];
  h.result.synthetic.attemptIds.push(id);
}

export async function completedSelect(h, activity, confirmed = true, targetPage = h.page) {
  const id = await beginPractice(h, targetPage, activity);
  for (const [index, item] of activity.items.entries()) {
    if (index === 1) {
      await selectAnswer(
        targetPage,
        item,
        item.choices.find((choice) => choice.id !== item.correctChoiceId).id,
      );
      await h.expect(targetPage.getByText('Try again', { exact: true })).toBeVisible();
    }
    if (index === 2) await targetPage.getByRole('button', { name: 'Help', exact: true }).click();
    await selectAnswer(targetPage, item, item.correctChoiceId);
    await advanceItem(h, targetPage, index === activity.items.length - 1);
  }
  await finishPractice(h, targetPage, id, 'Activity completed', confirmed);
}

async function orderWithDemoAndSkip(h, targetPage, activity) {
  const id = await beginPractice(h, targetPage, activity);
  const first = activity.items[0];
  for (const cardId of first.correctOrder) {
    const card = first.cards.find((candidate) => candidate.id === cardId);
    await targetPage
      .getByRole('button', { name: `Add ${card.label} to the next step`, exact: true })
      .click();
  }
  await targetPage.getByRole('button', { name: 'Check', exact: true }).click();
  await advanceItem(h, targetPage, false);
  await targetPage.getByRole('button', { name: 'Help', exact: true }).click();
  await targetPage.getByRole('button', { name: 'More help', exact: true }).click();
  await targetPage.getByRole('button', { name: 'Done with example', exact: true }).click();
  await advanceItem(h, targetPage, false);
  await targetPage.getByRole('button', { name: 'Skip this question', exact: true }).click();
  await finishPractice(h, targetPage, id, 'Finished with skips');
}

async function stoppedSelect(h, targetPage, activity) {
  const id = await beginPractice(h, targetPage, activity);
  const item = activity.items[0];
  await selectAnswer(
    targetPage,
    item,
    item.choices.find((choice) => choice.id !== item.correctChoiceId).id,
  );
  await targetPage.getByRole('button', { name: 'Break', exact: true }).click();
  const stopDialog = targetPage.getByRole('dialog');
  await h.expect(stopDialog).toBeVisible();
  await stopDialog.getByRole('button', { name: 'Stop practice', exact: true }).click();
  await stopDialog.getByRole('button', { name: 'Stop practice', exact: true }).click();
  await finishPractice(h, targetPage, id, 'Practice stopped');
}

export async function inspectReport(h) {
  const { page, expect, result } = h;
  h.step('ui_confirmed_report_and_original_detail');
  await page.goto(h.options.browserOrigin + '/teacher/students/' + result.synthetic.studentId);
  await page
    .getByRole('navigation', { name: 'Student workspace' })
    .getByRole('link', { name: 'Progress', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Progress', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Quick view\b/ })).toHaveCount(3);
  const base = '/api/v1/students/' + result.synthetic.studentId;
  const summary = await h.call(base + '/summary');
  const attempts = await h.call(base + '/attempts?page=0&pageSize=50');
  h.check(
    'Actual report has all three terminal states and one eligible reward',
    summary.status === 200 &&
      summary.body.completedCount === 1 &&
      summary.body.finishedWithSkipsCount === 1 &&
      summary.body.endedEarlyCount === 1 &&
      summary.body.rewardCount === 1 &&
      attempts.body.total === 3,
  );
  h.check(
    'Unknowns remain explicit in the real report',
    summary.body.adultAssistance === 'UNKNOWN' && summary.body.otherDeviceSyncState === 'UNKNOWN',
  );
  const details = [];
  for (const id of result.synthetic.attemptIds) {
    const detail = await h.call('/api/v1/attempts/' + id);
    h.check(
      'Real owned attempt detail matches the original Context',
      detail.status === 200 && detail.body.context.contextId === result.synthetic.contextId,
    );
    h.check(
      'Stored original evidence matches the submitted UI envelope',
      evidenceFingerprint(detail.body.evidence) === h.witnessFor(id)?.fingerprint,
    );
    details.push(detail.body);
  }
  const outcomes = [
    ...new Set(details.flatMap((detail) => detail.items.map((item) => item.outcome))),
  ].sort();
  h.check(
    'Actual UI evidence persisted all seven item classifications',
    outcomes.join(',') ===
      [
        'correct_first',
        'correct_after_retry',
        'correct_with_hint',
        'assisted_demo',
        'skipped',
        'unfinished',
        'unattempted',
      ]
        .sort()
        .join(','),
  );
  result.business = {
    summary: summary.body,
    attempts: attempts.body,
    details: details.map((detail) => ({
      attemptId: detail.receipt.attemptId,
      state: detail.receipt.state,
      counts: detail.receipt.counts,
      rewardKind: detail.receipt.rewardKind,
      occurredAt: detail.occurredAt,
      receivedAt: detail.receipt.receivedAt,
      outcomes: detail.items.map((item) => ({ itemId: item.itemId, outcome: item.outcome })),
    })),
  };
  await page
    .getByRole('button', { name: /^Quick view\b/ })
    .first()
    .click();
  await page
    .getByRole('dialog')
    .getByRole('link', { name: 'Open full detail', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Practice detail', exact: true })).toBeVisible();
  await expect(page.getByText('Completed', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Confirmed', { exact: true }).first()).toBeVisible();
}

export async function run(h) {
  await h.login();
  await createStudent(h, 'engines');
  await setPlan(h);
  let kiosk;
  let classroomDeviceId;
  try {
    const dispatched = await pairAndDispatchKiosk(h, {
      corruptResource: true,
      tabletLabel: 'Engines Tablet',
    });
    kiosk = dispatched.kiosk;
    classroomDeviceId = dispatched.classroomDeviceId;
    const { bundle } = dispatched;
    await completedSelect(
      h,
      bundle.activities.find((activity) => activity.id === 'object-recognition'),
      true,
      kiosk.page,
    );
    await orderWithDemoAndSkip(
      h,
      kiosk.page,
      bundle.activities.find((activity) => activity.id === 'daily-sequences'),
    );
    await stoppedSelect(
      h,
      kiosk.page,
      bundle.activities.find((activity) => activity.id === 'quantity-one-five'),
    );
    await releaseAndUnpairKiosk(h, kiosk, classroomDeviceId);
    classroomDeviceId = undefined;
  } finally {
    if (classroomDeviceId) {
      await h
        .call(`/api/v1/classroom/devices/${classroomDeviceId}`, { method: 'DELETE' })
        .catch(() => undefined);
    }
    if (kiosk) await kiosk.close().catch(() => undefined);
  }
  await inspectReport(h);
  await signOut(h);
}
