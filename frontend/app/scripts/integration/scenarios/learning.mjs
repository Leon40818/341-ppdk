import { createStudent, setPlan, signOut } from './teacher.mjs';
import { guardedRoute, evidenceFingerprint } from '../live-harness.mjs';

export async function prepareHandover(
  h,
  { corruptResource = true, loseActivationAck = false } = {},
) {
  const { page, expect, result } = h;
  h.step('real_resources_readiness_and_handover');
  await page.getByRole('link', { name: 'Prepare learning', exact: true }).click();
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
  if (corruptResource) await page.context().route(resource, corrupt);
  const [prepared] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/v1/learning-contexts' &&
        response.request().method() === 'POST',
    ),
    page.getByRole('button', { name: 'Prepare learning', exact: true }).click(),
  ]);
  const info = await prepared.json();
  h.check(
    'Real provider prepared a stable Context',
    prepared.status() === 201 && info.contextId && info.status === 'PREPARED',
  );
  result.synthetic.contextId = info.contextId;
  if (corruptResource) {
    await expect(page.getByText('Not ready yet', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry checks', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start learning', exact: true })).toHaveCount(0);
    h.check(
      'Observed consumer-injected corrupt bytes block readiness',
      corrupted > 0,
      'Browser fault injection only; provider resource is separately verified valid.',
    );
    await page.context().unroute(resource, corrupt);
    await page.getByRole('button', { name: 'Retry checks', exact: true }).click();
  }
  await expect(page.getByRole('button', { name: 'Start learning', exact: true })).toBeEnabled();
  const bundle = await h.call('/api/v1/learning-contexts/' + info.contextId + '/bundle');
  h.check(
    'Bundle read uses the original frozen Context',
    bundle.status === 200 && bundle.body.contextId === info.contextId,
  );
  const activatePath = '/api/v1/learning-contexts/' + info.contextId + '/activate';
  let discarded = false;
  const loseAck = guardedRoute(h, async (route) => {
    const response = await route.fetch();
    h.check('Provider committed activation before ACK loss', response.status() === 200);
    discarded = true;
    await route.abort('failed');
  });
  if (loseActivationAck)
    await page.context().route(h.options.browserOrigin + activatePath, loseAck);
  await page.getByRole('button', { name: 'Start learning', exact: true }).click();
  if (loseActivationAck) {
    await expect(
      page.getByRole('button', { name: 'Check session status', exact: true }),
    ).toBeVisible();
    h.check('Actual committed activation acknowledgement was discarded', discarded);
    await page.context().unroute(h.options.browserOrigin + activatePath, loseAck);
    await page.getByRole('button', { name: 'Check session status', exact: true }).click();
  }
  await expect(page.getByRole('heading', { name: 'Your activities', exact: true })).toBeVisible();
  const session = await h.call('/api/v1/auth/session');
  h.check(
    'Real activation downgrades to the same bound learner Context',
    session.status === 200 &&
      session.body.mode === 'LEARNER' &&
      session.body.contextId === info.contextId,
  );
  const denied = await h.call('/api/v1/students');
  h.check('Real learner cannot use teacher student list', denied.status === 403);
  return bundle.body;
}

