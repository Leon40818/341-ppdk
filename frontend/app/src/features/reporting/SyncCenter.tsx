import { ErrorDetails } from '../../components/ErrorDetails';
import { DeviceSyncStatus } from '../../components/DeviceSyncStatus';
import { useEffect, useRef, useState } from 'react';
import type { Session } from '../../api/types';
import { api } from '../../api/client';
import { useQuery } from '../../api/useQuery';
import { Button } from '../../components/Button';
import { Dialog, Identity, Notice } from '../../components/ui';
import {
  allLocal,
  ownedQueue,
  saveLocal,
  type LocalContext,
  type QueueEntry,
} from '../../storage/database';
import { reconcileClosedContext, settleContextDrafts } from '../../storage/session-handover';
import { retryOwnedQueue } from '../../storage/queue-commands';
import { formatTime } from './filters';
import {
  isSent,
  needsAttention,
  filterSyncRows,
  syncCounts,
  queueLabel,
  type SyncFilter,
} from './sync-view';

class SessionCheckError extends Error {
  status?: number;
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : 'Teacher session could not be verified.');
    this.status = cause instanceof Error && 'status' in cause ? Number(cause.status) : undefined;
  }
}

type TeacherSession = Extract<Session, { mode: 'TEACHER' }>;
function offlineTeacher(
  teacherId: string,
  previous: TeacherSession | undefined,
  error: unknown,
): TeacherSession {
  if (
    navigator.onLine ||
    previous?.teacherId !== teacherId ||
    !(Date.parse(previous.expiresAt) > Date.now())
  )
    throw new SessionCheckError(error);
  return previous;
}
async function readTeacherSession(
  teacherId: string,
  previous: TeacherSession | undefined,
  invalidate: () => void,
): Promise<TeacherSession> {
  let session: Session;
  try {
    session = await api.session();
  } catch (error) {
    const status = error instanceof Error && 'status' in error ? Number(error.status) : undefined;
    if (status === 401 || status === 403) {
      invalidate();
      throw new SessionCheckError(error);
    }
    session = offlineTeacher(teacherId, previous, error);
  }
  if (
    session.mode !== 'TEACHER' ||
    session.teacherId !== teacherId ||
    !(Date.parse(session.expiresAt) > Date.now())
  ) {
    invalidate();
    throw new SessionCheckError(new Error('The original teacher must sign in online.'));
  }
  return session;
}

