import { realmName } from './realm';
type Owner = string | symbol;
let lease: { contextId: string; owner: Owner; release: () => void } | undefined;
let pending:
  { contextId: string; owner: Owner; promise: Promise<void>; active: boolean } | undefined;
export async function acquireLearningLock(
  contextId: string,
  owner: Owner = 'learning',
  options?: { borrow?: boolean; lockScope?: string },
): Promise<boolean> {
  if (!navigator.locks) throw new Error('This browser does not support the learning lock.');
  if (lease?.contextId === contextId) {
    if (!options?.borrow) lease.owner = owner;
    return false;
  }
  if (pending && !pending.active) {
    await pending.promise.catch(() => undefined);
  }
  if (lease?.contextId === contextId) {
    if (!options?.borrow) lease.owner = owner;
    return false;
  }
  if (pending?.contextId === contextId && pending.active) {
    if (!options?.borrow) pending.owner = owner;
    await pending.promise;
    return false;
  }
  if (lease || pending) throw new Error('Another arrangement is already open in this tab.');
  const acquisition = { contextId, owner, promise: Promise.resolve(), active: true };
  const lockName = options?.lockScope
    ? realmName('ppdk.learning-device.' + options.lockScope)
    : realmName('ppdk.learning-device');
  acquisition.promise = new Promise<void>((resolve, reject) => {
    void navigator.locks
      .request(lockName, { ifAvailable: true }, async (lock) => {
        if (!lock) {
          reject(new Error('Learning is open in another tab. Return to that tab, then retry.'));
          return;
        }
        if (!acquisition.active) {
          reject(new Error('The preparation has closed. Retry from the current view.'));
          return;
        }
        await new Promise<void>((release) => {
          lease = { contextId, owner: acquisition.owner, release };
          resolve();
        });
      })
      .catch(reject);
  });
  pending = acquisition;
  try {
    await acquisition.promise;
    return true;
  } finally {
    if (pending === acquisition) pending = undefined;
  }
}
export function releaseLearningLock(owner?: Owner) {
  if (pending && (owner === undefined || pending.owner === owner)) pending.active = false;
  if (owner !== undefined && lease?.owner !== owner) return;
  lease?.release();
  lease = undefined;
}
if (typeof addEventListener === 'function') {
  addEventListener('pagehide', () => releaseLearningLock());
  addEventListener('pageshow', (event) => {
    if ((event as PageTransitionEvent).persisted) location.reload();
  });
}
