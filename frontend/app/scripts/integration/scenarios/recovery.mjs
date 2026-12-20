import { randomUUID } from 'node:crypto';
import { hash, guardedRoute, evidenceFingerprint } from '../live-harness.mjs';
import { createStudent, setPlan, signOut } from './teacher.mjs';
import {
  prepareHandover,
  completedSelect,
  closeFromAdultHelp,
  verifyTeacherInAdultHelp,
} from './learning.mjs';

async function replayOriginal(h, rawBody, originalReceipt) {
  h.step('ten_actual_identical_replays_and_changed_body_conflict');
  const original = JSON.parse(rawBody);
  const route = '/api/v1/attempts/' + original.attemptId;
  const replays = [];
  for (let index = 0; index < 10; index++) {
    const replay = await h.call(route, { method: 'PUT', rawBody });
    h.check(
      'Actual same-ID/body replay has one stable receipt',
      replay.status === 200 &&
        replay.body.replayed === true &&
        replay.body.receivedAt === originalReceipt.receivedAt &&
        JSON.stringify(replay.body.counts) === JSON.stringify(originalReceipt.counts) &&
        replay.body.rewardKind === originalReceipt.rewardKind,
    );
    replays.push({
      status: replay.status,
      replayed: replay.body.replayed,
      receivedAt: replay.body.receivedAt,
    });
  }
  const changed = {
    ...original,
    endedAt: new Date(Date.parse(original.endedAt) + 1).toISOString(),
  };
  const conflict = await h.call(route, { method: 'PUT', body: changed });
  h.check('Real changed body conflicts on the original attempt ID', conflict.status === 409);
  const invalidId = randomUUID();
  const invalid = await h.call('/api/v1/attempts/' + invalidId, {
    method: 'PUT',
    body: { ...original, attemptId: invalidId, activeMs: -1 },
  });
  h.check(
    'Real invalid new envelope is rejected without accepting a result',
    invalid.status === 422,
  );
  h.result.recovery = {
    originalBodySha256: hash(rawBody),
    originalReceipt,
    replays,
    changedBodyStatus: conflict.status,
    invalidBodyStatus: invalid.status,
    invalidAttemptId: invalidId,
  };
}

async function frozenSnapshot(h, originalBundle) {
  h.step('same_context_preserves_frozen_profile_after_current_profile_edit');
  const route = '/api/v1/students/' + h.result.synthetic.studentId;
  const current = await h.call(route);
  const updated = await h.call(route, {
    method: 'PATCH',
    etag: current.etag,
    body: { settings: { ...current.body.settings, optionCount: 2, rewardKind: 'LEAF' } },
  });
  h.check(
    'Teacher current support edit succeeds',
    updated.status === 200 && updated.body.settings.rewardKind === 'LEAF',
  );
  const frozen = await h.call(
    '/api/v1/learning-contexts/' + h.result.synthetic.contextId + '/bundle',
  );
  h.check(
    'Original Context bundle and digest remain unchanged',
    frozen.status === 200 &&
      frozen.body.bundleDigest === originalBundle.bundleDigest &&
      JSON.stringify(frozen.body.settings) === JSON.stringify(originalBundle.settings),
  );
}

export async function run(h) {
  await h.login();
  await createStudent(h, 'replay');
  await setPlan(h, ['Everyday objects']);
  const bundle = await prepareHandover(h, { corruptResource: false, loseActivationAck: true });
  const target = h.options.browserOrigin + '/api/v1/attempts/*';
  let rawBody;
  let receipt;
  let discarded = 0;
  h.result.recoveryTransport = [];
  const lostAck = guardedRoute(h, async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    if (!receipt) {
      const candidateBody = route.request().postData();
      const response = await route.fetch();
      const body = await response.json();
      h.result.recoveryTransport.push({ status: response.status(), code: body.code ?? null });
      // Forward genuine precommit rejection, including the client's one CSRF
      // refresh. Only an actual successful persistence response may lose its ACK.
      if (response.status() !== 201) {
        await route.fulfill({ response });
        return;
      }
      rawBody = candidateBody;
      receipt = body;
      h.check(
        'Real first upload commits before acknowledgement is discarded',
        response.status() === 201 && receipt.replayed === false,
      );
    }
    discarded++;
    await route.abort('failed');
  });
  await h.page.context().route(target, lostAck);
  await completedSelect(h, bundle.activities[0], false);
  await h.expect.poll(() => Boolean(receipt && discarded > 0)).toBe(true);
  h.check(
    'Unconfirmed UI result retained a committed original upload',
    discarded > 0 && rawBody && receipt,
  );
  await h.page.context().unroute(target, lostAck);
  await replayOriginal(h, rawBody, receipt);
  await verifyTeacherInAdultHelp(h);
  const stillActive = await h.call('/api/v1/learning-contexts/' + h.result.synthetic.contextId);
  h.check(
    'Teacher reauthentication did not implicitly close Context',
    stillActive.body.status === 'ACTIVE',
  );
  await frozenSnapshot(h, bundle);
  await closeFromAdultHelp(h, true);
  await h.page.goto(h.options.browserOrigin + '/teacher/sync');
  if (await h.page.getByRole('button', { name: 'Sync now', exact: true }).count()) {
    await h.page.getByRole('button', { name: 'Sync now', exact: true }).click();
  }
  await h.expect(h.page.getByRole('button', { name: 'Sent (1)', exact: true })).toBeVisible();
  const summary = await h.call('/api/v1/students/' + h.result.synthetic.studentId + '/summary');
  const detail = await h.call('/api/v1/attempts/' + receipt.attemptId);
  h.check(
    'Rejected changed body did not replace stored original evidence',
    evidenceFingerprint(detail.body.evidence) === evidenceFingerprint(JSON.parse(rawBody)),
  );
  h.check(
    'Ten replays and conflict leave one actual execution and one original STAR',
    summary.body.completedCount === 1 &&
      summary.body.rewardCount === 1 &&
      detail.body.receipt.rewardKind === 'STAR' &&
      detail.body.receipt.receivedAt === receipt.receivedAt,
  );
  h.result.business = {
    summary: summary.body,
    detail: {
      attemptId: receipt.attemptId,
      counts: detail.body.receipt.counts,
      rewardKind: detail.body.receipt.rewardKind,
      receivedAt: detail.body.receipt.receivedAt,
      items: detail.body.items,
    },
  };
  await signOut(h);
}