function useOwnedSyncData(teacherId: string, syncBusy: { current: boolean }) {
  // Only reuse an identity verified during this mounted view when the browser is offline.
  // This preserves access to its already-scoped local queue; it is not an offline login.
  const verifiedSession = useRef<Extract<Session, { mode: 'TEACHER' }> | undefined>(undefined);
  const generation = useRef(0);
  const identityEpoch = useRef(0);
  const [authorized, setAuthorized] = useState(false);
  const authorizedRef = useRef(false);
  const [expiresAt, setExpiresAt] = useState<number>();
  const result = useQuery('sync-center:' + teacherId, async () => {
    const request = ++generation.current;
    const current = () => request === generation.current;
    const invalidate = () => {
      if (current()) {
        verifiedSession.current = undefined;
        identityEpoch.current++;
        authorizedRef.current = false;
        setAuthorized(false);
        setExpiresAt(undefined);
      }
    };
    const session = await readTeacherSession(teacherId, verifiedSession.current, invalidate);
    if (current()) {
      verifiedSession.current = session;
      authorizedRef.current = true;
      setAuthorized(true);
      setExpiresAt(Date.parse(session.expiresAt));
    }
    const [rows, contexts] = await Promise.all([
      ownedQueue(session.teacherId),
      allLocal<LocalContext>('context:'),
    ]);
    return {
      session,
      rows,
      contexts: contexts.filter(
        (local) =>
          local.info.ownerTeacherId === session.teacherId && local.info.status !== 'CLOSED',
      ),
    };
  });
  useEffect(
    () => () => {
      generation.current++;
      identityEpoch.current++;
      authorizedRef.current = false;
    },
    [teacherId],
  );
  useEffect(() => {
    if (!expiresAt) return;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const remaining = expiresAt - Date.now();
      if (remaining > 0) {
        timer = setTimeout(schedule, Math.min(remaining, 2147483647));
        return;
      }
      generation.current++;
      identityEpoch.current++;
      verifiedSession.current = undefined;
      authorizedRef.current = false;
      setAuthorized(false);
      setExpiresAt(undefined);
      result.reload();
    };
    schedule();
    return () => clearTimeout(timer);
  }, [expiresAt, result.reload]);
  useEffect(() => {
    const change = () => result.reload();
    const storageChange = () => {
      if (!syncBusy.current) result.reload();
    };
    addEventListener('ppdk-storage', storageChange);
    addEventListener('online', change);
    addEventListener('offline', change);
    return () => {
      removeEventListener('ppdk-storage', storageChange);
      removeEventListener('online', change);
      removeEventListener('offline', change);
    };
  }, [result.reload]);
  return { ...result, authorized, authorizedRef, identityEpoch };
}
function useHandoverClosure({
  busy,
  setBusy,
  setError,
  reload,
  authorized,
  identityEpoch,
}: {
  authorized: { current: boolean };
  identityEpoch: { current: number };
  busy: boolean;
  setBusy: (value: boolean) => void;
  setError: (value: string) => void;
  reload: () => void;
}) {
  const [closing, setClosing] = useState<LocalContext>();
  const [closureUnknown, setClosureUnknown] = useState(false);
  async function closeKnown() {
    if (!authorized.current || !closing || busy) return;
    const epoch = identityEpoch.current;
    const current = () => authorized.current && identityEpoch.current === epoch;
    setBusy(true);
    setError('');
    try {
      await settleContextDrafts(closing, current);
      if (!current()) return;
      const info = await api.context(closing.info.contextId);
      if (!current()) return;
      if (info.status === 'CLOSED') {
        await reconcileClosedContext(closing, info, current);
        if (!current()) return;
        setClosing(undefined);
        setClosureUnknown(false);
        reload();
        return;
      }
      await saveLocal('context:' + closing.info.contextId, {
        ...closing,
        info,
        closeUnknown: false,
      });
      setClosing(undefined);
      setClosureUnknown(false);
      reload();
      setError(
        'Saved drafts are sealed locally. Use End & release in Classroom to close active tablet sessions.',
      );
    } catch (e) {
      if (!current()) return;
      setClosureUnknown(true);
      const detail = e instanceof Error ? e.message : 'The original records are kept.';
      setError('Session check is unconfirmed. Original records are kept. ' + detail);
    } finally {
      setBusy(false);
    }
  }
  async function checkClosure() {
    if (!authorized.current || !closing || busy) return;
    const epoch = identityEpoch.current;
    const current = () => authorized.current && identityEpoch.current === epoch;
    setBusy(true);
    setError('');
    try {
      const info = await api.context(closing.info.contextId);
      if (!current()) return;
      if (
        info.contextId !== closing.info.contextId ||
        info.ownerTeacherId !== closing.info.ownerTeacherId ||
        info.studentId !== closing.info.studentId
      )
        throw new Error('The same saved session could not be verified.');
      if (info.status === 'CLOSED') {
        await reconcileClosedContext(closing, info, current);
        if (!current()) return;
        setClosing(undefined);
        setClosureUnknown(false);
        reload();
        return;
      }
      if (!current()) return;
      const updated = { ...closing, info, closeUnknown: false };
      await saveLocal('context:' + closing.info.contextId, updated);
      if (!current()) return;
      setClosing(updated);
      setClosureUnknown(false);
      reload();
      setError(
        'This learning session is still open. Review the saved practices before retrying the close.',
      );
    } catch (e) {
      if (!current()) return;
      setError(
        e instanceof Error
          ? e.message
          : 'Closure is still unconfirmed. Reconnect and check the same session.',
      );
    } finally {
      setBusy(false);
    }
  }
  return { closing, setClosing, closureUnknown, setClosureUnknown, closeKnown, checkClosure };
}
function useSyncCenter(teacherId: string) {
  const [selected, setSelected] = useState<QueueEntry>();
  const [busy, setBusy] = useState(false);
  const [retryingAttempt, setRetryingAttempt] = useState<string>();
  const syncBusy = useRef(false);
  const retryFocus = useRef(false);
  const [error, setError] = useState('');
  const result = useOwnedSyncData(teacherId, syncBusy);
  const { closing, setClosing, closureUnknown, setClosureUnknown, closeKnown, checkClosure } =
    useHandoverClosure({
      busy,
      setBusy,
      setError,
      reload: result.reload,
      authorized: result.authorizedRef,
      identityEpoch: result.identityEpoch,
    });
  useEffect(() => {
    if (busy || !retryFocus.current) return;
    retryFocus.current = false;
    if (selected) document.querySelector<HTMLElement>('dialog[data-surface="S-11"] h2')?.focus();
  }, [busy, selected]);
  useEffect(() => {
    if (!result.authorized) {
      setSelected(undefined);
      setClosing(undefined);
      setClosureUnknown(false);
    }
  }, [result.authorized]);
  async function refreshSelectedRecord(
    attemptId: string,
    ownerTeacherId: string,
    current: () => boolean,
  ) {
    const rows = await ownedQueue(ownerTeacherId);
    if (!current()) return;
    const refreshed = rows.find((row) => row.envelope.attemptId === attemptId);
    if (!refreshed) setError('The selected record is unavailable. The original record is kept.');
    else
      setSelected((previous) => {
        if (!current() || previous?.envelope.attemptId !== attemptId) return previous;
        return refreshed.state === 'synced' &&
          refreshed.receipt?.attemptId === attemptId &&
          refreshed.receipt.contextId === refreshed.envelope.contextId
          ? undefined
          : refreshed;
      });
  }
  async function sync(attemptId?: string) {
    if (!result.authorized || !result.data || busy || syncBusy.current || !navigator.onLine) return;
    syncBusy.current = true;
    setBusy(true);
    setRetryingAttempt(attemptId);
    retryFocus.current = !!attemptId;
    setError('');
    const ownerTeacherId = result.data.session.teacherId;
    const epoch = result.identityEpoch.current;
    const current = () => result.authorizedRef.current && result.identityEpoch.current === epoch;
    try {
      await retryOwnedQueue({
        ownerTeacherId,
        resumeNeedsAuth: true,
        attemptId,
      });
      if (attemptId) await refreshSelectedRecord(attemptId, ownerTeacherId, current);
    } catch (e) {
      if (!current()) return;
      setError(
        e instanceof Error ? e.message : 'Sync could not run. The original records are kept.',
      );
    } finally {
      syncBusy.current = false;
      setRetryingAttempt(undefined);
      setBusy(false);
      result.reload();
    }
  }
  return {
    result,
    selected,
    setSelected,
    closing,
    setClosing,
    closureUnknown,
    setClosureUnknown,
    busy,
    retryingAttempt,
    syncBusy,
    error,
    setError,
    sync,
    closeKnown,
    checkClosure,
  };
}
type SyncController = ReturnType<typeof useSyncCenter>;

