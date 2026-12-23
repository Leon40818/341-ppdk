import { randomUUID } from 'node:crypto';
import { hash, guardedRoute, evidenceFingerprint } from '../live-harness.mjs';
import { createStudent, setPlan, signOut } from './teacher.mjs';
import { pairAndDispatchKiosk, completedSelect, releaseAndUnpairKiosk } from './learning.mjs';

async function replayOriginal(h, kiosk, rawBody, originalReceipt) {
  h.step('ten_actual_identical_replays_and_changed_body_conflict');
  const original = JSON.parse(rawBody);
  const route = '/api/v1/attempts/' + original.attemptId;
  const replays = [];
  for (let index = 0; index < 10; index++) {
    const replay = await kiosk.call(route, { method: 'PUT', rawBody });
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
  const conflict = await kiosk.call(route, { method: 'PUT', body: changed });
  h.check('Real changed body conflicts on the original attempt ID', conflict.status === 409);
  const invalidId = randomUUID();
  const invalid = await kiosk.call('/api/v1/attempts/' + invalidId, {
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
  let kiosk;
  let classroomDeviceId;
  let rawBody;
  let receipt;
  try {
    const dispatched = await pairAndDispatchKiosk(h, {
      corruptResource: false,
      loseActivationAck: true,
      tabletLabel: 'Recovery Tablet',
    });
    kiosk = dispatched.kiosk;
    classroomDeviceId = dispatched.classroomDeviceId;
    const { bundle } = dispatched;

    const target = h.options.browserOrigin + '/api/v1/attempts/*';
    let discarded = 0;
    h.result.recoveryTransport = [];
    const lostAck = guardedRoute(h, async (route) => {
      if (route.request().method() !== 'PUT') return route.continue();
      if (!receipt) {
        const candidateBody = route.request().postData();
        const response = await route.fetch();
        const body = await response.json();
        h.result.recoveryTransport.push({ status: response.status(), code: body.code ?? null });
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
    await kiosk.context.route(target, lostAck);
    await completedSelect(h, bundle.activities[0], false, kiosk.page);
    await h.expect.poll(() => Boolean(receipt && discarded > 0)).toBe(true);
    h.check(
      'Unconfirmed UI result retained a committed original upload',
      discarded > 0 && rawBody && receipt,
    );
    await kiosk.context.unroute(target, lostAck);

    await replayOriginal(h, kiosk, rawBody, receipt);

    const stillActive = await h.call('/api/v1/learning-contexts/' + h.result.synthetic.contextId);
    h.check(
      'Active Kiosk context remains ACTIVE prior to release',
      stillActive.body.status === 'ACTIVE',
    );
    await frozenSnapshot(h, bundle);

    // Graceful release flushes Kiosk queue (confirming the lost-ACK attempt cleanly) and closes Context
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
