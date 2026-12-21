import { api } from '../api/client';
import { stopAudio } from '../media/audio';
import { navigate } from '../routes/navigation';
import { freezeDraft, type Draft } from '../features/learning/draft';
import { isTerminal, replayItem } from '../features/learning/evidence';
import {
  allLocal,
  readLocal,
  saveDraft,
  saveLocal,
  writeLocal,
  type LocalContext,
} from './database';
import { acquireLearningLock, releaseLearningLock } from './learning-lock';

export const adultContextKey = 'adult-context-id';
export const adultPauseMetaKey = 'adult-pause-meta';

const resumedAttemptIds = new Set<string>();
export function markResumedAttempt(attemptId: string) {
  resumedAttemptIds.add(attemptId);
}
export function consumeResumedAttempt(attemptId: string): boolean {
  const had = resumedAttemptIds.has(attemptId);
  resumedAttemptIds.delete(attemptId);
  return had;
}

export type AdultOriginReason = 'attempt_pause' | 'plan' | 'all_ended' | 'result' | 'recovery';

export type AdultPauseMeta = {
  contextId: string;
  originReason: AdultOriginReason;
  returnPath: string;
  activityId?: string;
  activityTitle?: string;
  itemIndex?: number;
  itemCount?: number;
};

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

/** Caller pauses its live timer first; navigation follows every successful local write. */
export async function beginAdultHelp(
  local: LocalContext,
  meta?: Omit<AdultPauseMeta, 'contextId'>,
) {
  stopAudio();
  for (const draft of await contextDrafts(local)) {
    if (!draft.terminal && !draft.paused) await saveDraft({ ...draft, paused: true }, local);
  }
  const pauseMeta: AdultPauseMeta = {
    contextId: local.info.contextId,
    originReason: meta?.originReason ?? 'plan',
    returnPath: sanitizeLearnerReturnPath(meta?.returnPath),
    ...(meta?.activityId ? { activityId: meta.activityId } : {}),
    ...(meta?.activityTitle ? { activityTitle: meta.activityTitle } : {}),
    ...(meta?.itemIndex !== undefined ? { itemIndex: meta.itemIndex } : {}),
    ...(meta?.itemCount !== undefined ? { itemCount: meta.itemCount } : {}),
  };
  await saveLocal(adultPauseMetaKey, pauseMeta);
  await saveLocal(adultContextKey, local.info.contextId);
  navigate('/learn/teacher');
}

export async function readAdultPauseMeta(contextId: string): Promise<AdultPauseMeta | undefined> {
  const meta = await readLocal<AdultPauseMeta | null>(adultPauseMetaKey);
  if (!meta || meta.contextId !== contextId) return undefined;
  return { ...meta, returnPath: sanitizeLearnerReturnPath(meta.returnPath) };
}

export async function clearAdultHelpState() {
  await writeLocal([
    { key: adultContextKey, value: null },
    { key: adultPauseMetaKey, value: null },
  ]);
}

/** The same settlement rule serves adult ending and this-device maintenance. */
export async function settleContextDrafts(
  local: LocalContext,
  current: () => boolean = () => true,
  lockOwner?: symbol,
) {
  assertCurrent(current);
  const owner = lockOwner ?? Symbol('settle-drafts');
  const acquired = await acquireLearningLock(local.info.contextId, owner, { borrow: true });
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

export async function readAdultContext() {
  const id = await readLocal<string | null>(adultContextKey);
  if (!id) return undefined;
  const local = await readLocal<LocalContext>('context:' + id);
  if (!local || local.info.contextId !== id) {
    throw new Error(
      'The saved session cannot be read here. Keep this browser data and ask the original teacher.',
    );
  }
  return local;
}

export async function reconcileClosedContext(
  local: LocalContext,
  info: LocalContext['info'],
  current: () => boolean = () => true,
) {
  assertContextIdentity(local, info);
  if (info.status !== 'CLOSED') {
    throw new Error('Closure is unconfirmed. Check this same session online.');
  }
  const closed = { ...local, info, ready: false, closeUnknown: false };
  assertCurrent(current);
  const currentAdult = await readLocal<string | null>(adultContextKey);
  const entries: { key: string; value: unknown }[] = [
    { key: 'context:' + info.contextId, value: closed },
    { key: 'offline-session', value: null },
  ];
  if (currentAdult === info.contextId) {
    entries.push({ key: adultContextKey, value: null });
    entries.push({ key: adultPauseMetaKey, value: null });
  }
  await writeLocal(entries);
  releaseLearningLock();
  return closed;
}

export async function closeLearningContext(
  local: LocalContext,
  current: () => boolean = () => true,
): Promise<LocalContext> {
  stopAudio();
  const lockOwner = Symbol('close-learning-context');
  const acquired = await acquireLearningLock(local.info.contextId, lockOwner, { borrow: true });
  try {
    await settleContextDrafts(local, current, lockOwner);
    assertCurrent(current);
    const principal = await api.session();
    assertCurrent(current);
    if (principal.mode !== 'TEACHER' || principal.teacherId !== local.info.ownerTeacherId)
      throw new Error('The original teacher must verify this session online before ending it.');
    const info = await api.context(local.info.contextId);
    assertCurrent(current);
    assertContextIdentity(local, info);
    if (info.status === 'CLOSED') return await reconcileClosedContext(local, info, current);
    await saveLocal('context:' + info.contextId, { ...local, info, closeUnknown: true });
    assertCurrent(current);
    const closed = await api.close(info.contextId);
    assertCurrent(current);
    return await reconcileClosedContext(local, closed, current);
  } finally {
    if (acquired) releaseLearningLock(lockOwner);
  }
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