export function SyncCenter({ teacherId }: { teacherId: string }) {
  const controller = useSyncCenter(teacherId);
  return (
    <>
      <SyncHeader controller={controller} />
      <SyncData controller={controller} />
      <SyncIssueDialog controller={controller} />
      <CloseHandoverDialog controller={controller} />
    </>
  );
}
function SyncHeader({ controller }: { controller: SyncController }) {
  const { result, busy, retryingAttempt, syncBusy, error, sync } = controller;
  return (
    <>
      <Identity
        title="This device’s sync"
        subtitle="Review open device sessions and upload saved practices."
      >
        {result.authorized &&
          result.data?.rows.some(
            (row) => row.state === 'pending' || row.state === 'needs_auth',
          ) && (
            <Button
              pending={busy && syncBusy.current && !retryingAttempt}
              onClick={() => void sync()}
              disabled={busy || !navigator.onLine || !result.data}
            >
              Sync now
            </Button>
          )}
      </Identity>
      {!navigator.onLine && (
        <p role="status">Offline · Saved records stay on this browser. Retry when connected.</p>
      )}
      {error && (
        <Notice title="Action not confirmed" tone="warning" live="alert">
          {error}
        </Notice>
      )}
      {result.loading && <p role="status">Reading local records…</p>}
      {result.error && (
        <Notice
          title={
            result.error instanceof SessionCheckError
              ? 'Teacher session unavailable'
              : 'Local status: Unknown'
          }
          tone="danger"
          action={<Button onClick={result.reload}>Retry</Button>}
        >
          <ErrorDetails error={result.error} />
        </Notice>
      )}
    </>
  );
}
function SyncData({ controller }: { controller: SyncController }) {
  const { result } = controller;
  const data = result.data;
  if (!data || !result.authorized) return null;
  return (
    <section className="panel sync-workspace" aria-label="Device sync workspace">
      <DeviceSyncStatus counts={syncCounts(data.rows)} activeSessionCount={data.contexts.length} />
      <KnownHandovers data={data} controller={controller} />
      <SyncQueue data={data} controller={controller} />
    </section>
  );
}
type SyncDataValue = NonNullable<SyncController['result']['data']>;
function SyncQueue({ data, controller }: { data: SyncDataValue; controller: SyncController }) {
  const { busy, retryingAttempt, sync, setSelected } = controller;
  const [filter, setFilter] = useState<SyncFilter>('unconfirmed');
  const rows = filterSyncRows(data.rows, filter);
  const emptyLabels = {
    unconfirmed: 'No unconfirmed records on this browser',
    attention: 'No records need your attention',
    sent: 'No sent practices on this browser',
  };
  return (
    <div className="sync-workspace-section sync-practices-section">
      <div className="sync-section-head">
        <h2>Saved practices</h2>
        <div className="sync-filters" role="group" aria-label="Saved practice filter">
          {(['unconfirmed', 'attention', 'sent'] as const).map((value) => (
            <Button
              key={value}
              variant="quiet"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {{ unconfirmed: 'Unconfirmed', attention: 'Needs attention', sent: 'Sent' }[value]} (
              {filterSyncRows(data.rows, value).length})
            </Button>
          ))}
        </div>
      </div>
      {!rows.length && (
        <div className="empty">
          <h3>{emptyLabels[filter]}</h3>
          <p className="muted">Confirmed practices appear in each student’s Progress report.</p>
        </div>
      )}
      {rows.length > 0 && (
        <div className="sync-table-wrap">
          <table className="sync-table">
            <thead>
              <tr>
                <th scope="col">Learner</th>
                <th scope="col">Activity</th>
                <th scope="col">Completed</th>
                <th scope="col">Status</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.envelope.attemptId}>
                  <th scope="row" data-label="Learner">
                    {row.alias}
                  </th>
                  <td data-label="Activity">{row.title}</td>
                  <td data-label="Completed">
                    {formatTime(row.envelope.endedAt)}
                    {isSent(row) && row.receipt && (
                      <small>Confirmed: {formatTime(row.receipt.receivedAt)}</small>
                    )}
                  </td>
                  <td data-label="Status">
                    <span className={`badge sync-state sync-state--${row.state}`}>
                      {queueLabel(row)}
                    </span>
                    {row.error && (
                      <small>
                        {needsAttention(row)
                          ? 'Review the issue before retrying.'
                          : 'Waiting to upload. You can also retry now.'}
                      </small>
                    )}
                  </td>
                  <td data-label="Action">
                    <div className="sync-row-actions">
                      {row.state === 'pending' && !!row.error && (
                        <Button
                          aria-label={`Retry ${row.title} for ${row.alias}`}
                          variant="secondary"
                          pending={retryingAttempt === row.envelope.attemptId}
                          disabled={busy || !navigator.onLine}
                          onClick={() => void sync(row.envelope.attemptId)}
                        >
                          Retry
                        </Button>
                      )}
                      {row.state === 'needs_auth' && (
                        <a
                          className="button secondary"
                          href="/login?reauth=1&amp;returnTo=%2Fteacher%2Fsync"
                        >
                          Sign in as original teacher
                        </a>
                      )}
                      {(['conflict', 'invalid'].includes(row.state) ||
                        (row.state === 'pending' && !!row.error)) && (
                        <Button
                          variant={row.state === 'pending' ? 'quiet' : 'secondary'}
                          disabled={busy}
                          onClick={() => setSelected(row)}
                        >
                          Inspect record
                        </Button>
                      )}
                      {row.state === 'sending' && <span>Uploading…</span>}
                      {row.state === 'pending' && !row.error && (
                        <span>
                          {navigator.onLine ? 'Waiting to upload' : 'Waiting for connection'}
                        </span>
                      )}
                      {isSent(row) && (
                        <Button variant="quiet" disabled={busy} onClick={() => setSelected(row)}>
                          View record
                        </Button>
                      )}
                      {row.state === 'synced' && !isSent(row) && (
                        <Button variant="secondary" onClick={() => setSelected(row)}>
                          Inspect confirmation
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
function KnownHandovers({ data, controller }: { data: SyncDataValue; controller: SyncController }) {
  const { setClosing, setClosureUnknown, setError } = controller;
  if (!data.contexts.length) return null;
  return (
    <div className="sync-workspace-section sync-sessions-section">
      <div className="sync-section-head">
        <h2>Open sessions on this device</h2>
        <span className="badge">{data.contexts.length}</span>
      </div>
      <div className="stack sync-session-list">
        {data.contexts.map((local) => (
          <article className="student-row sync-session-row" key={local.info.contextId}>
            <div className="grow">
              <h3>{local.bundle.student.alias}</h3>
              <p className="muted">
                {{ PREPARED: 'Prepared', ACTIVE: 'Active', CLOSED: 'Closed' }[local.info.status]} ·{' '}
                {local.bundle.activities.length}{' '}
                {local.bundle.activities.length === 1 ? 'activity' : 'activities'}
              </p>
            </div>
            <a className="button secondary" href="/teacher/classroom">
              Open Classroom
            </a>
            <Button
              variant="quiet"
              onClick={() => {
                setClosing(local);
                setClosureUnknown(!!local.closeUnknown);
                setError('');
              }}
            >
              Reconcile local session
            </Button>
          </article>
        ))}
      </div>
    </div>
  );
}
function SyncIssueDialog({ controller }: { controller: SyncController }) {
  const { result, selected, setSelected, busy, error, retryingAttempt, sync } = controller;
  return (
    <>
      {result.authorized && selected && (
        <Dialog
          size="wide"
          initialFocus="heading"
          title="Sync record detail"
          surfaceId="S-11"
          busy={busy}
          onClose={() => setSelected(undefined)}
        >
          <p>
            {selected.alias} · {selected.title} · {queueLabel(selected)}
          </p>
          <p>Completed: {formatTime(selected.envelope.endedAt)}</p>
          <p className="section-gap">{selected.error ?? 'Saved practice record on this device.'}</p>
          {error && (
            <Notice title="Action not confirmed" tone="warning" live="alert">
              {error}
            </Notice>
          )}
          <div className="actions">
            {selected.state === 'pending' && !!selected.error && (
              <Button
                pending={retryingAttempt === selected.envelope.attemptId}
                disabled={busy || !navigator.onLine}
                onClick={() => void sync(selected.envelope.attemptId)}
              >
                Retry this record
              </Button>
            )}
            {selected.state === 'needs_auth' && (
              <a className="button secondary" href="/login?reauth=1&amp;returnTo=%2Fteacher%2Fsync">
                Sign in as original teacher
              </a>
            )}
          </div>
          <details className="disclosure">
            <summary>Original record (read only)</summary>
            <pre className="evidence-json" tabIndex={0} aria-label="Retained envelope JSON">
              {JSON.stringify(selected.envelope, null, 2)}
            </pre>
          </details>
        </Dialog>
      )}
    </>
  );
}
function CloseHandoverDialog({ controller }: { controller: SyncController }) {
  const { result, closing, setClosing, busy, error, closureUnknown, closeKnown, checkClosure } =
    controller;
  return (
    <>
      {result.authorized && closing && (
        <Dialog
          title="Close this known session?"
          surfaceId="S-20"
          busy={busy}
          onClose={() => setClosing(undefined)}
        >
          <p>
            {closing.bundle.student.alias} ·{' '}
            {{ PREPARED: 'Prepared', ACTIVE: 'Active', CLOSED: 'Closed' }[closing.info.status]}
          </p>
          <p>
            Completed questions keep their saved answers, and any unfinished activity will be saved
            as ended early before closing this session.
          </p>
          {error && (
            <Notice title="Not closed" tone="warning" live="alert">
              {error}
            </Notice>
          )}
          <div className="actions">
            <Button
              data-safe
              variant="secondary"
              disabled={busy}
              onClick={() => setClosing(undefined)}
            >
              Keep session
            </Button>
            <Button
              pending={busy}
              onClick={() => void (closureUnknown ? checkClosure() : closeKnown())}
            >
              {closureUnknown ? 'Check closure status' : 'Save locally and close'}
            </Button>
          </div>
        </Dialog>
      )}
    </>
  );
}
