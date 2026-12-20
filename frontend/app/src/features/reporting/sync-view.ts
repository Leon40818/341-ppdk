import type { QueueEntry } from '../../storage/database';
import { queueStates, type QueueCounts } from '../../components/DeviceSyncStatus';
export type SyncFilter = 'unconfirmed' | 'attention' | 'sent';
export function isSent(row: QueueEntry) {
  return (
    row.state === 'synced' &&
    row.receipt?.attemptId === row.envelope.attemptId &&
    row.receipt.contextId === row.envelope.contextId &&
    row.receipt.studentId === row.studentId
  );
}
export function needsAttention(row: QueueEntry) {
  return ['needs_auth', 'conflict', 'invalid'].includes(row.state);
}
export function filterSyncRows(rows: QueueEntry[], filter: SyncFilter) {
  if (filter === 'sent') return rows.filter(isSent);
  if (filter === 'attention') return rows.filter(needsAttention);
  return rows.filter((row) => !isSent(row));
}
export function syncCounts(rows: QueueEntry[]): QueueCounts {
  const counts = Object.fromEntries(queueStates.map((state) => [state, 0])) as QueueCounts;
  for (const row of rows) counts[row.state === 'synced' && !isSent(row) ? 'pending' : row.state]++;
  return counts;
}
export function queueStateLabel(state: QueueEntry['state']) {
  return {
    pending: 'Waiting to upload',
    sending: 'Uploading',
    synced: 'Sent',
    needs_auth: 'Original teacher sign-in needed',
    conflict: 'Record conflict · review needed',
    invalid: 'Record needs maintenance',
  }[state];
}
export function queueLabel(row: QueueEntry) {
  if (row.state === 'synced')
    return isSent(row) ? 'Sent · receipt saved' : 'Confirmation needs checking';
  if (row.state === 'pending') return row.error ? 'Upload not confirmed' : 'Waiting to upload';
  return queueStateLabel(row.state);
}
