import { beforeEach, describe, expect, it, vi } from 'vitest';
import fixtures from '../mocks/fixtures.json';
import cases from '../mocks/cases.json';
import type { Bundle, DTO } from '../api/types';
import { advanceDraft, appendEvent, createDraft } from '../features/learning/draft';
import type { LocalContext } from './database';

const stubs = vi.hoisted(() => ({
  allLocal: vi.fn(),
  readLocal: vi.fn(),
  saveDraft: vi.fn(),
  saveLocal: vi.fn(),
  writeLocal: vi.fn(),
  context: vi.fn(),
  session: vi.fn(),
  close: vi.fn(),
  acquire: vi.fn(),
  release: vi.fn(),
  navigate: vi.fn(),
  stopAudio: vi.fn(),
}));
vi.mock('./database', () => stubs);
vi.mock('../api/client', () => ({
  api: { context: stubs.context, close: stubs.close, session: stubs.session },
}));
vi.mock('./learning-lock', () => ({
  acquireLearningLock: stubs.acquire,
  releaseLearningLock: stubs.release,
}));
vi.mock('../routes/navigation', () => ({ navigate: stubs.navigate }));
vi.mock('../media/audio', () => ({ stopAudio: stubs.stopAudio }));
import {
  adultContextKey,
  adultPauseMetaKey,
  beginAdultHelp,
  closeLearningContext,
  sanitizeLearnerReturnPath,
  settleContextDrafts,
} from './session-handover';

const local: LocalContext = {
  info: fixtures.readContext as DTO['ContextInfo'],
  bundle: fixtures.readBundle as Bundle,
  ready: true,
  input: cases.find((entry) => entry.operationId === 'prepareContext')!
    .request as DTO['PrepareContextRequest'],
};
const activity = local.bundle.activities[0];
const draft = () => createDraft(local.bundle, activity, '00000000-0000-4000-8000-000000000001');

beforeEach(() => {
  vi.resetAllMocks();
  stubs.allLocal.mockResolvedValue([]);
  stubs.context.mockResolvedValue({ ...local.info, status: 'ACTIVE' });
  stubs.session.mockResolvedValue({
    mode: 'TEACHER',
    teacherId: local.info.ownerTeacherId,
    username: 'demo-a',
    displayName: 'Teacher Demo A',
    expiresAt: '2099-01-01T00:00:00Z',
  });
  stubs.close.mockResolvedValue({ ...local.info, status: 'CLOSED' });
});

