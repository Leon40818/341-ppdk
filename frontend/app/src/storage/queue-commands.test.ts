import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fixtures from '../mocks/fixtures.json';
import cases from '../mocks/cases.json';
import type { DTO } from '../api/types';
import type { QueueEntry } from './database';

const stubs = vi.hoisted(() => ({
  allLocal: vi.fn(),
  isUnconfirmedQueueEntry: vi.fn((entry: QueueEntry) => entry.state !== 'synced'),
  ownedQueue: vi.fn(),
  readLocal: vi.fn(),
  saveLocal: vi.fn(),
  session: vi.fn(),
  putAttempt: vi.fn(),
  epoch: vi.fn(() => 0),
  transitioning: vi.fn(() => false),
}));
vi.mock('./database', () => stubs);
vi.mock('./realm', () => ({ realmName: (name: string) => name }));
vi.mock('../api/transport', () => ({ assertApiTransportReady: vi.fn() }));
vi.mock('../api/client', () => ({
  api: { session: stubs.session, putAttempt: stubs.putAttempt },
  currentSessionEpoch: stubs.epoch,
  isSessionTransitioning: stubs.transitioning,
  ApiError: class extends Error {
    constructor(
      public status = 500,
      public problem = { detail: 'Rejected' },
      public retryAfterMs?: number,
    ) {
      super(problem.detail);
    }
  },
}));
import { ApiError } from '../api/client';
import { pendingRowsForSession, retryOwnedQueue, syncQueue } from './queue-commands';

let row: QueueEntry;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: {
      request: async (_name: string, options: unknown, callback?: (lock: object) => unknown) =>
        callback ? callback({}) : (options as (lock: object) => unknown)({}),
    },
  });
  row = {
    ownerTeacherId: fixtures.readContext.ownerTeacherId,
    studentId: fixtures.putAttempt.studentId,
    alias: 'Synthetic learner',
    title: 'Practice',
    state: 'pending',
    retries: 0,
    retryAt: 0,
    envelope: cases.find((entry) => entry.operationId === 'putAttempt')!
      .request as DTO['AttemptEnvelope'],
  };
  stubs.ownedQueue.mockImplementation(async () => [row]);
  stubs.saveLocal.mockImplementation(async (_key: string, value: QueueEntry) => {
    row = value;
  });
  stubs.session.mockResolvedValue({
    mode: 'TEACHER',
    teacherId: row.ownerTeacherId,
    username: 'demo-a',
    displayName: 'Teacher Demo A',
    expiresAt: '2030-01-01T00:00:00Z',
  });
  stubs.epoch.mockReturnValue(0);
  stubs.transitioning.mockReturnValue(false);
});
afterEach(() => vi.unstubAllGlobals());

it('keeps a schema-valid wrong-student receipt retryable and confirms only the same frozen practice', async () => {
  const original = row.envelope;
  const receipt = {
    ...fixtures.putAttempt,
    attemptId: original.attemptId,
    contextId: original.contextId,
  };
  stubs.putAttempt.mockResolvedValueOnce({
    ...receipt,
    studentId: '00000000-0000-4000-8000-000000000099',
  });
  await syncQueue({
    mode: 'TEACHER',
    teacherId: row.ownerTeacherId,
    username: 'demo-a',
    displayName: 'Teacher Demo A',
    expiresAt: '2030-01-01T00:00:00Z',
  });
  expect(row.state).toBe('pending');
  expect(row.receipt).toBeUndefined();
  expect(row.error).toMatch(/does not match/);
  expect(row.envelope).toBe(original);
  stubs.putAttempt.mockResolvedValueOnce(receipt);
  await retryOwnedQueue({ ownerTeacherId: row.ownerTeacherId, resumeNeedsAuth: false });
  expect(row.state).toBe('synced');
  expect(row.receipt).toEqual(receipt);
  expect(stubs.putAttempt.mock.calls.map(([body]) => body)).toEqual([original, original]);
});

it.each([400, 404, 413, 422])(
  'marks permanent HTTP %i responses as invalid to stop infinite retries',
  async (status) => {
    stubs.putAttempt.mockRejectedValueOnce(
      new ApiError(status, { detail: 'Permanent error' } as never),
    );
    await syncQueue({
      mode: 'TEACHER',
      teacherId: row.ownerTeacherId,
      username: 'demo-a',
      displayName: 'Teacher Demo A',
      expiresAt: '2030-01-01T00:00:00Z',
    });
    expect(row.state).toBe('invalid');
  },
);

