import { afterAll, beforeAll, expect, it } from 'vitest';
import { setupServer } from 'msw/node';
import { createHandlers } from './handlers';
import golden from '../../../contracts/examples/golden-attempts.json';
import invalid from '../../../contracts/examples/invalid-attempts.json';

const server = setupServer(...createHandlers('http://evidence.test'));
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());

const contextId = golden.preconditions.contextId;
let teacherToken = '';
let kioskToken = '';
let studentId = '';
let classroomDeviceId = '';

async function callAs(
  client: 'teacher' | 'kiosk',
  path: string,
  method = 'GET',
  body?: unknown,
  etag?: string,
) {
  const token = client === 'teacher' ? teacherToken : kioskToken;
  return fetch('http://evidence.test/api/v1' + path, {
    method,
    headers: {
      'X-PPDK-MOCK-CLIENT': client,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { 'X-CSRF-TOKEN': token } : {}),
      ...(etag ? { 'If-Match': etag } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

beforeAll(async () => {
  teacherToken = (await (await callAs('teacher', '/auth/csrf')).json()).token;
  await callAs('teacher', '/auth/login', 'POST', {
    username: 'golden-teacher',
    password: '[REDACTED]',
  });
  teacherToken = (await (await callAs('teacher', '/auth/csrf')).json()).token;

  const student = await (
    await callAs('teacher', '/students', 'POST', {
      alias: 'Golden learner',
      avatarKey: 'AVATAR_1',
      settings: golden.preconditions.settings,
    })
  ).json();
  studentId = student.id;

  await callAs(
    'teacher',
    `/students/${studentId}/plan`,
    'PUT',
    {
      entries: golden.preconditions.activityKeys.map(([activityId, activityVersion]) => ({
        activityId,
        activityVersion,
      })),
    },
    '"0"',
  );

  const pairing = await (
    await callAs('teacher', '/classroom/pairing-tokens', 'POST', {
      suggestedLabel: 'Golden Tablet',
    })
  ).json();

  kioskToken = (await (await callAs('kiosk', '/auth/csrf')).json()).token;
  const paired = await (
    await callAs('kiosk', '/kiosk/pair', 'POST', {
      code: pairing.shortCode,
      deviceId: golden.preconditions.deviceId,
    })
  ).json();
  expect(paired.mode).toBe('KIOSK');
  classroomDeviceId = paired.classroomDeviceId;
  kioskToken = (await (await callAs('kiosk', '/auth/csrf')).json()).token;

  const assigned = await (
    await callAs('teacher', `/classroom/devices/${classroomDeviceId}/assign`, 'POST', {
      studentId,
      contextId,
    })
  ).json();
  expect(assigned.context.status).toBe('PREPARED');

  const activated = await callAs('kiosk', `/kiosk/contexts/${contextId}/activate`, 'POST', {
    bundleDigest: assigned.context.bundleDigest,
  });
  expect(activated.status).toBe(200);
});

for (const vector of golden.cases)
  it(`${vector.id}: recomputes ${vector.title} from frozen evidence`, async () => {
    const response = await callAs(
      'kiosk',
      '/attempts/' + vector.request.attemptId,
      'PUT',
      vector.request,
    );
    expect(response.status).toBe(201);
    const receipt = await response.json();
    expect(receipt).toMatchObject({
      state: vector.expected.state,
      counts: vector.expected.counts,
      rewardKind: vector.expected.rewardKind,
      replayed: false,
    });
  });

for (const vector of invalid.cases)
  it(`${vector.id}: rejects invalid evidence without recording it`, async () => {
    const response = await callAs(
      'kiosk',
      '/attempts/' + vector.request.attemptId,
      'PUT',
      vector.request,
    );
    expect(response.status).toBe(422);
  });

it('replays the exact receipt ten times, blocks teacher login on KIOSK, and summarizes records', async () => {
  const vector = golden.cases[1];
  let original: unknown;
  for (let i = 0; i < 10; i++) {
    const response = await callAs(
      'kiosk',
      '/attempts/' + vector.request.attemptId,
      'PUT',
      vector.request,
    );
    expect(response.status).toBe(200);
    const receipt = await response.json();
    expect(receipt.replayed).toBe(true);
    original ??= receipt;
    expect(receipt).toEqual(original);
  }
  expect(
    (
      await callAs('kiosk', '/attempts/' + vector.request.attemptId, 'PUT', {
        ...vector.request,
        activeMs: 5001,
      })
    ).status,
  ).toBe(409);

  // KIOSK session cannot directly sign in as a teacher without unpairing first (BR-32)
  expect(
    (
      await callAs('kiosk', '/auth/login', 'POST', {
        username: 'another-teacher',
        password: '[REDACTED]',
      })
    ).status,
  ).toBe(403);

  // Non-owning teacher credentials cannot unpair KIOSK tablet and do not revoke KIOSK session
  const otherTeacher = await callAs('kiosk', '/kiosk/unpair-self', 'POST', {
    username: 'another-teacher',
    password: '[REDACTED]',
  });
  expect(otherTeacher.status).toBe(401);
  expect((await otherTeacher.json()).code).toBe('INVALID_CREDENTIALS');
  expect(await (await callAs('kiosk', '/auth/session')).json()).toMatchObject({
    mode: 'KIOSK',
    contextId,
  });

  const summary = await (await callAs('teacher', `/students/${studentId}/summary`)).json();
  expect(summary.completedCount).toBe(3);
  expect(summary.finishedWithSkipsCount).toBe(1);
  expect(summary.endedEarlyCount).toBe(3);
  expect(summary.rewardCount).toBe(3);
  expect(summary.adultAssistance).toBe('UNKNOWN');
  const page = await (
    await callAs('teacher', `/students/${studentId}/attempts?page=99&pageSize=20`)
  ).json();
  expect(page.total).toBe(7);
  expect(page.items).toEqual([]);
  const detail = await (
    await callAs('teacher', '/attempts/' + golden.cases[0].request.attemptId)
  ).json();
  expect(detail.items.map((item: { outcome: string }) => item.outcome)).toEqual(
    golden.cases[0].expected.itemOutcomes,
  );
});

for (const reason of ['STOPPED', 'FINISHED'])
  it(`accepts clock rollback for valid ${reason} evidence without changing receipt semantics`, async () => {
    const vector = golden.cases.find((entry) => entry.request.endReason === reason)!;
    const request = {
      ...structuredClone(vector.request),
      attemptId: crypto.randomUUID(),
      startedAt: '2026-10-27T10:00:00Z',
      endedAt: '2026-10-27T09:00:00Z',
    };
    const response = await callAs('kiosk', '/attempts/' + request.attemptId, 'PUT', request);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      state: vector.expected.state,
      counts: vector.expected.counts,
      rewardKind: vector.expected.rewardKind,
      replayed: false,
    });
    const invalidTime = { ...request, attemptId: crypto.randomUUID(), activeMs: -1 };
    expect(
      (await callAs('kiosk', '/attempts/' + invalidTime.attemptId, 'PUT', invalidTime)).status,
    ).toBe(422);
  });
