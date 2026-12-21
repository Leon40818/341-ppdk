export const queueStates = [
  'pending',
  'sending',
  'synced',
  'needs_auth',
  'conflict',
  'invalid',
] as const;
export type QueueCounts = Record<(typeof queueStates)[number], number>;
export function DeviceSyncStatus({
  counts,
  activeSessionCount = 0,
}: {
  counts: QueueCounts;
  activeSessionCount?: number;
}) {
  const unconfirmed =
    counts.pending + counts.sending + counts.needs_auth + counts.conflict + counts.invalid;
  const attention = counts.needs_auth + counts.conflict + counts.invalid;
  return (
    <div className={`sync-summary${attention ? ' sync-summary--attention' : ''}`}>
      <p role="status">
        {unconfirmed
          ? `Unconfirmed: ${unconfirmed} · Needs attention: ${attention}`
          : 'Saved work is up to date'}
      </p>
      {activeSessionCount > 0 && (
        <p className="muted">
          {activeSessionCount} {activeSessionCount === 1 ? 'open session' : 'open sessions'} on this
          device
        </p>
      )}
    </div>
  );
}
