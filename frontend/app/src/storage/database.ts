import { isMock } from '../config/runtime';
import { realmName } from './realm';
import type { Bundle, DTO, Receipt } from '../api/types';
import type { Draft } from '../features/learning/draft';

const NAME = realmName('ppdk.learning.v1');
const commits =
  typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel(realmName('ppdk.storage-commits.v1'))
    : undefined;
commits?.addEventListener('message', (event: MessageEvent<unknown>) => {
  if (Array.isArray(event.data) && event.data.every((key) => typeof key === 'string'))
    dispatchEvent(new CustomEvent('ppdk-storage', { detail: event.data }));
});
import.meta.hot?.dispose(() => commits?.close());
type QueueState = 'pending' | 'sending' | 'synced' | 'needs_auth' | 'conflict' | 'invalid';
export type LocalContext = {
  closeUnknown?: boolean;
  info: DTO['ContextInfo'];
  bundle: Bundle;
  deviceId?: string;
  ready: boolean;
};
export type QueueEntry = {
  ownerTeacherId: string;
  studentId: string;
  alias: string;
  title: string;
  envelope: DTO['AttemptEnvelope'];
  state: QueueState;
  receipt?: Receipt;
  error?: string;
  retries: number;
  retryAt: number;
};
type RecordValue = { key: string; value: unknown };
const MAX_UNCONFIRMED_QUEUE = 50;
let openConnection: Promise<IDBDatabase> | undefined;
function database(): Promise<IDBDatabase> {
  if (openConnection) return openConnection;
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('records')) {
        request.result.createObjectStore('records', { keyPath: 'key' });
      }
    };
    request.onblocked = () => {
      reject(new Error('Local storage is busy in another tab. Close extra tabs and retry.'));
    };
    request.onerror = () => reject(request.error ?? new Error('Local storage could not open.'));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        if (openConnection === opening) openConnection = undefined;
        db.close();
      };
      db.onclose = () => {
        if (openConnection === opening) openConnection = undefined;
      };
      resolve(db);
    };
  });
  openConnection = opening.catch((error) => {
    if (openConnection === opening) openConnection = undefined;
    throw error;
  });
  return openConnection;
}
function notifyStorageCommit(keys: string[]) {
  if (!keys.length) return;
  dispatchEvent(new CustomEvent('ppdk-storage', { detail: keys }));
  try {
    commits?.postMessage(keys);
  } catch {
    // A disposed development channel must not turn a committed save into a pending promise.
  }
}
export async function readLocal<T>(key: string): Promise<T | undefined> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('records', 'readonly');
    const request = tx.objectStore('records').get(key);
    tx.oncomplete = () => {
      resolve((request.result as RecordValue | undefined)?.value as T | undefined);
    };
    tx.onabort = () => {
      reject(tx.error ?? new Error('Local read failed.'));
    };
    tx.onerror = () => {
      reject(tx.error ?? new Error('Local read failed.'));
    };
  });
}
export async function allLocal<T>(prefix: string): Promise<T[]> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('records', 'readonly');
    const request = tx.objectStore('records').getAll(IDBKeyRange.bound(prefix, prefix + '\uffff'));
    tx.oncomplete = () => {
      resolve((request.result as RecordValue[]).map((row) => row.value as T));
    };
    tx.onabort = () => {
      reject(tx.error ?? new Error('Local read failed.'));
    };
    tx.onerror = () => {
      reject(tx.error ?? new Error('Local read failed.'));
    };
  });
}
export async function writeLocal(entries: RecordValue[]) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('records', 'readwrite', { durability: 'strict' });
    let synchronousFailure: unknown;
    tx.oncomplete = () => {
      notifyStorageCommit(entries.map((entry) => entry.key));
      resolve();
    };
    tx.onabort = () => {
      reject(
        synchronousFailure ?? tx.error ?? new Error('Not saved. Keep this page open and retry.'),
      );
    };
    tx.onerror = () => {
      reject(
        synchronousFailure ?? tx.error ?? new Error('Not saved. Keep this page open and retry.'),
      );
    };
    try {
      for (const entry of entries) tx.objectStore('records').put(entry);
    } catch (error) {
      // A synchronous clone/quota failure must abort earlier writes in this transaction.
      synchronousFailure = error;
      tx.abort();
    }
  });
}
export const saveLocal = (key: string, value: unknown) => writeLocal([{ key, value }]);
const MOCK_TAB_DEVICE_KEY = 'ppdk.mock-device-id.v1';
export async function deviceId() {
  if (isMock && typeof sessionStorage !== 'undefined') {
    const existingTabId = sessionStorage.getItem(MOCK_TAB_DEVICE_KEY);
    if (existingTabId) return existingTabId;
    const createdTabId = crypto.randomUUID();
    sessionStorage.setItem(MOCK_TAB_DEVICE_KEY, createdTabId);
    return createdTabId;
  }
  return navigator.locks.request(realmName('ppdk.device-id'), async () => {
    const existing = await readLocal<string>('device-id');
    if (existing) return existing;
    const id = crypto.randomUUID();
    await saveLocal('device-id', id);
    return id;
  });
}
export function isUnconfirmedQueueEntry(entry: QueueEntry) {
  return entry.state !== 'synced';
}
export async function probeStorage() {
  const value = crypto.randomUUID();
  await saveLocal('probe', value);
  if ((await readLocal<string>('probe')) !== value) throw new Error('Storage verification failed.');
  const entries = await allLocal<QueueEntry>('queue:');
  const unconfirmed = entries.filter(isUnconfirmedQueueEntry);
  if (unconfirmed.length >= MAX_UNCONFIRMED_QUEUE)
    throw new Error(
      '50 saved practices are waiting to be confirmed on this device. Ask an adult to sync or review them before starting a new practice. No records are automatically removed.',
    );
}
export async function saveDraft(
  draft: Draft,
  context: LocalContext,
  options?: { allowSettling?: boolean },
) {
  const db = await database();
  const draftKey = 'draft:' + draft.envelope.attemptId;
  const queueKey = 'queue:' + draft.envelope.attemptId;
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('records', 'readwrite', { durability: 'strict' });
    const store = tx.objectStore('records');
    let failure: unknown;
    const writtenKeys: string[] = [];
    tx.oncomplete = () => {
      notifyStorageCommit(writtenKeys);
      resolve();
    };
    tx.onabort = () => {
      reject(failure ?? tx.error ?? new Error('Not saved. Keep this page open and retry.'));
    };
    tx.onerror = () => {
      reject(failure ?? tx.error ?? new Error('Not saved. Keep this page open and retry.'));
    };
    const abortWith = (error: unknown) => {
      failure = error;
      try {
        tx.abort();
      } catch {
        // Ignore abort error if the transaction already terminated.
      }
    };
    const existingDraftReq = store.get(draftKey);
    existingDraftReq.onerror = () => abortWith(existingDraftReq.error);
    existingDraftReq.onsuccess = () => {
      const existingDraft = (existingDraftReq.result as RecordValue | undefined)?.value as
        Draft | undefined;
      if (draft.terminal && existingDraft?.terminal) {
        // Terminal drafts are immutable once committed; never fork endedAt from the queue entry.
        return;
      }
      if (!draft.terminal) {
        try {
          store.put({ key: draftKey, value: draft });
          writtenKeys.push(draftKey);
        } catch (error) {
          abortWith(error);
        }
        return;
      }
      const existingQueueReq = store.get(queueKey);
      existingQueueReq.onerror = () => abortWith(existingQueueReq.error);
      existingQueueReq.onsuccess = () => {
        const existingQueue = (existingQueueReq.result as RecordValue | undefined)?.value as
          QueueEntry | undefined;
        if (existingQueue) {
          try {
            store.put({ key: draftKey, value: draft });
            writtenKeys.push(draftKey);
          } catch (error) {
            abortWith(error);
          }
          return;
        }
        const queueAllReq = store.getAll(IDBKeyRange.bound('queue:', 'queue:' + '\uffff'));
        queueAllReq.onerror = () => abortWith(queueAllReq.error);
        queueAllReq.onsuccess = () => {
          const allQueue = (queueAllReq.result as RecordValue[]).map(
            (row) => row.value as QueueEntry,
          );
          const unconfirmed = allQueue.filter(isUnconfirmedQueueEntry);
          if (!options?.allowSettling && unconfirmed.length >= MAX_UNCONFIRMED_QUEUE) {
            abortWith(
              new Error(
                '50 saved practices are waiting to be confirmed. This change is not saved; keep the page open and ask an adult.',
              ),
            );
            return;
          }
          const title =
            context.bundle.activities.find((a) => a.id === draft.envelope.activityId)?.title ??
            draft.envelope.activityId;
          const entry: QueueEntry = {
            ownerTeacherId: draft.ownerTeacherId,
            studentId: context.info.studentId,
            alias: context.bundle.student.alias,
            title,
            envelope: draft.envelope,
            state: 'pending',
            retries: 0,
            retryAt: 0,
          };
          try {
            store.put({ key: draftKey, value: draft });
            store.put({ key: queueKey, value: entry });
            writtenKeys.push(draftKey, queueKey);
          } catch (error) {
            abortWith(error);
          }
        };
      };
    };
  });
}
export async function ownedQueue(ownerTeacherId: string) {
  return (await allLocal<QueueEntry>('queue:')).filter(
    (row) => row.ownerTeacherId === ownerTeacherId,
  );
}