async function beginPractice(h, activity) {
  h.step('actual_ui_engine_' + activity.type);
  const startButton = h.page.getByRole('button', {
    name: /^(Start activity|Next activity)$/,
  });
  await startButton.first().click();
  await h.expect(h.page).toHaveURL(/\/learn\/attempt\//);
  await h.expect(h.page.getByText('Saved on this device', { exact: true })).toBeVisible();
  return new URL(h.page.url()).pathname.split('/').at(-1);
}

async function advanceItem(h, isLast) {
  const label = isLast ? 'Finish activity' : 'Continue';
  const next = h.page.getByRole('button', { name: label, exact: true });
  await h.expect(next).toBeEnabled();
  await next.click();
}

async function selectAnswer(h, item, id) {
  const label = item.choices.find((choice) => choice.id === id).label;
  await h.page.getByRole('button', { name: label, exact: true }).click();
}

async function finishPractice(h, id, title, confirmed = true) {
  await h.expect(h.page.getByRole('heading', { name: title, exact: true })).toBeVisible();
  if (confirmed) {
    await h.expect(h.page.getByText('Confirmed with service', { exact: true })).toBeVisible();
  } else {
    await h.expect(h.page.getByText('Saved on this device', { exact: true })).toBeVisible();
  }
  h.result.synthetic.attemptIds ??= [];
  h.result.synthetic.attemptIds.push(id);
}

export async function completedSelect(h, activity, confirmed = true) {
  const id = await beginPractice(h, activity);
  for (const [index, item] of activity.items.entries()) {
    if (index === 1) {
      await selectAnswer(
        h,
        item,
        item.choices.find((choice) => choice.id !== item.correctChoiceId).id,
      );
      await h.expect(h.page.getByText('Try again', { exact: true })).toBeVisible();
    }
    if (index === 2) await h.page.getByRole('button', { name: 'Help', exact: true }).click();
    await selectAnswer(h, item, item.correctChoiceId);
    await advanceItem(h, index === activity.items.length - 1);
  }
  await finishPractice(h, id, 'Activity completed', confirmed);
}

async function orderWithDemoAndSkip(h, activity) {
  const id = await beginPractice(h, activity);
  const first = activity.items[0];
  for (const cardId of first.correctOrder) {
    const card = first.cards.find((candidate) => candidate.id === cardId);
    await h.page
      .getByRole('button', { name: `Add ${card.label} to the next step`, exact: true })
      .click();
  }
  await h.page.getByRole('button', { name: 'Check', exact: true }).click();
  await advanceItem(h, false);
  await h.page.getByRole('button', { name: 'Help', exact: true }).click();
  await h.page.getByRole('button', { name: 'More help', exact: true }).click();
  await h.page.getByRole('button', { name: 'Done with example', exact: true }).click();
  await advanceItem(h, false);
  await h.page.getByRole('button', { name: 'Skip this question', exact: true }).click();
  await finishPractice(h, id, 'Finished with skips');
}

async function stoppedSelect(h, activity) {
  const id = await beginPractice(h, activity);
  const item = activity.items[0];
  await selectAnswer(h, item, item.choices.find((choice) => choice.id !== item.correctChoiceId).id);
  await h.page.getByRole('button', { name: 'Break', exact: true }).click();
  await h.page.getByRole('button', { name: 'Stop this activity', exact: true }).click();
  await h.page.getByRole('button', { name: 'Stop activity', exact: true }).click();
  await finishPractice(h, id, 'Activity stopped');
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

export async function verifyTeacherInAdultHelp(h, user = 'a') {
  const fs = await import('node:fs');
  const path = await import('node:path');
  h.step('adult_help_verify_teacher_' + user);
  const ask = h.page.getByRole('button', { name: /^Ask teacher(?: to finish)?$/ });
  if (await ask.count()) {
    await ask.first().click();
    await h.expect(h.page).toHaveURL(/\/learn\/teacher$/);
  }
  const disclosure = h.page.locator('details.adult-verify-disclosure');
  if ((await disclosure.count()) && (await disclosure.getAttribute('open')) === null) {
    await disclosure
      .locator('summary', { hasText: 'Verify as teacher to end session or manage settings' })
      .click();
  }
  await h.page.getByLabel('Username', { exact: true }).fill(`demo-${user}`);
  const control = h.page.getByLabel('Password', { exact: true });
  await control.waitFor({ state: 'visible' });
  let password = JSON.parse(
    fs.readFileSync(
      path.join(h.options.backendRoot, '.verification/service/credentials.json'),
      'utf8',
    ),
  )[`PPDK_DEMO_PASSWORD_${user.toUpperCase()}`];
  if (typeof password !== 'string' || !password) throw new Error('Private input unavailable.');
  try {
    await control.fill(password);
  } finally {
    password = undefined;
  }
  await h.page.getByRole('button', { name: 'Verify teacher', exact: true }).click();
  await h
    .expect(h.page.getByRole('heading', { name: 'Continue or finish this session', exact: true }))
    .toBeVisible();
}

export async function closeFromAdultHelp(h, loseAck = false) {
  h.step('ui_close_original_known_context');
  const closeUrl =
    h.options.browserOrigin +
    '/api/v1/learning-contexts/' +
    h.result.synthetic.contextId +
    '/close';
  const discard = guardedRoute(h, async (route) => {
    const response = await route.fetch();
    h.check('Real provider closed Context before losing ACK', response.status() === 200);
    await route.abort('failed');
  });
  if (loseAck) await h.page.context().route(closeUrl, discard);
  await h.page.getByRole('button', { name: 'Finish session…', exact: true }).click();
  await h.page
    .getByRole('dialog')
    .getByRole('button', { name: 'Finish session', exact: true })
    .click();
  if (loseAck) {
    await h
      .expect(h.page.getByRole('heading', { name: 'Session closure not confirmed', exact: true }))
      .toBeVisible();
    await h.page.context().unroute(closeUrl, discard);
    await h.page.getByRole('button', { name: 'Check closure status', exact: true }).click();
  }
  await h.expect(h.page).toHaveURL(/\/progress\?sessionClosed=1$/);
  const closed = await h.call('/api/v1/learning-contexts/' + h.result.synthetic.contextId);
  h.check(
    'Known Context is actually CLOSED on the provider',
    closed.status === 200 && closed.body.status === 'CLOSED',
  );
}

export async function run(h) {
  await h.login();
  await createStudent(h, 'engines');
  await setPlan(h);
  const bundle = await prepareHandover(h);
  await completedSelect(
    h,
    bundle.activities.find((activity) => activity.id === 'object-recognition'),
  );
  await orderWithDemoAndSkip(
    h,
    bundle.activities.find((activity) => activity.id === 'daily-sequences'),
  );
  await stoppedSelect(
    h,
    bundle.activities.find((activity) => activity.id === 'quantity-one-five'),
  );
  await verifyTeacherInAdultHelp(h);
  await closeFromAdultHelp(h);
  await inspectReport(h);
  await signOut(h);
}