it('honors HTTP 429 Retry-After delay when backing off queue retries', async () => {
  const before = Date.now();
  stubs.putAttempt.mockRejectedValueOnce(
    new ApiError(429, { detail: 'Rate limited' } as never, 45_000),
  );
  await syncQueue({
    mode: 'TEACHER',
    teacherId: row.ownerTeacherId,
    username: 'demo-a',
    displayName: 'Teacher Demo A',
    expiresAt: '2030-01-01T00:00:00Z',
  });
  expect(row.state).toBe('pending');
  expect(row.retryAt).toBeGreaterThanOrEqual(before + 44_000);
});

it('keeps rows pending instead of needs_auth when a session transition interrupts in-flight upload', async () => {
  stubs.putAttempt.mockImplementationOnce(async () => {
    stubs.epoch.mockReturnValue(1);
    throw new ApiError(401, { detail: 'Signed out' } as never);
  });
  await syncQueue({
    mode: 'TEACHER',
    teacherId: row.ownerTeacherId,
    username: 'demo-a',
    displayName: 'Teacher Demo A',
    expiresAt: '2030-01-01T00:00:00Z',
  });
  expect(row.state).toBe('pending');
  expect(row.retries).toBe(0);
});

it('BR-41: KIOSK pendingRowsForSession and syncQueue drain queued attempts across force-released/rotated contexts matching ownerTeacherId + deviceId', async () => {
  const tabletDeviceId = row.envelope.deviceId;
  const releasedRow: QueueEntry = {
    ...structuredClone(row),
    envelope: {
      ...structuredClone(row.envelope),
      attemptId: '00000000-0000-4000-8000-000000000071',
      contextId: '00000000-0000-4000-8000-000000000061',
      deviceId: tabletDeviceId,
    },
  };
  const activeRow: QueueEntry = {
    ...structuredClone(row),
    envelope: {
      ...structuredClone(row.envelope),
      attemptId: '00000000-0000-4000-8000-000000000072',
      contextId: '00000000-0000-4000-8000-000000000062',
      deviceId: tabletDeviceId,
    },
  };
  const otherDeviceRow: QueueEntry = {
    ...structuredClone(row),
    envelope: {
      ...structuredClone(row.envelope),
      attemptId: '00000000-0000-4000-8000-000000000073',
      contextId: '00000000-0000-4000-8000-000000000063',
      deviceId: '00000000-0000-4000-8000-000000000099',
    },
  };

  stubs.ownedQueue.mockImplementation(async () => [releasedRow, activeRow, otherDeviceRow]);
  const kioskSession = {
    mode: 'KIOSK' as const,
    ownerTeacherId: row.ownerTeacherId,
    classroomDeviceId: '00000000-0000-4000-8000-000000000055',
    deviceId: tabletDeviceId,
    deviceLabel: 'Tablet 1',
    contextId: null, // Standby after force-release!
    expiresAt: '2030-01-01T00:00:00Z',
  };
  stubs.session.mockResolvedValue(kioskSession);

  const pending = await pendingRowsForSession(kioskSession);
  expect(pending.map((r) => r.envelope.attemptId)).toEqual([
    releasedRow.envelope.attemptId,
    activeRow.envelope.attemptId,
  ]);

  const savedByKey = new Map<string, QueueEntry>();
  stubs.saveLocal.mockImplementation(async (key: string, value: QueueEntry) => {
    savedByKey.set(key, value);
  });
  stubs.putAttempt.mockImplementation(async (env: DTO['AttemptEnvelope']) => ({
    ...fixtures.putAttempt,
    attemptId: env.attemptId,
    contextId: env.contextId,
    studentId: row.studentId,
  }));

  await syncQueue(kioskSession);
  expect(stubs.putAttempt).toHaveBeenCalledTimes(2);
  expect(savedByKey.get('queue:' + releasedRow.envelope.attemptId)?.state).toBe('synced');
  expect(savedByKey.get('queue:' + activeRow.envelope.attemptId)?.state).toBe('synced');
});
