import { afterAll, beforeAll, expect, it } from 'vitest';
import { setupServer } from 'msw/node';
import { createHandlers, setOperationFault } from './handlers';
import { MOCK_REGISTRATION_KEY } from './repository';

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
let csrf = '';
async function call(path: string, method = 'GET', body?: unknown, etag?: string) {
  return fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-TOKEN': csrf,
      ...(etag ? { 'If-Match': etag } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
async function login(username: string) {
  csrf = (await (await call('/auth/csrf')).json()).token;
  const response = await call('/auth/login', 'POST', { username, password: 'virtual-password' });
  expect(response.status).toBe(200);
  csrf = (await (await call('/auth/csrf')).json()).token;
  return response.json();
}

it('writes, rereads, rejects stale versions, and isolates teacher ownership', async () => {
  const first = await login('teacher-one');
  const created = await call('/students', 'POST', {
    alias: 'A new learner',
    avatarKey: 'AVATAR_2',
    settings,
  });
  expect(created.status).toBe(201);
  const student = await created.json();
  expect(student.alias).toBe('A new learner');
  expect(student.ownerTeacherId).toBe(first.teacherId);
  const read = await call('/students/' + student.id);
  expect(await read.json()).toEqual(student);
  expect(read.headers.get('ETag')).toBe('"1"');
  const changed = await call(
    '/students/' + student.id,
    'PATCH',
    { alias: 'Kept after reload' },
    '"1"',
  );
  expect(changed.status).toBe(200);
  const stale = await call(
    '/students/' + student.id,
    'PATCH',
    { alias: 'Must not overwrite' },
    '"1"',
  );
  expect(stale.status).toBe(412);
  expect((await (await call('/students/' + student.id)).json()).alias).toBe('Kept after reload');
  await login('teacher-two');
  expect((await call('/students/' + student.id)).status).toBe(404);
  expect((await (await call('/students')).json()).items).not.toContainEqual(
    expect.objectContaining({ id: student.id }),
  );
});

it('keeps virtual version zero and rejects duplicate activities without mutating the plan', async () => {
  await login('teacher-one');
  const student = await (
    await call('/students', 'POST', { alias: 'Plan learner', avatarKey: 'AVATAR_1', settings })
  ).json();
  const path = '/students/' + student.id + '/plan';
  const empty = await call(path);
  expect(await empty.json()).toMatchObject({
    version: 0,
    planId: null,
    revisionId: null,
    entries: [],
  });
  const entry = { activityId: 'object-recognition', activityVersion: 1 };
  expect((await call(path, 'PUT', { entries: [entry, entry] }, '"0"')).status).toBe(422);
  expect((await (await call(path)).json()).version).toBe(0);
  expect((await call(path, 'PUT', { entries: [entry] }, '"0"')).status).toBe(200);
  expect((await (await call(path)).json()).entries).toEqual([entry]);
});

it('replays a prepared context after profile changes and keeps its frozen snapshot', async () => {
  await login('teacher-one');
  const student = await (
    await call('/students', 'POST', { alias: 'Frozen learner', avatarKey: 'AVATAR_1', settings })
  ).json();
  const plan = await (
    await call(
      `/students/${student.id}/plan`,
      'PUT',
      { entries: [{ activityId: 'object-recognition', activityVersion: 1 }] },
      '"0"',
    )
  ).json();
  const body = {
    contextId: crypto.randomUUID(),
    studentId: student.id,
    planRevisionId: plan.revisionId,
    expectedProfileVersion: 1,
    deviceId: crypto.randomUUID(),
  };
  const original = await (await call('/learning-contexts', 'POST', body)).json();
  await call('/students/' + student.id, 'PATCH', { alias: 'Changed profile' }, '"1"');
  const replay = await call('/learning-contexts', 'POST', body);
  expect(replay.status).toBe(200);
  expect(await replay.json()).toEqual(original);
  expect(
    (await (await call(`/learning-contexts/${body.contextId}/bundle`)).json()).student.alias,
  ).toBe('Frozen learner');
  expect(
    (
      await call(`/learning-contexts/${body.contextId}/activate`, 'POST', {
        bundleDigest: original.bundleDigest,
      })
    ).status,
  ).toBe(409);
  expect(
    (await call('/learning-contexts', 'POST', { ...body, expectedProfileVersion: 2 })).status,
  ).toBe(409);
});

it('matches real backend error codes and status semantics across all CR-01 paths', async () => {
  await login('teacher-cr01');
  const created = await (
    await call('/students', 'POST', { alias: 'CR01 learner', avatarKey: 'AVATAR_1', settings })
  ).json();

  // No-op PATCH is idempotent without incrementing version
  const noop = await call('/students/' + created.id, 'PATCH', { alias: 'CR01 learner' }, '"1"');
  expect(noop.status).toBe(200);
  expect((await noop.json()).version).toBe(1);

  // Unknown activity returns 404 ACTIVITY_NOT_FOUND in readActivity and replacePlan
  const missingAct = await call('/activities/no-such-activity/versions/1');
  expect(missingAct.status).toBe(404);
  expect((await missingAct.json()).code).toBe('ACTIVITY_NOT_FOUND');

  const badPlan = await call(
    `/students/${created.id}/plan`,
    'PUT',
    { entries: [{ activityId: 'no-such-activity', activityVersion: 1 }] },
    '"0"',
  );
  expect(badPlan.status).toBe(404);
  expect((await badPlan.json()).code).toBe('ACTIVITY_NOT_FOUND');

  // Prepare valid context and test CONTEXT_ID_CONFLICT + putAttempt 403 CONTEXT_NOT_ACTIVATED
  const plan = await (
    await call(
      `/students/${created.id}/plan`,
      'PUT',
      { entries: [{ activityId: 'object-recognition', activityVersion: 1 }] },
      '"0"',
    )
  ).json();
  const deviceId = crypto.randomUUID();
  const contextId = crypto.randomUUID();
  const prepBody = {
    contextId,
    studentId: created.id,
    planRevisionId: plan.revisionId,
    expectedProfileVersion: 1,
    deviceId,
  };
  const prep = await call('/learning-contexts', 'POST', prepBody);
  expect(prep.status).toBe(201);
  const info = await prep.json();

  const conflict = await call('/learning-contexts', 'POST', {
    ...prepBody,
    deviceId: crypto.randomUUID(),
  });
  expect(conflict.status).toBe(409);
  expect((await conflict.json()).code).toBe('CONTEXT_ID_CONFLICT');

  // putAttempt on prepared (not activated) context returns 403 CONTEXT_NOT_ACTIVATED
  const attemptId = crypto.randomUUID();
  const now = new Date().toISOString();
  const bundle = await (await call(`/learning-contexts/${contextId}/bundle`)).json();
  const envelope = {
    attemptId,
    contextId,
    activityId: 'object-recognition',
    activityVersion: 1,
    payloadVersion: 1,
    deviceId,
    startedAt: now,
    endedAt: now,
    activeMs: 0,
    endReason: 'STOPPED',
    items: bundle.activities[0].items.map((item: { id: string }, index: number) => ({
      itemId: item.id,
      visited: index === 0,
      activeMs: 0,
      events: [],
    })),
  };
  const notActive = await call(`/attempts/${attemptId}`, 'PUT', envelope);
  expect(notActive.status).toBe(403);
  expect((await notActive.json()).code).toBe('CONTEXT_NOT_ACTIVATED');

  // Activate context, then verify device mismatch -> 422 EVIDENCE_CONTEXT_MISMATCH
  const act = await call(`/learning-contexts/${contextId}/activate`, 'POST', {
    bundleDigest: info.bundleDigest,
  });
  expect(act.status).toBe(200);
  csrf = (await (await call('/auth/csrf')).json()).token;

  const wrongDevice = await call(`/attempts/${attemptId}`, 'PUT', {
    ...envelope,
    deviceId: crypto.randomUUID(),
  });
  expect(wrongDevice.status).toBe(422);
  expect((await wrongDevice.json()).code).toBe('EVIDENCE_CONTEXT_MISMATCH');

  // Teacher verifies, prepares a second context (allowed during prepare!), and activate rejects with 409 ACTIVE_CONTEXT_EXISTS
  const ts = await call(`/learning-contexts/${contextId}/teacher-session`, 'POST', {
    username: 'teacher-cr01',
    password: 'virtual-password',
  });
  expect(ts.status).toBe(200);
  csrf = (await (await call('/auth/csrf')).json()).token;

  const secondId = crypto.randomUUID();
  const secondPrep = await call('/learning-contexts', 'POST', { ...prepBody, contextId: secondId });
  expect(secondPrep.status).toBe(201);
  const secondInfo = await secondPrep.json();
  const secondAct = await call(`/learning-contexts/${secondId}/activate`, 'POST', {
    bundleDigest: secondInfo.bundleDigest,
  });
  expect(secondAct.status).toBe(409);
  expect((await secondAct.json()).code).toBe('ACTIVE_CONTEXT_EXISTS');

  // Close first context, verify archive & idempotent re-archive + 409 STUDENT_ARCHIVED on prepare
  expect((await call(`/learning-contexts/${contextId}/close`, 'POST')).status).toBe(200);
  const archived = await call('/students/' + created.id, 'PATCH', { archived: true }, '"1"');
  expect(archived.status).toBe(200);
  expect((await archived.json()).version).toBe(2);
  const reArchive = await call('/students/' + created.id, 'PATCH', { archived: true }, '"2"');
  expect(reArchive.status).toBe(200);
  expect((await reArchive.json()).version).toBe(2);
  const archivedPrep = await call('/learning-contexts', 'POST', {
    ...prepBody,
    contextId: crypto.randomUUID(),
    expectedProfileVersion: 2,
  });
  expect(archivedPrep.status).toBe(409);
  expect((await archivedPrep.json()).code).toBe('STUDENT_ARCHIVED');

  // Missing resource uses 404 RESOURCE_NOT_FOUND
  const missingStudent = await call('/students/' + crypto.randomUUID());
  expect(missingStudent.status).toBe(404);
  expect((await missingStudent.json()).code).toBe('RESOURCE_NOT_FOUND');
});

it('BE-04: teacher-session returns 404 on mismatched contextId and unified 401 INVALID_CREDENTIALS for invalid or cross-teacher credentials', async () => {
  // Seed another valid teacher account in the repository
  await login('other-teacher-be04');
  expect((await call('/auth/logout', 'POST')).status).toBe(204);
  csrf = (await (await call('/auth/csrf')).json()).token;

  // Sign in as owner teacher and verify 5-pack bilingual catalog (?locale=en|ms)
  await login('owner-teacher-be04');
  const catalog = await (await call('/activities')).json();
  expect(catalog.items).toHaveLength(5);
  expect(
    catalog.items.every(
      (a: { locale: string; availableLocales: string[] }) =>
        a.locale === 'en' && a.availableLocales.join(',') === 'en,ms',
    ),
  ).toBe(true);
  const catalogMs = await (await call('/activities?locale=ms')).json();
  expect(catalogMs.items).toHaveLength(5);
  expect(catalogMs.items.every((a: { locale: string }) => a.locale === 'ms')).toBe(true);
  expect((await call('/activities?locale=fr')).status).toBe(422);

  // Retired asas-komunikasi-ms@1 remains readable historically but rejected in replacePlan
  expect((await call('/activities/asas-komunikasi-ms/versions/1')).status).toBe(200);

  const student = await (
    await call('/students', 'POST', {
      alias: 'BE04 Learner',
      avatarKey: 'AVATAR_1',
      settings: {
        optionCount: 3,
        soundEnabled: false,
        celebrationEnabled: false,
        rewardKind: 'STAR',
        language: 'ms',
      },
    })
  ).json();
  expect(student.settings.language).toBe('ms');
  expect(
    (
      await call(
        `/students/${student.id}/plan`,
        'PUT',
        { entries: [{ activityId: 'asas-komunikasi-ms', activityVersion: 1 }] },
        '"0"',
      )
    ).status,
  ).toBe(422);
  const plan = await (
    await call(
      `/students/${student.id}/plan`,
      'PUT',
      { entries: [{ activityId: 'everyday-communication', activityVersion: 1 }] },
      '"0"',
    )
  ).json();
  const contextId = crypto.randomUUID();
  const info = await (
    await call('/learning-contexts', 'POST', {
      contextId,
      studentId: student.id,
      planRevisionId: plan.revisionId,
      expectedProfileVersion: student.version,
      deviceId: crypto.randomUUID(),
    })
  ).json();
  expect(
    (
      await call(`/learning-contexts/${contextId}/activate`, 'POST', {
        bundleDigest: info.bundleDigest,
      })
    ).status,
  ).toBe(200);
  csrf = (await (await call('/auth/csrf')).json()).token;

  // Missing / mismatched contextId returns 404 RESOURCE_NOT_FOUND
  const wrongCtx = await call(`/learning-contexts/${crypto.randomUUID()}/teacher-session`, 'POST', {
    username: 'owner-teacher-be04',
    password: 'virtual-password',
  });
  expect(wrongCtx.status).toBe(404);
  expect((await wrongCtx.json()).code).toBe('RESOURCE_NOT_FOUND');

  // Blank/invalid credentials return 401 INVALID_CREDENTIALS and keep LEARNER session intact
  const badCreds = await call(`/learning-contexts/${contextId}/teacher-session`, 'POST', {
    username: 'owner-teacher-be04',
    password: '   ',
  });
  expect(badCreds.status).toBe(401);
  expect((await badCreds.json()).code).toBe('INVALID_CREDENTIALS');
  expect(await (await call('/auth/session')).json()).toMatchObject({ mode: 'LEARNER', contextId });

  // Valid credentials belonging to another teacher ALSO return unified 401 INVALID_CREDENTIALS and keep LEARNER intact
  const crossTeacher = await call(`/learning-contexts/${contextId}/teacher-session`, 'POST', {
    username: 'other-teacher-be04',
    password: 'virtual-password',
  });
  expect(crossTeacher.status).toBe(401);
  expect((await crossTeacher.json()).code).toBe('INVALID_CREDENTIALS');
  expect(await (await call('/auth/session')).json()).toMatchObject({ mode: 'LEARNER', contextId });

  // Original owner teacher succeeds
  const ok = await call(`/learning-contexts/${contextId}/teacher-session`, 'POST', {
    username: 'owner-teacher-be04',
    password: 'virtual-password',
  });
  expect(ok.status).toBe(200);
  expect(await ok.json()).toMatchObject({
    mode: 'TEACHER',
    username: 'owner-teacher-be04',
  });
  csrf = (await (await call('/auth/csrf')).json()).token;
});

it('ADR-0002: enforces registerTeacher secrets/uniqueness/rate-limits and computes planned-session Summary + /contexts history', async () => {
  expect((await call('/auth/logout', 'POST')).status).toBe(204);
  csrf = (await (await call('/auth/csrf')).json()).token;

  // Invalid secret -> 403 INVALID_REGISTRATION_SECRET
  const badSecret = await call('/auth/register', 'POST', {
    registrationKey: 'wrong-key',
    username: 'cikgu-aisyah',
    password: 'valid-password-123',
    displayName: 'Cikgu Aisyah',
  });
  expect(badSecret.status).toBe(403);
  expect((await badSecret.json()).code).toBe('INVALID_REGISTRATION_SECRET');

  // Rate limit -> 429 RATE_LIMITED with Retry-After
  setOperationFault('registerTeacher', '429');
  const limited = await call('/auth/register', 'POST', {
    registrationKey: MOCK_REGISTRATION_KEY,
    username: 'cikgu-aisyah',
    password: 'valid-password-123',
    displayName: 'Cikgu Aisyah',
  });
  expect(limited.status).toBe(429);
  expect(limited.headers.get('Retry-After')).toBe('60');
  expect((await limited.json()).code).toBe('RATE_LIMITED');

  // Valid registration -> 201 Created SessionView with username & displayName
  const registered = await call('/auth/register', 'POST', {
    registrationKey: MOCK_REGISTRATION_KEY,
    username: 'Cikgu-Aisyah',
    password: 'valid-password-123',
    displayName: 'Cikgu Aisyah',
  });
  expect(registered.status).toBe(201);
  const regSession = await registered.json();
  expect(regSession).toMatchObject({
    mode: 'TEACHER',
    username: 'cikgu-aisyah',
    displayName: 'Cikgu Aisyah',
  });
  csrf = (await (await call('/auth/csrf')).json()).token;

  // Duplicate username -> 409 USERNAME_TAKEN
  const duplicate = await call('/auth/register', 'POST', {
    registrationKey: MOCK_REGISTRATION_KEY,
    username: 'cikgu-aisyah',
    password: 'valid-password-123',
    displayName: 'Duplicate Name',
  });
  expect(duplicate.status).toBe(409);
  expect((await duplicate.json()).code).toBe('USERNAME_TAKEN');

  // Create BM student, plan 3 activities, complete 1 of 3, close session, and verify Summary + /contexts
  const student = await (
    await call('/students', 'POST', {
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
  const plan = await (
    await call(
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
    )
  ).json();
  const deviceId = crypto.randomUUID();
  const contextId = crypto.randomUUID();
  const info = await (
    await call('/learning-contexts', 'POST', {
      contextId,
      studentId: student.id,
      planRevisionId: plan.revisionId,
      expectedProfileVersion: student.version,
      deviceId,
    })
  ).json();
  const bundle = await (await call(`/learning-contexts/${contextId}/bundle`)).json();
  expect(bundle.settings.language).toBe('ms');
  expect(bundle.activities[0].locale).toBe('ms');
  expect(bundle.activities[0].items[0].instructionAudioUrl).toContain('-ms.wav');

  expect(
    (
      await call(`/learning-contexts/${contextId}/activate`, 'POST', {
        bundleDigest: info.bundleDigest,
      })
    ).status,
  ).toBe(200);
  csrf = (await (await call('/auth/csrf')).json()).token;

  // Registering during LEARNER mode -> 403 ROLE_FORBIDDEN without revoking learner session
  const learnerReg = await call('/auth/register', 'POST', {
    registrationKey: MOCK_REGISTRATION_KEY,
    username: 'blocked-during-learner',
    password: 'valid-password-123',
    displayName: 'Blocked Teacher',
  });
  expect(learnerReg.status).toBe(403);
  expect((await learnerReg.json()).code).toBe('ROLE_FORBIDDEN');

  // Submit 1 completed attempt for slot 1 (object-recognition)
  const attemptId = crypto.randomUUID();
  const putRes = await call(`/attempts/${attemptId}`, 'PUT', {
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

  // Switch back to teacher and inspect ACTIVE context before closing
  expect(
    (
      await call(`/learning-contexts/${contextId}/teacher-session`, 'POST', {
        username: 'cikgu-aisyah',
        password: 'valid-password-123',
      })
    ).status,
  ).toBe(200);
  csrf = (await (await call('/auth/csrf')).json()).token;

  const activeContexts = await (await call(`/students/${student.id}/contexts`)).json();
  expect(activeContexts.total).toBe(1);
  expect(activeContexts.items[0]).toMatchObject({
    contextId,
    status: 'ACTIVE',
    language: 'ms',
    plannedActivityCount: 3,
    completedActivityCount: 1,
    unstartedActivityCount: 2,
  });
  expect(activeContexts.items[0].activities.map((a: { status: string }) => a.status)).toEqual([
    'completed',
    'unstarted',
    'unstarted',
  ]);
  expect(activeContexts.items[0].activities[0].attemptId).toBe(attemptId);

  // Close session -> Summary reflects 1 of 3 planned (0.333333) rather than 100%
  expect((await call(`/learning-contexts/${contextId}/close`, 'POST')).status).toBe(200);
  const summary = await (await call(`/students/${student.id}/summary`)).json();
  expect(summary).toMatchObject({
    completedCount: 1,
    plannedActivityCount: 3,
    completedActivityCount: 1,
    unstartedActivityCount: 2,
    sessionCompletionRate: 0.333333,
    completionRate: 0.333333,
  });

  const attemptsPage = await (await call(`/students/${student.id}/attempts`)).json();
  expect(attemptsPage.items[0].contextId).toBe(contextId);
});
