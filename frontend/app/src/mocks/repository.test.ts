import { afterAll, beforeAll, expect, it } from 'vitest';
import { setupServer } from 'msw/node';
import { createHandlers, setOperationFault } from './handlers';
import { MOCK_REGISTRATION_KEY } from './repository';
import { MOCK_CLASSROOM_CHANNEL, type MockClassroomBroadcast } from '../api/sse';

const server = setupServer(...createHandlers('http://stateful.test'));
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());

const base = 'http://stateful.test/api/v1';
const settings = {
  optionCount: 2,
  soundEnabled: false,
  celebrationEnabled: false,
  rewardKind: 'LEAF',
};

const csrfs = new Map<string, string>();

async function callAs(client: string, path: string, method = 'GET', body?: unknown, etag?: string) {
  const csrf = csrfs.get(client) ?? '';
  return fetch(base + path, {
    method,
    headers: {
      'X-PPDK-MOCK-CLIENT': client,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(csrf ? { 'X-CSRF-TOKEN': csrf } : {}),
      ...(etag ? { 'If-Match': etag } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function refreshClientCsrf(client: string) {
  const token = (await (await callAs(client, '/auth/csrf')).json()).token as string;
  csrfs.set(client, token);
  return token;
}

async function loginAs(client: string, username: string) {
  await refreshClientCsrf(client);
  const response = await callAs(client, '/auth/login', 'POST', {
    username,
    password: 'virtual-password',
  });
  expect(response.status).toBe(200);
  await refreshClientCsrf(client);
  return response.json();
}

async function pairClient(
  teacherClient: string,
  kioskClient: string,
  deviceId = crypto.randomUUID(),
  label?: string,
) {
  const issuedRes = await callAs(teacherClient, '/classroom/pairing-tokens', 'POST', {
    ...(label ? { suggestedLabel: label } : {}),
  });
  expect(issuedRes.status).toBe(201);
  const issued = await issuedRes.json();
  expect(issued.shortCode).toMatch(/^[A-Z2-9]{3}-[A-Z2-9]{3}$/);

  await refreshClientCsrf(kioskClient);
  const pairRes = await callAs(kioskClient, '/kiosk/pair', 'POST', {
    code: issued.shortCode.replace('-', '').toLowerCase(),
    deviceId,
    ...(label ? { label } : {}),
  });
  expect(pairRes.status).toBe(200);
  const session = await pairRes.json();
  expect(session.mode).toBe('KIOSK');
  await refreshClientCsrf(kioskClient);
  return { issued, session, deviceId };
}

it('writes, rereads, rejects stale versions, and isolates teacher ownership', async () => {
  const first = await loginAs('teacher-a', 'teacher-one');
  const created = await callAs('teacher-a', '/students', 'POST', {
    alias: 'A new learner',
    avatarKey: 'AVATAR_2',
    settings,
  });
  expect(created.status).toBe(201);
  const student = await created.json();
  expect(student.alias).toBe('A new learner');
  expect(student.ownerTeacherId).toBe(first.teacherId);
  const read = await callAs('teacher-a', '/students/' + student.id);
  expect(await read.json()).toEqual(student);
  expect(read.headers.get('ETag')).toBe('"1"');
  const changed = await callAs(
    'teacher-a',
    '/students/' + student.id,
    'PATCH',
    { alias: 'Kept after reload' },
    '"1"',
  );
  expect(changed.status).toBe(200);
  const stale = await callAs(
    'teacher-a',
    '/students/' + student.id,
    'PATCH',
    { alias: 'Must not overwrite' },
    '"1"',
  );
  expect(stale.status).toBe(412);
  expect((await (await callAs('teacher-a', '/students/' + student.id)).json()).alias).toBe(
    'Kept after reload',
  );
  await loginAs('teacher-b', 'teacher-two');
  expect((await callAs('teacher-b', '/students/' + student.id)).status).toBe(404);
  expect((await (await callAs('teacher-b', '/students')).json()).items).not.toContainEqual(
    expect.objectContaining({ id: student.id }),
  );
});

it('keeps virtual version zero and rejects duplicate activities without mutating the plan', async () => {
  await loginAs('teacher-plan', 'teacher-one');
  const student = await (
    await callAs('teacher-plan', '/students', 'POST', {
      alias: 'Plan learner',
      avatarKey: 'AVATAR_1',
      settings,
    })
  ).json();
  const path = '/students/' + student.id + '/plan';
  const empty = await callAs('teacher-plan', path);
  expect(await empty.json()).toMatchObject({
    version: 0,
    planId: null,
    revisionId: null,
    entries: [],
  });
  const entry = { activityId: 'object-recognition', activityVersion: 1 };
  expect(
    (await callAs('teacher-plan', path, 'PUT', { entries: [entry, entry] }, '"0"')).status,
  ).toBe(422);
  expect((await (await callAs('teacher-plan', path)).json()).version).toBe(0);
  expect((await callAs('teacher-plan', path, 'PUT', { entries: [entry] }, '"0"')).status).toBe(200);
  expect((await (await callAs('teacher-plan', path)).json()).entries).toEqual([entry]);
});

it('Classroom v2: pairs tablets, dispatches idempotently, enforces BR-38 stale auto-clear, BR-41 delayed upload across force-release, and BroadcastChannel parity', async () => {
  const broadcasts: MockClassroomBroadcast[] = [];
  const receiver =
    typeof BroadcastChannel !== 'undefined'
      ? new BroadcastChannel(MOCK_CLASSROOM_CHANNEL)
      : undefined;
  const onMsg = (ev: MessageEvent<MockClassroomBroadcast>) => broadcasts.push(ev.data);
  receiver?.addEventListener('message', onMsg);

  try {
    await loginAs('t-v2', 'teacher-v2');
    const student = await (
      await callAs('t-v2', '/students', 'POST', {
        alias: 'Demo Kiosk Learner',
        avatarKey: 'AVATAR_1',
        settings,
      })
    ).json();

    const { session: kiosk1, deviceId: dev1Id } = await pairClient(
      't-v2',
      'k-v2-1',
      crypto.randomUUID(),
      'Tablet Alpha',
    );
    const { session: kiosk2 } = await pairClient(
      't-v2',
      'k-v2-2',
      crypto.randomUUID(),
      'Tablet Beta',
    );

    // 0-entry plan -> 409 EMPTY_LEARNING_PLAN
    const emptyAssign = await callAs(
      't-v2',
      `/classroom/devices/${kiosk1.classroomDeviceId}/assign`,
      'POST',
      { studentId: student.id, contextId: crypto.randomUUID() },
    );
    expect(emptyAssign.status).toBe(409);
    expect((await emptyAssign.json()).code).toBe('EMPTY_LEARNING_PLAN');

    // Save plan
    await callAs(
      't-v2',
      `/students/${student.id}/plan`,
      'PUT',
      { entries: [{ activityId: 'object-recognition', activityVersion: 1 }] },
      '"0"',
    );

    // Assign student to Tablet Alpha (idempotent replay with same contextId -> 200)
    const staleCtxId = crypto.randomUUID();
    const firstAssign = await callAs(
      't-v2',
      `/classroom/devices/${kiosk1.classroomDeviceId}/assign`,
      'POST',
      { studentId: student.id, contextId: staleCtxId },
    );
    expect(firstAssign.status).toBe(201);
    const firstAssignedBody = await firstAssign.json();
    expect(firstAssignedBody.replayed).toBe(false);

    const replayAssign = await callAs(
      't-v2',
      `/classroom/devices/${kiosk1.classroomDeviceId}/assign`,
      'POST',
      { studentId: student.id, contextId: staleCtxId },
    );
    expect(replayAssign.status).toBe(200);
    expect((await replayAssign.json()).replayed).toBe(true);

    // Assigning the same student to Tablet Beta returns 409 ACTIVE_CONTEXT_EXISTS with extensions.activeDeviceLabel
    const dupStudentAssign = await callAs(
      't-v2',
      `/classroom/devices/${kiosk2.classroomDeviceId}/assign`,
      'POST',
      { studentId: student.id, contextId: crypto.randomUUID() },
    );
    expect(dupStudentAssign.status).toBe(409);
    const dupProblem = await dupStudentAssign.json();
    expect(dupProblem.code).toBe('ACTIVE_CONTEXT_EXISTS');
    expect(dupProblem.extensions).toMatchObject({ activeDeviceLabel: 'Tablet Alpha' });

    // Edit student profile BEFORE Kiosk activates -> BR-38 409 CONTEXT_STALE auto-closes PREPARED & returns tablet to Standby!
    await callAs('t-v2', `/students/${student.id}`, 'PATCH', { alias: 'Demo Updated' }, '"1"');
    const staleActivate = await callAs('k-v2-1', `/kiosk/contexts/${staleCtxId}/activate`, 'POST', {
      bundleDigest: firstAssignedBody.context.bundleDigest,
    });
    expect(staleActivate.status).toBe(409);
    expect((await staleActivate.json()).code).toBe('CONTEXT_STALE');
    const standbyAfterStale = await (await callAs('k-v2-1', '/kiosk/state')).json();
    expect(standbyAfterStale.contextId).toBeNull();

    // Fresh dispatch & activation
    const activeCtxId = crypto.randomUUID();
    const freshAssign = await (
      await callAs('t-v2', `/classroom/devices/${kiosk1.classroomDeviceId}/assign`, 'POST', {
        studentId: student.id,
        contextId: activeCtxId,
      })
    ).json();
    const bundle = await (
      await callAs('k-v2-1', `/learning-contexts/${activeCtxId}/bundle`)
    ).json();
    expect(bundle.student.alias).toBe('Demo Updated');

    // Attempt before activation -> 403 CONTEXT_NOT_ACTIVATED
    const earlyAttemptId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const makeEnvelope = (attemptId: string, deviceId: string) => ({
      attemptId,
      contextId: activeCtxId,
      activityId: 'object-recognition',
      activityVersion: 1,
      payloadVersion: 1,
      deviceId,
      startedAt: nowIso,
      endedAt: nowIso,
      activeMs: 1200,
      endReason: 'STOPPED',
      items: bundle.activities[0].items.map((item: { id: string }, index: number) => ({
        itemId: item.id,
        visited: index === 0,
        activeMs: index === 0 ? 1200 : 0,
        events: [],
      })),
    });
    expect(
      (
        await callAs(
          'k-v2-1',
          `/attempts/${earlyAttemptId}`,
          'PUT',
          makeEnvelope(earlyAttemptId, dev1Id),
        )
      ).status,
    ).toBe(403);

    const activated = await callAs('k-v2-1', `/kiosk/contexts/${activeCtxId}/activate`, 'POST', {
      bundleDigest: freshAssign.context.bundleDigest,
    });
    expect(activated.status).toBe(200);

    // cancel-assign on ACTIVE context -> 409 DEVICE_BUSY
    expect(
      (await callAs('t-v2', `/classroom/devices/${kiosk1.classroomDeviceId}/cancel-assign`, 'POST'))
        .status,
    ).toBe(409);

    // Live telemetry + Snapshot + Ask teacher + Acknowledge + Cancel
    const liveRes = await callAs('k-v2-1', '/kiosk/live-state', 'PUT', {
      screen: 'ATTEMPT',
      contextId: activeCtxId,
      activityId: 'object-recognition',
      activityVersion: 1,
      attemptId: earlyAttemptId,
      itemIndex: 0,
      itemCount: bundle.activities[0].items.length,
      displaySeed: 'seed-1',
      stage: {
        selectedChoiceId: null,
        orderedChoiceIds: ['a', 'b'],
        helpStep: 0,
        hinted: false,
        demonstrated: false,
        terminal: false,
        feedbackKind: 'NONE',
        blockReason: 'NONE',
        soundEnabled: false,
        paused: false,
      },
      lastInteractionAt: nowIso,
    });
    expect(liveRes.status).toBe(200);

    const helpRes = await callAs('k-v2-1', '/kiosk/help-request', 'POST', {
      reason: 'learner_button',
    });
    expect(helpRes.status).toBe(200);
    const helpCreated = await helpRes.json();
    expect(helpCreated.status).toBe('OPEN');
    expect(helpCreated.studentResumedAt).toBeNull();

    const ackRes = await callAs(
      't-v2',
      `/classroom/help-requests/${helpCreated.helpRequestId}/acknowledge`,
      'POST',
    );
    expect(ackRes.status).toBe(200);
    expect((await ackRes.json()).status).toBe('ACKNOWLEDGED');

    const snapshot = await (
      await callAs('t-v2', `/classroom/devices/${kiosk1.classroomDeviceId}/snapshot`)
    ).json();
    expect(snapshot.liveState.screen).toBe('ATTEMPT');
    expect(snapshot.openHelpRequest.status).toBe('ACKNOWLEDGED');
    expect(snapshot.openHelpRequest.studentResumedAt).toBeNull();
    expect(snapshot.bundle.contextId).toBe(activeCtxId);

    // V10 UX2-03: Student Continue learning stamps studentResumedAt without revoking teacher visibility
    expect((await callAs('k-v2-1', '/kiosk/help-request/cancel', 'POST')).status).toBe(204);
    const snapshotResumed = await (
      await callAs('t-v2', `/classroom/devices/${kiosk1.classroomDeviceId}/snapshot`)
    ).json();
    expect(snapshotResumed.openHelpRequest.helpRequestId).toBe(helpCreated.helpRequestId);
    expect(snapshotResumed.openHelpRequest.status).toBe('ACKNOWLEDGED');
    expect(snapshotResumed.openHelpRequest.studentResumedAt).toBeTruthy();

    // Student reopens help -> clears studentResumedAt and resets to OPEN
    const reopened = await (
      await callAs('k-v2-1', '/kiosk/help-request', 'POST', { reason: 'attempt_pause' })
    ).json();
    expect(reopened.helpRequestId).toBe(helpCreated.helpRequestId);
    expect(reopened.status).toBe('OPEN');
    expect(reopened.reason).toBe('attempt_pause');
    expect(reopened.studentResumedAt).toBeNull();

    // Escalate to first-class session_stopped -> overwrites cleanly
    const stopped = await (
      await callAs('k-v2-1', '/kiosk/help-request', 'POST', { reason: 'session_stopped' })
    ).json();
    expect(stopped.helpRequestId).toBe(helpCreated.helpRequestId);
    expect(stopped.status).toBe('OPEN');
    expect(stopped.reason).toBe('session_stopped');
    expect(stopped.studentResumedAt).toBeNull();

    // Teacher force-releases Tablet Alpha -> context CLOSED & tablet on Standby,
    // AND BR-41 STILL permits Tablet Alpha to upload its delayed offline attempt!
    const forceRel = await callAs(
      't-v2',
      `/classroom/devices/${kiosk1.classroomDeviceId}/release`,
      'POST',
      { force: true },
    );
    expect(forceRel.status).toBe(200);
    expect((await forceRel.json()).currentContext).toBeNull();

    const delayedAttemptId = crypto.randomUUID();
    const delayedUpload = await callAs(
      'k-v2-1',
      `/attempts/${delayedAttemptId}`,
      'PUT',
      makeEnvelope(delayedAttemptId, dev1Id),
    );
    expect(delayedUpload.status).toBe(201);

    // Rename with If-Match optimistic concurrency
    const currentDevices = await (await callAs('t-v2', '/classroom/devices')).json();
    const alpha = currentDevices.devices.find(
      (d: { classroomDeviceId: string }) => d.classroomDeviceId === kiosk1.classroomDeviceId,
    );
    const renamed = await callAs(
      't-v2',
      `/classroom/devices/${kiosk1.classroomDeviceId}`,
      'PATCH',
      { label: 'Tablet Front Row' },
      `"${alpha.version}"`,
    );
    expect(renamed.status).toBe(200);
    expect(renamed.headers.get('ETag')).toBe(`"${alpha.version + 1}"`);

    // Unpair revokes Kiosk session immediately (BR-31 / BR-42)
    expect(
      (await callAs('t-v2', `/classroom/devices/${kiosk2.classroomDeviceId}`, 'DELETE')).status,
    ).toBe(204);
    expect(await (await callAs('k-v2-2', '/auth/session')).json()).toEqual({ mode: 'ANONYMOUS' });
    expect((await callAs('k-v2-2', '/kiosk/state')).status).toBe(401);

    if (receiver) {
      // Allow BroadcastChannel microtask delivery
      await new Promise((r) => setTimeout(r, 20));
      expect(broadcasts.some((b) => b.event.eventType === 'device_paired')).toBe(true);
      expect(broadcasts.some((b) => b.event.eventType === 'device_live_state')).toBe(true);
      expect(broadcasts.some((b) => b.event.eventType === 'help_requested')).toBe(true);
    }
  } finally {
    receiver?.removeEventListener('message', onMsg);
    receiver?.close();
  }
});

it('enforces ROLE_KIOSK privilege containment (BR-32), 10-device cap, and non-oracle unpair-self', async () => {
  await loginAs('t-cap', 'teacher-cap');
  await loginAs('t-other', 'teacher-other');

  const pairedClients: { client: string; classroomDeviceId: string }[] = [];
  for (let i = 1; i <= 10; i++) {
    const client = `k-cap-${i}`;
    const { session } = await pairClient('t-cap', client);
    pairedClients.push({ client, classroomDeviceId: session.classroomDeviceId });
  }

  // 11th pairing token rejected with 409 DEVICE_LIMIT_REACHED
  const eleventh = await callAs('t-cap', '/classroom/pairing-tokens', 'POST', {});
  expect(eleventh.status).toBe(409);
  expect((await eleventh.json()).code).toBe('DEVICE_LIMIT_REACHED');

  // KIOSK cannot call teacher routes (403 ROLE_FORBIDDEN)
  const k1 = pairedClients[0].client;
  expect((await callAs(k1, '/students')).status).toBe(403);
  expect((await callAs(k1, '/classroom/devices')).status).toBe(403);
  expect((await callAs(k1, '/classroom/events')).status).toBe(403);

  // Cross-teacher device access returns 404 RESOURCE_NOT_FOUND (BR-35)
  expect(
    (await callAs('t-other', `/classroom/devices/${pairedClients[0].classroomDeviceId}/snapshot`))
      .status,
  ).toBe(404);

  // Wrong or cross-teacher unpair-self returns 401 INVALID_CREDENTIALS without revoking KIOSK
  const crossUnpair = await callAs(k1, '/kiosk/unpair-self', 'POST', {
    username: 'teacher-other',
    password: 'virtual-password',
  });
  expect(crossUnpair.status).toBe(401);
  expect((await (await callAs(k1, '/auth/session')).json()).mode).toBe('KIOSK');

  // Owning teacher unpair-self succeeds (204) and transitions tablet to ANONYMOUS
  const okUnpair = await callAs(k1, '/kiosk/unpair-self', 'POST', {
    username: 'teacher-cap',
    password: 'virtual-password',
  });
  expect(okUnpair.status).toBe(204);
  expect(await (await callAs(k1, '/auth/session')).json()).toEqual({ mode: 'ANONYMOUS' });
});

it('ADR-0002: enforces registerTeacher secrets/uniqueness/rate-limits and computes planned-session Summary + /contexts history', async () => {
  await refreshClientCsrf('t-reg');

  const badSecret = await callAs('t-reg', '/auth/register', 'POST', {
    registrationKey: 'wrong-key',
    username: 'cikgu-aisyah',
    password: 'valid-password-123',
    displayName: 'Cikgu Aisyah',
  });
  expect(badSecret.status).toBe(403);
  expect((await badSecret.json()).code).toBe('INVALID_REGISTRATION_SECRET');

  setOperationFault('registerTeacher', '429');
  const limited = await callAs('t-reg', '/auth/register', 'POST', {
    registrationKey: MOCK_REGISTRATION_KEY,
    username: 'cikgu-aisyah',
    password: 'valid-password-123',
    displayName: 'Cikgu Aisyah',
  });
  expect(limited.status).toBe(429);
  expect(limited.headers.get('Retry-After')).toBe('60');
  expect((await limited.json()).code).toBe('RATE_LIMITED');

  const registered = await callAs('t-reg', '/auth/register', 'POST', {
    registrationKey: MOCK_REGISTRATION_KEY,
    username: 'Cikgu-Aisyah',
    password: 'valid-password-123',
    displayName: 'Cikgu Aisyah',
  });
  expect(registered.status).toBe(201);
  expect(await registered.json()).toMatchObject({
    mode: 'TEACHER',
    username: 'cikgu-aisyah',
    displayName: 'Cikgu Aisyah',
  });
  await refreshClientCsrf('t-reg');

  const duplicate = await callAs('t-reg', '/auth/register', 'POST', {
    registrationKey: MOCK_REGISTRATION_KEY,
    username: 'cikgu-aisyah',
    password: 'valid-password-123',
    displayName: 'Duplicate Name',
  });
  expect(duplicate.status).toBe(409);
  expect((await duplicate.json()).code).toBe('USERNAME_TAKEN');

  // Verify 5-pack bilingual catalog & retired legacy activity read-only compatibility
  const catalog = await (await callAs('t-reg', '/activities')).json();
  expect(catalog.items).toHaveLength(5);
  const catalogMs = await (await callAs('t-reg', '/activities?locale=ms')).json();
  expect(catalogMs.items).toHaveLength(5);
  expect((await callAs('t-reg', '/activities?locale=fr')).status).toBe(422);
  expect((await callAs('t-reg', '/activities/asas-komunikasi-ms/versions/1')).status).toBe(200);

  const student = await (
    await callAs('t-reg', '/students', 'POST', {
      alias: 'Demo BM Session',
      avatarKey: 'AVATAR_2',
      settings: {
        optionCount: 3,
        soundEnabled: true,
        celebrationEnabled: false,
        rewardKind: 'STAR',
        language: 'ms',
      },
    })
  ).json();
  expect(
    (
      await callAs(
        't-reg',
        `/students/${student.id}/plan`,
        'PUT',
        { entries: [{ activityId: 'asas-komunikasi-ms', activityVersion: 1 }] },
        '"0"',
      )
    ).status,
  ).toBe(422);
  await callAs(
    't-reg',
    `/students/${student.id}/plan`,
    'PUT',
    {
      entries: [
        { activityId: 'object-recognition', activityVersion: 1 },
        { activityId: 'quantity-one-five', activityVersion: 1 },
        { activityId: 'daily-sequences', activityVersion: 1 },
      ],
    },
    '"0"',
  );

  const { session: kiosk, deviceId } = await pairClient('t-reg', 'k-reg-bm');
  const contextId = crypto.randomUUID();
  const assigned = await (
    await callAs('t-reg', `/classroom/devices/${kiosk.classroomDeviceId}/assign`, 'POST', {
      studentId: student.id,
      contextId,
    })
  ).json();

  const bundle = await (await callAs('k-reg-bm', `/learning-contexts/${contextId}/bundle`)).json();
  expect(bundle.settings.language).toBe('ms');
  expect(bundle.activities[0].locale).toBe('ms');
  expect(bundle.activities[0].items[0].instructionAudioUrl).toContain('-ms.wav');

  expect(
    (
      await callAs('k-reg-bm', `/kiosk/contexts/${contextId}/activate`, 'POST', {
        bundleDigest: assigned.context.bundleDigest,
      })
    ).status,
  ).toBe(200);

  // Registering during KIOSK mode -> 403 ROLE_FORBIDDEN without revoking KIOSK session
  const kioskReg = await callAs('k-reg-bm', '/auth/register', 'POST', {
    registrationKey: MOCK_REGISTRATION_KEY,
    username: 'blocked-during-kiosk',
    password: 'valid-password-123',
    displayName: 'Blocked Teacher',
  });
  expect(kioskReg.status).toBe(403);
  expect((await kioskReg.json()).code).toBe('ROLE_FORBIDDEN');

  // Submit 1 completed attempt for slot 1 (object-recognition)
  const attemptId = crypto.randomUUID();
  const putRes = await callAs('k-reg-bm', `/attempts/${attemptId}`, 'PUT', {
    attemptId,
    contextId,
    activityId: 'object-recognition',
    activityVersion: 1,
    payloadVersion: 1,
    deviceId,
    startedAt: '2026-12-06T10:00:00.000Z',
    endedAt: '2026-12-06T10:01:00.000Z',
    activeMs: 5000,
    endReason: 'FINISHED',
    items: bundle.activities[0].items.map((item: { id: string; correctChoiceId: string }) => ({
      itemId: item.id,
      visited: true,
      activeMs: 1000,
      events: [
        {
          seq: 1,
          kind: 'ANSWER',
          answer: { type: 'SELECT_ONE', selectedChoiceId: item.correctChoiceId },
        },
      ],
    })),
  });
  expect(putRes.status).toBe(201);

  const activeContexts = await (await callAs('t-reg', `/students/${student.id}/contexts`)).json();
  expect(activeContexts.total).toBe(1);
  expect(activeContexts.items[0]).toMatchObject({
    contextId,
    status: 'ACTIVE',
    language: 'ms',
    plannedActivityCount: 3,
    completedActivityCount: 1,
    unstartedActivityCount: 2,
  });

  // Graceful release -> Kiosk release-ack closes session -> Summary reflects 1 of 3 planned (0.333333)
  expect(
    (
      await callAs('t-reg', `/classroom/devices/${kiosk.classroomDeviceId}/release`, 'POST', {
        force: false,
      })
    ).status,
  ).toBe(200);
  expect((await (await callAs('k-reg-bm', '/kiosk/state')).json()).releaseRequested).toBe(true);
  expect((await callAs('k-reg-bm', '/kiosk/release-ack', 'POST')).status).toBe(200);

  const summary = await (await callAs('t-reg', `/students/${student.id}/summary`)).json();
  expect(summary).toMatchObject({
    completedCount: 1,
    plannedActivityCount: 3,
    completedActivityCount: 1,
    unstartedActivityCount: 2,
    sessionCompletionRate: 0.333333,
    completionRate: 0.333333,
  });
});
