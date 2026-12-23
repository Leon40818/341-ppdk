import { stopAudio } from '../media/audio';
import { freezeDraft, type Draft } from '../features/learning/draft';
import { isTerminal, replayItem } from '../features/learning/evidence';
import { allLocal, readLocal, saveDraft, saveLocal, type LocalContext } from './database';
import { acquireLearningLock, releaseLearningLock } from './learning-lock';

const resumedAttemptIds = new Set<string>();
export function markResumedAttempt(attemptId: string) {
  resumedAttemptIds.add(attemptId);
}
export function consumeResumedAttempt(attemptId: string): boolean {
  const had = resumedAttemptIds.has(attemptId);
  resumedAttemptIds.delete(attemptId);
  return had;
}

export function sanitizeLearnerReturnPath(returnPath?: string): string {
  if (returnPath && /^\/learn(?:\/(?:attempt|result)\/[A-Za-z0-9_-]+)?$/.test(returnPath))
    return returnPath;
  return '/learn';
}

async function contextDrafts(local: LocalContext) {
  return (await allLocal<Draft>('draft:')).filter(
    (draft) =>
      draft.envelope.contextId === local.info.contextId &&
      draft.ownerTeacherId === local.info.ownerTeacherId,
  );
}

/**
 * Seals non-terminal drafts for a context into terminal queue entries (FINISHED if all items
 * are already terminal, otherwise STOPPED) so no completed student responses are ever lost
 * across graceful release, force-release (BR-41), or student rotation.
 */
export async function settleContextDrafts(
  local: LocalContext,
  current: () => boolean = () => true,
  lockOwner?: symbol,
) {
  assertCurrent(current);
  stopAudio();
  const owner = lockOwner ?? Symbol('settle-drafts');
  const acquired = await acquireLearningLock(local.info.contextId, owner, {
    borrow: true,
    lockScope: local.deviceId,
  });
  try {
    for (const draft of await contextDrafts(local)) {
      assertCurrent(current);
      if (draft.terminal) continue;
      const activity = local.bundle.activities.find(
        (entry) =>
          entry.id === draft.envelope.activityId &&
          entry.version === draft.envelope.activityVersion,
      );
      if (!activity)
        throw new Error('Saved activity is unavailable. Keep this browser data for an adult.');
      const complete = activity.items.every((item, index) =>
        isTerminal(
          replayItem(item, draft.envelope.items[index], local.bundle.settings.optionCount).outcome,
        ),
      );
      await saveDraft(
        freezeDraft(draft, activity, local.bundle.settings, complete ? 'FINISHED' : 'STOPPED'),
        local,
        { allowSettling: true },
      );
    }
  } finally {
    if (!lockOwner && acquired) releaseLearningLock(owner);
  }
}

/**
 * Reconciles a closed LearningContext in IndexedDB WITHOUT clearing 'offline-session'.
 * Kiosk tablets stay paired across student rotations; 'offline-session' is cleared only on unpair.
 */
export async function reconcileClosedContext(
  local: LocalContext,
  info: LocalContext['info'],
  current: () => boolean = () => true,
) {
  assertContextIdentity(local, info);
  if (info.status !== 'CLOSED') {
    throw new Error('Closure is unconfirmed. Check this same session online.');
  }
  const closed: LocalContext = { ...local, info, ready: false, closeUnknown: false };
  assertCurrent(current);
  await saveLocal('context:' + info.contextId, closed);
  releaseLearningLock('learning');
  return closed;
}

/**
 * Settles any unfinished local drafts belonging to superseded contexts when a Kiosk tablet
 * detects remote force-release (activeContextId === null) or rotation to a new context (BR-41).
 */
export async function settleSupersededKioskContexts(
  ownerTeacherId: string,
  activeContextId: string | null,
): Promise<string[]> {
  const drafts = await allLocal<Draft>('draft:');
  const supersededIds = new Set<string>();
  for (const draft of drafts) {
    if (
      !draft.terminal &&
      draft.ownerTeacherId === ownerTeacherId &&
      draft.envelope.contextId !== activeContextId
    ) {
      supersededIds.add(draft.envelope.contextId);
    }
  }
  const locals = await allLocal<LocalContext>('context:');
  for (const local of locals) {
    if (
      local.ready &&
      local.info.ownerTeacherId === ownerTeacherId &&
      local.info.contextId !== activeContextId
    ) {
      supersededIds.add(local.info.contextId);
    }
  }
  if (supersededIds.size === 0) return [];
  releaseLearningLock('learning');
  const settled: string[] = [];
  for (const contextId of supersededIds) {
    const local = await readLocal<LocalContext>('context:' + contextId);
    if (!local) continue;
    await settleContextDrafts(local);
    if (local.ready || local.info.status !== 'CLOSED') {
      await saveLocal('context:' + contextId, {
        ...local,
        info: { ...local.info, status: 'CLOSED' },
        ready: false,
        closeUnknown: false,
      });
    }
    settled.push(contextId);
  }
  return settled;
}

function assertCurrent(current: () => boolean) {
  if (!current())
    throw new Error(
      'This ending action is no longer current. Keep the saved session and review it again.',
    );
}

function assertContextIdentity(local: LocalContext, info: LocalContext['info']) {
  if (
    info.contextId !== local.info.contextId ||
    info.ownerTeacherId !== local.info.ownerTeacherId ||
    info.studentId !== local.info.studentId
  )
    throw new Error(
      'This session response does not match the saved learner. Keep this page open and retry the same session.',
    );
}
