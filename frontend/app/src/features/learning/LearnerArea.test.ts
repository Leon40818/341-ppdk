import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { LocalContext } from '../../storage/database';
import { probeStorage, readLocal, saveLocal } from '../../storage/database';
import { api, ApiError } from '../../api/client';
import { releaseLearningLock } from '../../storage/learning-lock';
import { loadLearnerContext, ServerSessionStateError } from './LearnerArea';

vi.mock('../../storage/database', () => ({
  probeStorage: vi.fn(),
  readLocal: vi.fn(),
  saveLocal: vi.fn(),
}));
vi.mock('../../api/client', () => ({
  api: {
    session: vi.fn(),
    context: vi.fn(),
    bundle: vi.fn(),
    activateKioskContext: vi.fn(),
  },
  ApiError: class extends Error {
    constructor(
      public status: number,
      public problem: { code: string; detail: string },
    ) {
      super(problem.detail);
    }
  },
}));
vi.mock('../../storage/learning-lock', () => ({
  acquireLearningLock: vi.fn(),
  releaseLearningLock: vi.fn(),
}));
vi.mock('../../storage/resources', () => ({ prepareResources: vi.fn() }));
vi.mock('../../storage/ui-assets', () => ({ prepareUiAssets: vi.fn() }));

const kioskSession = {
  mode: 'KIOSK' as const,
  ownerTeacherId: 'teacher',
  classroomDeviceId: 'classroom-device-1',
  deviceId: 'browser-device-1',
  deviceLabel: 'Tablet 1',
  contextId: 'same-context',
  expiresAt: '2099-01-01T00:00:00Z',
};

const local = {
  ready: true,
  deviceId: 'browser-device-1',
  info: {
    contextId: 'same-context',
    ownerTeacherId: 'teacher',
    studentId: 'student',
    planRevisionId: 'plan',
    status: 'ACTIVE',
    bundleDigest: 'old-digest',
  },
  bundle: {
    contextId: 'same-context',
    bundleDigest: 'old-digest',
    student: { id: 'student', ownerTeacherId: 'teacher', avatarKey: 'AVATAR_2' },
    planRevisionId: 'plan',
    activities: [{}],
  },
} as unknown as LocalContext;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('navigator', { onLine: true });
  vi.mocked(readLocal).mockResolvedValue(structuredClone(local));
  vi.mocked(api.session).mockResolvedValue(kioskSession);
  vi.mocked(api.context).mockResolvedValue({ ...local.info, bundleDigest: 'new-digest' });
  vi.mocked(api.bundle).mockResolvedValue({
    ...local.bundle,
    bundleDigest: 'new-digest',
    student: { ...local.bundle.student, avatarKey: 'AVATAR_1' },
  });
});
afterEach(() => vi.unstubAllGlobals());

test('online KIOSK reconciliation updates only the same Context snapshot, preserving attempt and queue records', async () => {
  const refreshed = await loadLearnerContext('same-context', { deviceId: 'browser-device-1' });
  expect(refreshed.info.contextId).toBe('same-context');
  expect(refreshed.bundle.student.avatarKey).toBe('AVATAR_1');
  expect(saveLocal).toHaveBeenCalledExactlyOnceWith('context:same-context', refreshed);
});

test('offline KIOSK retains the saved bundle without network or storage replacement', async () => {
  vi.stubGlobal('navigator', { onLine: false });
  expect((await loadLearnerContext('same-context')).bundle.bundleDigest).toBe('old-digest');
  expect(api.context).not.toHaveBeenCalled();
  expect(saveLocal).not.toHaveBeenCalled();
});

test('falls back to verified local snapshot when navigator.onLine is true but server is unreachable', async () => {
  vi.mocked(api.session).mockRejectedValueOnce(new TypeError('Failed to fetch'));
  const fallback = await loadLearnerContext('same-context');
  expect(fallback.bundle.bundleDigest).toBe('old-digest');
  expect(saveLocal).not.toHaveBeenCalled();
});

test('downloads PREPARED dispatch and activates via activateKioskContext, classifying BR-38 409 as ServerSessionStateError', async () => {
  vi.mocked(readLocal).mockResolvedValueOnce(undefined);
  vi.mocked(api.context).mockResolvedValueOnce({
    ...local.info,
    status: 'PREPARED',
    bundleDigest: 'new-digest',
    activatedAt: null,
  });
  vi.mocked(api.activateKioskContext).mockResolvedValueOnce({
    contextId: 'same-context',
    mode: 'KIOSK',
    activatedAt: '2026-12-08T02:00:00Z',
    replayed: false,
  });

  const activated = await loadLearnerContext('same-context', { deviceId: 'browser-device-1' });
  expect(api.activateKioskContext).toHaveBeenCalledWith('same-context', 'new-digest');
  expect(activated.info.status).toBe('ACTIVE');
  expect(activated.ready).toBe(true);

  vi.mocked(readLocal).mockResolvedValueOnce(undefined);
  vi.mocked(api.context).mockResolvedValueOnce({
    ...local.info,
    status: 'PREPARED',
    bundleDigest: 'new-digest',
    activatedAt: null,
  });
  vi.mocked(api.activateKioskContext).mockRejectedValueOnce(
    new (
      ApiError as unknown as new (
        status: number,
        problem: { code: string; detail: string },
      ) => Error
    )(409, {
      code: 'CONTEXT_STALE',
      detail: 'Plan changed before activation.',
    }),
  );
  await expect(loadLearnerContext('same-context')).rejects.toBeInstanceOf(ServerSessionStateError);
});

test('closed Context, unpaired tablet, and inner/outer digest mismatch stop without replacement', async () => {
  vi.mocked(api.context).mockResolvedValueOnce({ ...local.info, status: 'CLOSED' });
  await expect(loadLearnerContext('same-context')).rejects.toThrow('no longer active');
  vi.mocked(api.session).mockResolvedValueOnce({ mode: 'ANONYMOUS' });
  await expect(loadLearnerContext('same-context')).rejects.toThrow('assignment has changed');
  vi.mocked(api.bundle).mockResolvedValueOnce(local.bundle);
  await expect(loadLearnerContext('same-context')).rejects.toThrow('incomplete');
  expect(saveLocal).not.toHaveBeenCalled();
});

test('local storage preflight failure aborts before server activation and releases learning lock', async () => {
  vi.mocked(readLocal).mockResolvedValueOnce(undefined);
  vi.mocked(api.context).mockResolvedValueOnce({
    ...local.info,
    status: 'PREPARED',
    bundleDigest: 'new-digest',
    activatedAt: null,
  });
  vi.mocked(probeStorage).mockRejectedValueOnce(new Error('QuotaExceededError'));
  await expect(
    loadLearnerContext('same-context', { deviceId: 'browser-device-1' }),
  ).rejects.toThrow('QuotaExceededError');
  expect(api.activateKioskContext).not.toHaveBeenCalled();
  expect(releaseLearningLock).toHaveBeenCalledWith('learning');
});