describe('one settlement rule for adult help and Sync', () => {
  it('classifies an all-terminal draft awaiting Finish as FINISHED, and an unfinished one as STOPPED', async () => {
    let complete = draft();
    for (let index = 0; index < activity.items.length; index++) {
      complete = appendEvent(complete, activity, { kind: 'SKIP' }, 1);
      if (index < activity.items.length - 1) complete = advanceDraft(complete, activity);
    }
    expect(complete.terminal).toBe(false);
    stubs.allLocal.mockResolvedValue([complete]);
    await settleContextDrafts(local);
    expect(stubs.saveDraft.mock.calls[0][0].envelope.endReason).toBe('FINISHED');
    stubs.saveDraft.mockClear();
    stubs.allLocal.mockResolvedValue([draft()]);
    await settleContextDrafts(local);
    expect(stubs.saveDraft.mock.calls[0][0].envelope.endReason).toBe('STOPPED');
  });

  it('does not close or release the device when a local practice cannot be sealed', async () => {
    stubs.allLocal.mockResolvedValue([draft()]);
    stubs.saveDraft.mockRejectedValue(new Error('Quota exceeded'));
    await expect(closeLearningContext(local)).rejects.toThrow('Quota exceeded');
    expect(stubs.context).not.toHaveBeenCalled();
    expect(stubs.close).not.toHaveBeenCalled();
    expect(stubs.release).not.toHaveBeenCalled();
  });

  it('reconciles the same closed Context after local update failure without closing a replacement', async () => {
    stubs.writeLocal.mockRejectedValueOnce(new Error('Local transaction failed'));
    await expect(closeLearningContext(local)).rejects.toThrow('Local transaction failed');
    expect(stubs.release).not.toHaveBeenCalled();
    stubs.context.mockResolvedValue({ ...local.info, status: 'CLOSED' });
    const closed = await closeLearningContext(local);
    expect(closed.info.contextId).toBe(local.info.contextId);
    expect(closed.ready).toBe(false);
    expect(stubs.close).toHaveBeenCalledTimes(1);
    expect(stubs.release).toHaveBeenCalledTimes(1);
  });

  it('stays in learning if pausing cannot save, preserving the same candidate ID', async () => {
    const unsaved = draft();
    stubs.allLocal.mockResolvedValue([unsaved]);
    stubs.saveDraft.mockRejectedValue(new Error('Local transaction failed'));
    await expect(beginAdultHelp(local)).rejects.toThrow('Local transaction failed');
    expect(stubs.saveDraft.mock.calls[0][0].envelope.attemptId).toBe(unsaved.envelope.attemptId);
    expect(stubs.saveLocal).not.toHaveBeenCalled();
    expect(stubs.navigate).not.toHaveBeenCalled();
  });

  it('does not close or reconcile a different learner returned by a status request', async () => {
    stubs.context.mockResolvedValue({
      ...local.info,
      studentId: '00000000-0000-4000-8000-000000000099',
    });
    await expect(closeLearningContext(local)).rejects.toThrow('does not match');
    expect(stubs.close).not.toHaveBeenCalled();
    expect(stubs.writeLocal).not.toHaveBeenCalled();
    expect(stubs.release).not.toHaveBeenCalled();
  });

  it('cancels a stale ending before the close request even when local sealing completed', async () => {
    let current = true;
    stubs.context.mockImplementation(async () => {
      current = false;
      return { ...local.info, status: 'ACTIVE' };
    });
    await expect(closeLearningContext(local, () => current)).rejects.toThrow('no longer current');
    expect(stubs.close).not.toHaveBeenCalled();
  });

  it('releases a newly acquired temporary lock in finally when closeLearningContext fails (FE-07)', async () => {
    stubs.acquire.mockResolvedValueOnce(true);
    stubs.close.mockRejectedValueOnce(new Error('Server 500'));
    await expect(closeLearningContext(local)).rejects.toThrow('Server 500');
    expect(stubs.release).toHaveBeenCalledTimes(1);
    expect(typeof stubs.release.mock.calls[0][0]).toBe('symbol');
  });

  it('passes allowSettling: true so settling active drafts never deadlocks at 50 queued items (FE-02)', async () => {
    stubs.allLocal.mockResolvedValue([draft()]);
    await settleContextDrafts(local);
    expect(stubs.saveDraft.mock.calls[0][2]).toEqual({ allowSettling: true });
  });

  it('persists sanitized pause-context metadata alongside adultContextKey without sealing active drafts', async () => {
    const active = draft();
    stubs.allLocal.mockResolvedValue([active]);
    await beginAdultHelp(local, {
      originReason: 'attempt_pause',
      returnPath: '/learn/attempt/' + active.envelope.attemptId,
      activityId: activity.id,
      activityTitle: activity.title,
      itemIndex: 2,
      itemCount: 5,
    });
    expect(stubs.saveDraft).toHaveBeenCalledWith({ ...active, paused: true }, local);
    expect(stubs.saveLocal).toHaveBeenNthCalledWith(1, adultPauseMetaKey, {
      contextId: local.info.contextId,
      originReason: 'attempt_pause',
      returnPath: '/learn/attempt/' + active.envelope.attemptId,
      activityId: activity.id,
      activityTitle: activity.title,
      itemIndex: 2,
      itemCount: 5,
    });
    expect(stubs.saveLocal).toHaveBeenNthCalledWith(2, adultContextKey, local.info.contextId);
    expect(sanitizeLearnerReturnPath('https://evil.invalid/phish')).toBe('/learn');
    expect(sanitizeLearnerReturnPath('/teacher/students')).toBe('/learn');
  });
});
