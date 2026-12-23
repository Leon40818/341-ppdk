import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixtures from '../mocks/fixtures.json';
import type { Bundle, DTO } from '../api/types';
import { createDraft, freezeDraft } from '../features/learning/draft';
import type { LocalContext, QueueEntry } from './database';

function installFakeIndexedDb(backing: Map<string, { key: string; value: unknown }>) {
  const fakeDb = {
    objectStoreNames: { contains: () => true },
    createObjectStore: vi.fn(),
    close: vi.fn(),
    onversionchange: null as null | (() => void),
    onclose: null as null | (() => void),
    transaction: () => {
      const tx: {
        oncomplete: null | (() => void);
        onabort: null | (() => void);
        onerror: null | (() => void);
        error: unknown;
        aborted: boolean;
        abort: () => void;
        objectStore: () => unknown;
      } = {
        oncomplete: null,
        onabort: null,
        onerror: null,
        error: null,
        aborted: false,
        abort() {
          this.aborted = true;
          queueMicrotask(() => this.onabort?.());
        },
        objectStore: () => ({
          get: (key: string) => {
            const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
            queueMicrotask(() => {
              if (tx.aborted) return;
              req.result = backing.get(key);
              req.onsuccess?.();
            });
            return req;
          },
          getAll: (range: { lower: string; upper: string }) => {
            const req: { result?: unknown[]; onsuccess?: () => void; onerror?: () => void } = {};
            queueMicrotask(() => {
              if (tx.aborted) return;
              req.result = [...backing.values()].filter(
                (entry) => entry.key >= range.lower && entry.key <= range.upper,
              );
              req.onsuccess?.();
            });
            return req;
          },
          put: (entry: { key: string; value: unknown }) => {
            backing.set(entry.key, structuredClone(entry));
            queueMicrotask(() => {
              if (!tx.aborted) tx.oncomplete?.();
            });
          },
        }),
      };
      // For readonly transactions (which do not call put), complete after microtask chain.
      queueMicrotask(() => {
        queueMicrotask(() => {
          if (!tx.aborted && tx.oncomplete) {
            // Only fire if put wasn't called (readonly)
          }
        });
      });
      return tx;
    },
  };
  // Clean synchronous-microtask IDB shim supporting both readonly and multi-step readwrite tx
  const storeForTx = (mode: string) => {
    const staged = new Map(backing);
    let pendingOps = 0;
    let aborted = false;
    let completed = false;
    const tx = {
      oncomplete: null as null | (() => void),
      onabort: null as null | (() => void),
      onerror: null as null | (() => void),
      error: null as unknown,
      abort() {
        if (aborted || completed) return;
        aborted = true;
        queueMicrotask(() => tx.onabort?.());
      },
      objectStore: () => {
        const schedule = (fn: () => void) => {
          pendingOps++;
          queueMicrotask(() => {
            if (!aborted) fn();
            pendingOps--;
            if (!aborted && pendingOps === 0 && !completed) {
              completed = true;
              if (mode === 'readwrite') {
                backing.clear();
                for (const [k, v] of staged) backing.set(k, v);
              }
              tx.oncomplete?.();
            }
          });
        };
        return {
          get(key: string) {
            const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
            schedule(() => {
              req.result = structuredClone(staged.get(key));
              req.onsuccess?.();
            });
            return req;
          },
          getAll(range: { lower: string; upper: string }) {
            const req: { result?: unknown[]; onsuccess?: () => void; onerror?: () => void } = {};
            schedule(() => {
              req.result = [...staged.values()]
                .filter((entry) => entry.key >= range.lower && entry.key <= range.upper)
                .map((entry) => structuredClone(entry));
              req.onsuccess?.();
            });
            return req;
          },
          put(entry: { key: string; value: unknown }) {
            const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
            schedule(() => {
              staged.set(entry.key, structuredClone(entry));
              req.onsuccess?.();
            });
            return req;
          },
        };
      },
    };
    return tx;
  };
  fakeDb.transaction = (_store?: string, mode = 'readonly') => storeForTx(mode) as never;

  vi.stubGlobal('IDBKeyRange', {
    bound: (lower: string, upper: string) => ({ lower, upper }),
  });
  vi.stubGlobal('indexedDB', {
    open: () => {
      const req: {
        result: typeof fakeDb;
        onupgradeneeded?: () => void;
        onsuccess?: () => void;
        onerror?: () => void;
        onblocked?: () => void;
      } = { result: fakeDb };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  });
  vi.stubGlobal('dispatchEvent', vi.fn());
}

const local: LocalContext = {
  info: fixtures.readContext as DTO['ContextInfo'],
  bundle: fixtures.readBundle as Bundle,
  deviceId: '00000000-0000-4000-8000-000000000001',
  ready: true,
};
const activity = local.bundle.activities[0];

function seedQueue(
  backing: Map<string, { key: string; value: unknown }>,
  count: number,
  state: QueueEntry['state'],
) {
  for (let i = 0; i < count; i++) {
    const draft = freezeDraft(
      createDraft(local.bundle, activity, '00000000-0000-4000-8000-000000000001'),
      activity,
      local.bundle.settings,
      'STOPPED',
    );
    const id = draft.envelope.attemptId;
    backing.set('queue:' + id, {
      key: 'queue:' + id,
      value: {
        ownerTeacherId: draft.ownerTeacherId,
        studentId: local.info.studentId,
        alias: local.bundle.student.alias,
        title: activity.title,
        envelope: draft.envelope,
        state,
        retries: 0,
        retryAt: 0,
      } satisfies QueueEntry,
    });
  }
}

describe('FE-02 50-record unconfirmed quota & FE-09 terminal draft immutability', () => {
  const backing = new Map<string, { key: string; value: unknown }>();

  beforeEach(() => {
    vi.resetModules();
    backing.clear();
    installFakeIndexedDb(backing);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('does not block probeStorage() or saveDraft() when 50 historical synced records exist', async () => {
    seedQueue(backing, 50, 'synced');
    const { probeStorage, saveDraft } = await import('./database');
    await expect(probeStorage()).resolves.toBeUndefined();
    const draft = freezeDraft(
      createDraft(local.bundle, activity, '00000000-0000-4000-8000-000000000001'),
      activity,
      local.bundle.settings,
      'STOPPED',
    );
    await expect(saveDraft(draft, local)).resolves.toBeUndefined();
    expect(backing.has('queue:' + draft.envelope.attemptId)).toBe(true);
  });

  it('blocks normal new practices at 50 unconfirmed rows, but still allows settling active drafts', async () => {
    seedQueue(backing, 50, 'pending');
    const { probeStorage, saveDraft } = await import('./database');
    await expect(probeStorage()).rejects.toThrow(/50 saved practices/);
    const draft = freezeDraft(
      createDraft(local.bundle, activity, '00000000-0000-4000-8000-000000000001'),
      activity,
      local.bundle.settings,
      'STOPPED',
    );
    await expect(saveDraft(draft, local)).rejects.toThrow(/50 saved practices/);
    await expect(saveDraft(draft, local, { allowSettling: true })).resolves.toBeUndefined();
    expect(backing.has('queue:' + draft.envelope.attemptId)).toBe(true);
  });

  it('keeps an already-committed terminal draft immutable against duplicate terminal writes', async () => {
    const { readLocal, saveDraft } = await import('./database');
    const first = freezeDraft(
      createDraft(local.bundle, activity, '00000000-0000-4000-8000-000000000001'),
      activity,
      local.bundle.settings,
      'STOPPED',
    );
    await saveDraft(first, local);
    const second = {
      ...structuredClone(first),
      envelope: { ...structuredClone(first.envelope), endedAt: '2099-12-31T23:59:59.000Z' },
    };
    await saveDraft(second, local);
    const stored = await readLocal<typeof first>('draft:' + first.envelope.attemptId);
    expect(stored?.envelope.endedAt).toBe(first.envelope.endedAt);
  });
});
