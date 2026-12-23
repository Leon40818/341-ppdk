import { realmName } from './realm';
import { assertApiTransportReady } from '../api/transport';
import { api, ApiError, currentSessionEpoch, isSessionTransitioning } from '../api/client';
import type { KioskSession, Session } from '../api/types';
import type { Draft } from '../features/learning/draft';
import {
  allLocal,
  isUnconfirmedQueueEntry,
  ownedQueue,
  saveLocal,
  type QueueEntry,
} from './database';

export async function kioskQueueRows(
  ownerTeacherId: string,
  deviceId: string,
): Promise<QueueEntry[]> {
  return (await ownedQueue(ownerTeacherId)).filter((row) => row.envelope.deviceId === deviceId);
}

export async function pendingRowsForSession(session: Session): Promise<QueueEntry[]> {
  if (session.mode === 'ANONYMOUS') return [];
  if (session.mode === 'TEACHER') {
    return (await ownedQueue(session.teacherId)).filter((row) => row.state === 'pending');
  }
  return (await kioskQueueRows(session.ownerTeacherId, session.deviceId)).filter(
    (row) => row.state === 'pending',
  );
}

export async function unuploadedLocalWorkSummary(): Promise<{
  unconfirmedQueueCount: number;
  activeDraftCount: number;
}> {
  const [queueEntries, drafts] = await Promise.all([
    allLocal<QueueEntry>('queue:'),
    allLocal<Draft>('draft:'),
  ]);
  return {
    unconfirmedQueueCount: queueEntries.filter(isUnconfirmedQueueEntry).length,
    activeDraftCount: drafts.filter((draft) => !draft.terminal).length,
  };
}

export async function syncQueue(session: Session) {
  if (!navigator.onLine || session.mode === 'ANONYMOUS') return;
  if ('expiresAt' in session && Date.parse(session.expiresAt) <= Date.now()) return;
  if (isSessionTransitioning()) return;
  assertApiTransportReady();
  const startEpoch = currentSessionEpoch();
  await navigator.locks.request(
    realmName('ppdk.sync-device'),
    { ifAvailable: true },
    async (lock) => {
      if (!lock) return;
      if (isSessionTransitioning() || currentSessionEpoch() !== startEpoch) return;
      const rows =
        session.mode === 'TEACHER'
          ? await ownedQueue(session.teacherId)
          : await kioskQueueRows(session.ownerTeacherId, session.deviceId);
      await drainQueue(rows, startEpoch);
    },
  );
}

export async function retryKioskQueue(session: KioskSession) {
  if (!navigator.onLine) throw new Error('Reconnect to Wi-Fi before retrying upload.');
  assertApiTransportReady();
  await navigator.locks.request(realmName('ppdk.sync-device'), async () => {
    const startEpoch = currentSessionEpoch();
    const verified = await api.session();
    if (
      verified.mode !== 'KIOSK' ||
      verified.ownerTeacherId !== session.ownerTeacherId ||
      verified.deviceId !== session.deviceId
    ) {
      throw new Error('This tablet is no longer paired to the original teacher.');
    }
    const rows = await kioskQueueRows(verified.ownerTeacherId, verified.deviceId);
    for (const row of rows) {
      if (row.state === 'pending' || row.state === 'needs_auth') {
        await saveLocal('queue:' + row.envelope.attemptId, {
          ...row,
          state: 'pending',
          retryAt: 0,
        });
      }
    }
    await drainQueue(await kioskQueueRows(verified.ownerTeacherId, verified.deviceId), startEpoch);
  });
}

// Wait for an in-flight drain and verify identity before changing current rows.
export async function retryOwnedQueue({
  ownerTeacherId,
  resumeNeedsAuth,
  attemptId,
}: {
  ownerTeacherId: string;
  resumeNeedsAuth: boolean;
  attemptId?: string;
}) {
  if (!navigator.onLine) throw new Error('Reconnect before retrying sync.');
  assertApiTransportReady();
  await navigator.locks.request(realmName('ppdk.sync-device'), async () => {
    const startEpoch = currentSessionEpoch();
    const session = await api.session();
    if (session.mode !== 'TEACHER' || session.teacherId !== ownerTeacherId)
      throw new Error('The original teacher must sign in online.');
    // Read after acquiring the device lock: a waiting row action must never
    // revive an ACK committed by another window or drain unrelated records.
    const select = (rows: QueueEntry[]) =>
      attemptId === undefined ? rows : rows.filter((row) => row.envelope.attemptId === attemptId);
    const rows = select(await ownedQueue(ownerTeacherId));
    if (attemptId !== undefined && rows.length === 0)
      throw new Error('This record is no longer available for this teacher.');
    for (const row of rows) {
      if (row.state === 'pending' || (resumeNeedsAuth && row.state === 'needs_auth')) {
        await saveLocal('queue:' + row.envelope.attemptId, {
          ...row,
          state: 'pending',
          retryAt: 0,
        });
      }
    }
    await drainQueue(select(await ownedQueue(ownerTeacherId)), startEpoch);
  });
}

async function drainQueue(rows: QueueEntry[], startEpoch: number) {
  for (const row of rows) {
    if (isSessionTransitioning() || currentSessionEpoch() !== startEpoch) break;
    if (['synced', 'conflict', 'invalid'].includes(row.state) || row.retryAt > Date.now()) continue;
    if (row.state === 'needs_auth') continue;
    const key = 'queue:' + row.envelope.attemptId;
    const sending: QueueEntry = { ...row, state: 'sending' };
    await saveLocal(key, sending);
    try {
      const receipt = await api.putAttempt(row.envelope);
      if (
        receipt.attemptId !== row.envelope.attemptId ||
        receipt.contextId !== row.envelope.contextId ||
        receipt.studentId !== row.studentId
      )
        throw new Error('Receipt does not match the saved practice.');
      await saveLocal(key, { ...row, state: 'synced', receipt, error: undefined, retryAt: 0 });
    } catch (error) {
      if (isSessionTransitioning() || currentSessionEpoch() !== startEpoch) {
        // Session transitioned while this request was in flight; keep record retryable without poisoning state.
        await saveLocal(key, { ...row, state: 'pending' });
        break;
      }
      const state = await recordSendFailure(row, error);
      if (state === 'pending' || state === 'needs_auth') break;
    }
  }
}

// Failure policy persists the original frozen record. The drain owns sequencing
// and decides whether another record may be sent after this classification.
async function recordSendFailure(row: QueueEntry, error: unknown): Promise<QueueEntry['state']> {
  let state: QueueEntry['state'] = 'pending';
  if (error instanceof ApiError) {
    if ([401, 403].includes(error.status)) state = 'needs_auth';
    if (error.status === 409) state = 'conflict';
    if ([400, 404, 413, 422].includes(error.status)) state = 'invalid';
  }
  const baseBackoff =
    Math.min(16000, 1000 * 2 ** Math.min(4, row.retries)) + Math.floor(Math.random() * 200);
  const backoff =
    error instanceof ApiError && error.status === 429 && error.retryAfterMs !== undefined
      ? Math.max(baseBackoff, error.retryAfterMs)
      : baseBackoff;
  await saveLocal('queue:' + row.envelope.attemptId, {
    ...row,
    state,
    retries: row.retries + 1,
    retryAt: Date.now() + backoff,
    error: error instanceof Error ? error.message : 'Not confirmed. The original record is kept.',
  });
  return state;
}
