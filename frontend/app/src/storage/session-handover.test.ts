import { beforeEach, describe, expect, it, vi } from 'vitest';
import fixtures from '../mocks/fixtures.json';
import type { Bundle, DTO } from '../api/types';
import { advanceDraft, appendEvent, createDraft } from '../features/learning/draft';
import type { LocalContext } from './database';

const stubs = vi.hoisted(() => ({
  allLocal: vi.fn(),
  readLocal: vi.fn(),
  saveDraft: vi.fn(),
  saveLocal: vi.fn(),
  writeLocal: vi.fn(),
  acquire: vi.fn(),
  release: vi.fn(),
  stopAudio: vi.fn(),
}));
vi.mock('./database', () => stubs);
vi.mock('./learning-lock', () => ({
  acquireLearningLock: stubs.acquire,
  releaseLearningLock: stubs.release,
}));
vi.mock('../media/audio', () => ({ stopAudio: stubs.stopAudio }));

import {
  reconcileClosedContext,
  sanitizeLearnerReturnPath,
  settleContextDrafts,
  settleSupersededKioskContexts,
} from './session-handover';

const local: LocalContext = {
  info: fixtures.readContext as DTO['ContextInfo'],
  bundle: fixtures.readBundle as Bundle,
  deviceId: '00000000-0000-4000-8000-000000000001',
  ready: true,
};
const activity = local.bundle.activities[0];
const draft = () => createDraft(local.bundle, activity, '00000000-0000-4000-8000-000000000001');

beforeEach(() => {
  vi.resetAllMocks();
  stubs.allLocal.mockResolvedValue([]);
  stubs.acquire.mockResolvedValue(true);
});

describe('Kiosk draft settlement, closed-context reconciliation, and BR-41 superseded rotation', () => {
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

  it('passes allowSettling: true so settling active drafts never deadlocks at 50 queued items (FE-02)', async () => {
    stubs.allLocal.mockResolvedValue([draft()]);
    await settleContextDrafts(local);
    expect(stubs.saveDraft.mock.calls[0][2]).toEqual({ allowSettling: true });
  });

  it('releases temporary borrow lock in finally even when saveDraft fails', async () => {
    stubs.allLocal.mockResolvedValue([draft()]);
    stubs.saveDraft.mockRejectedValueOnce(new Error('Quota exceeded'));
    await expect(settleContextDrafts(local)).rejects.toThrow('Quota exceeded');
    expect(stubs.release).toHaveBeenCalledTimes(1);
    expect(typeof stubs.release.mock.calls[0][0]).toBe('symbol');
  });

  it('reconcileClosedContext marks local context CLOSED and releases learning lock WITHOUT clearing offline-session', async () => {
    const closedInfo = {
      ...local.info,
      status: 'CLOSED' as const,
      closedAt: '2026-12-08T01:05:00Z',
    };
    const closed = await reconcileClosedContext(local, closedInfo);
    expect(closed.ready).toBe(false);
    expect(closed.info.status).toBe('CLOSED');
    expect(stubs.saveLocal).toHaveBeenCalledExactlyOnceWith(
      'context:' + local.info.contextId,
      closed,
    );
    expect(stubs.saveLocal).not.toHaveBeenCalledWith('offline-session', expect.anything());
    expect(stubs.release).toHaveBeenCalledWith('learning');
  });

  it('reconcileClosedContext rejects mismatched learner identity', async () => {
    await expect(
      reconcileClosedContext(local, {
        ...local.info,
        studentId: '00000000-0000-4000-8000-000000000099',
        status: 'CLOSED',
      }),
    ).rejects.toThrow('does not match');
    expect(stubs.saveLocal).not.toHaveBeenCalled();
  });

  it('settleSupersededKioskContexts seals superseded drafts into queue rows on force-release or student rotation (BR-41)', async () => {
    const supersededDraft = draft();
    stubs.allLocal.mockImplementation(async (prefix: string) => {
      if (prefix === 'draft:') return [supersededDraft];
      if (prefix === 'context:') return [local];
      return [];
    });
    stubs.readLocal.mockResolvedValue(local);

    const settled = await settleSupersededKioskContexts(
      local.info.ownerTeacherId,
      'new-context-id',
    );
    expect(settled).toEqual([local.info.contextId]);
    expect(stubs.saveDraft).toHaveBeenCalledTimes(1);
    expect(stubs.saveDraft.mock.calls[0][0].terminal).toBe(true);
    expect(stubs.saveLocal).toHaveBeenCalledWith(
      'context:' + local.info.contextId,
      expect.objectContaining({
        ready: false,
        info: expect.objectContaining({ status: 'CLOSED' }),
      }),
    );
    expect(sanitizeLearnerReturnPath('https://evil.invalid/phish')).toBe('/learn');
    expect(sanitizeLearnerReturnPath('/teacher/students')).toBe('/learn');
  });
});
