import { StudentBreadcrumb, StudentWorkspaceNav } from '../../components/StudentWorkspaceNav';
import { readCachedStudent, rememberStudent } from '../shared/student-cache';
import { ErrorDetails } from '../../components/ErrorDetails';
import { AttemptList } from '../../components/AttemptList';
import { ReportFilter } from '../../components/ReportFilter';
import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import { api } from '../../api/client';
import type { Dispatch, KeyboardEvent, SetStateAction } from 'react';
import { useQuery } from '../../api/useQuery';
import { Button } from '../../components/Button';
import {
  Dialog,
  FieldValidationCallout,
  Identity,
  Notice,
  Panel,
  Pagination,
} from '../../components/ui';
import { ReportMetrics, ReportMetricsSkeleton } from '../../components/ReportMetrics';
import { queueStates } from '../../components/DeviceSyncStatus';
import { navigate } from '../../routes/navigation';
import { useOwnedQueue } from '../../storage/useOwnedQueue';
import { ownedQueue, type QueueEntry } from '../../storage/database';
import { retryOwnedQueue } from '../../storage/queue-commands';
import { AttemptDetail } from './AttemptDetail';
import { localeBadge, localeLabel } from '../shared/ActivityPresentation';
import { isSent, queueLabel, queueStateLabel, syncCounts } from './sync-view';
import {
  filterQuery,
  filterSearch,
  formatTime,
  parseFilter,
  type ReportFilter as Filter,
} from './filters';

const LazyReportCharts = lazy(() => import('./ReportCharts'));
type RecordsTab = 'confirmed' | 'unconfirmed';

export function Report({ studentId, path }: { studentId: string; path: string }) {
  let parsed: ReturnType<typeof parseFilter>;
  try {
    parsed = parseFilter(path.split('?')[1] ?? '');
  } catch (e) {
    return (
      <Notice
        title="Check the report filters"
        tone="warning"
        live="alert"
        action={
          <a className="button secondary" href={`/teacher/students/${studentId}/progress`}>
            Reset report filters
          </a>
        }
      >
        {e instanceof Error ? e.message : 'Invalid report link.'}
      </Notice>
    );
  }
  return <ReportBody studentId={studentId} parsed={parsed} path={path} />;
}
function ReportBody({
  studentId,
  parsed,
  path,
}: {
  studentId: string;
  parsed: ReturnType<typeof parseFilter>;
  path: string;
}) {
  const { filter, page, pageSize } = parsed;
  const filters = filterQuery(filter);
  const filterKey = JSON.stringify(filters);
  const identity = useQuery('report-student:' + studentId, async () => {
    const [student, catalog] = await Promise.all([api.student(studentId), api.activities()]);
    rememberStudent(student);
    return { student, catalog };
  });
  const [contextPage, setContextPage] = useState(0);
  const [contextPageSize, setContextPageSize] = useState(20);
  useEffect(() => {
    setContextPage(0);
  }, [filterKey]);
  const summary = useQuery('summary:' + studentId + filterKey, () =>
    api.summary(studentId, filters),
  );
  const contexts = useQuery(
    `contexts:${studentId}:${filterKey}:${contextPage}:${contextPageSize}`,
    () => api.contexts(studentId, { ...filters, page: contextPage, pageSize: contextPageSize }),
  );
  const attempts = useQuery(`attempts:${studentId}:${filterKey}:${page}:${pageSize}`, async () => ({
    ...(await api.attempts(studentId, { ...filters, page, pageSize })),
    readAt: new Date().toISOString(),
  }));
  const local = useOwnedQueue(identity.data?.student.ownerTeacherId, studentId);
  const needsAuthentication = [identity.error, summary.error, contexts.error, attempts.error].some(
    isAuthenticationRequired,
  );
  const [editing, setEditing] = useState<false | 'current' | 'custom'>(false);
  const [selected, setSelected] = useState<string>();
  const [recordsTab, setRecordsTab] = useState<RecordsTab>('confirmed');
  const recordsSectionRef = useRef<HTMLElement>(null);
  const unconfirmedTabRef = useRef<HTMLButtonElement>(null);
  const issueController = useLocalIssue(
    local,
    identity.data?.student.ownerTeacherId,
    unconfirmedTabRef,
  );
  const localView = localQueueView(local, !!identity.error);
  function apply(next: Filter, nextPage = 0, size = pageSize) {
    navigate(`/teacher/students/${studentId}/progress` + filterSearch(next, nextPage, size));
  }
  function refresh() {
    identity.reload();
    summary.reload();
    contexts.reload();
    attempts.reload();
    local.reload();
  }
  function jumpToUnconfirmedRecords() {
    setRecordsTab('unconfirmed');
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    recordsSectionRef.current?.scrollIntoView({
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
      block: 'start',
    });
    requestAnimationFrame(() => {
      unconfirmedTabRef.current?.focus({ preventScroll: true });
    });
  }
  return (
    <>
      <ReportIdentityHeader studentId={studentId} identity={identity} />
      <StudentWorkspaceNav studentId={studentId} active="Progress" />
      {needsAuthentication && (
        <Notice
          title="Sign in to refresh this report"
          tone="warning"
          live="alert"
          action={
            <a className="button secondary" href="/login?reauth=1">
              Sign in again
            </a>
          }
        >
          Your teacher session needs checking. Saved records stay on this device.
        </Notice>
      )}
      {new URLSearchParams(path.split('?')[1]).get('sessionClosed') === '1' && (
        <p className="report-session-note" role="status">
          Teaching session closed. Locally saved practices appear here after service confirmation.
        </p>
      )}
      <ReportToolbar
        key={filterKey}
        filter={filter}
        identity={identity}
        apply={apply}
        refresh={refresh}
      />
      <ReportSummary
        summary={summary}
        attempts={attempts.data}
        contexts={contexts.data}
        catalog={identity.data?.catalog.items}
        localView={localView}
        onJumpToUnconfirmed={jumpToUnconfirmedRecords}
      />
      <section id="session-history" aria-label="Session history">
        <ReportSessions
          contexts={contexts}
          path={path}
          page={contextPage}
          pageSize={contextPageSize}
          onPage={setContextPage}
          onPageSize={(size) => {
            setContextPage(0);
            setContextPageSize(size);
          }}
          setSelected={setSelected}
        />
      </section>
      <section
        id="confirmed-practices"
        ref={recordsSectionRef}
        aria-label="Confirmed practice records"
      >
        <ReportRecordsPanel
          activeTab={recordsTab}
          onTabChange={setRecordsTab}
          unconfirmedTabRef={unconfirmedTabRef}
          localView={localView}
          controller={issueController}
          attempts={attempts}
          identity={identity}
          filter={filter}
          page={page}
          pageSize={pageSize}
          apply={apply}
          setSelected={setSelected}
          setEditing={setEditing}
        />
      </section>
      {editing && (
        <ReportFilter
          applied={filter}
          initialRange={editing === 'custom' ? 'custom' : undefined}
          catalog={identity.data?.catalog.items ?? []}
          onClose={() => setEditing(false)}
          onApply={(next) => {
            apply(next);
            setEditing(false);
          }}
        />
      )}
      <ReportIssueDialog
        controller={issueController}
        ownerTeacherId={identity.data?.student.ownerTeacherId}
      />
      {selected && (
        <AttemptDetail
          attemptId={selected}
          quickView
          onClose={() => setSelected(undefined)}
          returnTo={path}
        />
      )}
    </>
  );
}

type Query<T> = ReturnType<typeof useQuery<T>>;
type IdentityData = {
  student: Awaited<ReturnType<typeof api.student>>;
  catalog: Awaited<ReturnType<typeof api.activities>>;
};
type LocalQuery = ReturnType<typeof useOwnedQueue>;
type EditMode = false | 'current' | 'custom';

function useLocalIssue(
  local: LocalQuery,
  ownerTeacherId: string | undefined,
  fallbackFocusRef?: React.RefObject<HTMLElement | null>,
) {
  const [localIssue, setLocalIssue] = useState<QueueEntry>();
  const issueTriggerRef = useRef<HTMLElement | null>(null);
  const returnToTrigger = useRef(false);
  const issueRetrying = useRef(false);
  const retryFocus = useRef(false);
  const [issueBusy, setIssueBusy] = useState(false);
  const [issueError, setIssueError] = useState('');
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    addEventListener('online', update);
    addEventListener('offline', update);
    return () => {
      removeEventListener('online', update);
      removeEventListener('offline', update);
    };
  }, []);
  useEffect(() => {
    if (!localIssue && returnToTrigger.current) {
      returnToTrigger.current = false;
      if (issueTriggerRef.current?.isConnected) {
        issueTriggerRef.current.focus();
      } else {
        fallbackFocusRef?.current?.focus();
      }
    }
  }, [fallbackFocusRef, localIssue]);
  useEffect(() => {
    if (!issueBusy && retryFocus.current) {
      retryFocus.current = false;
      document.querySelector<HTMLButtonElement>('[data-issue-retry]')?.focus();
    }
  }, [issueBusy, localIssue]);
  function openIssue(row: QueueEntry, trigger?: HTMLElement | null) {
    issueTriggerRef.current = trigger ?? null;
    setIssueError('');
    setLocalIssue(row);
  }
  function closeIssue() {
    returnToTrigger.current = true;
    setLocalIssue(undefined);
  }
  async function retryIssue() {
    if (!localIssue || !ownerTeacherId || !navigator.onLine || issueRetrying.current) return;
    issueRetrying.current = true;
    retryFocus.current = true;
    setIssueBusy(true);
    setIssueError('');
    try {
      await retryOwnedQueue({
        ownerTeacherId,
        resumeNeedsAuth: true,
        attemptId: localIssue.envelope.attemptId,
      });
      const rows = await ownedQueue(ownerTeacherId);
      const refreshed = rows.find(
        (row) => row.envelope.attemptId === localIssue.envelope.attemptId,
      );
      local.reload();
      if (refreshed && isSent(refreshed)) {
        retryFocus.current = false;
        closeIssue();
      } else if (refreshed) setLocalIssue(refreshed);
      else setIssueError('The selected record is unavailable. The original record is kept.');
    } catch (error) {
      setIssueError(error instanceof Error ? error.message : 'The original record is kept.');
    } finally {
      issueRetrying.current = false;
      setIssueBusy(false);
    }
  }
  return {
    localIssue,
    openIssue,
    issueBusy,
    issueError,
    online,
    closeIssue,
    retryIssue,
  };
}
type LocalIssueController = ReturnType<typeof useLocalIssue>;

function ReportIdentityHeader({
  studentId,
  identity,
}: {
  studentId: string;
  identity: Query<IdentityData>;
}) {
  const cachedStudent = readCachedStudent(studentId);
  const displayStudent = identity.data?.student ?? cachedStudent;
  return (
    <>
      <StudentBreadcrumb
        studentId={studentId}
        studentAlias={displayStudent?.alias}
        active="Progress"
      />
      <Identity
        title="Progress"
        loading={identity.loading && !displayStudent}
        alias={displayStudent?.alias}
        avatarKey={displayStudent?.avatarKey}
        backHref="/teacher/students"
        backLabel="Back to students"
      />
    </>
  );
}

function ReportToolbar({
  filter,
  identity,
  apply,
  refresh,
}: {
  filter: Filter;
  identity: Query<IdentityData>;
  apply: (next: Filter, nextPage?: number, size?: number) => void;
  refresh: () => void;
}) {
  const [draft, setDraft] = useState(filter);
  const [filterError, setFilterError] = useState('');
  const startDateRef = useRef<HTMLInputElement>(null);
  const endDateRef = useRef<HTMLInputElement>(null);
  const invertedDates = Boolean(draft.start && draft.end && draft.start > draft.end);
  const startInvalid = Boolean(filterError && (!draft.start || invertedDates));
  const endInvalid = Boolean(filterError && (!draft.end || invertedDates));
  return (
    <>
      <form
        className="row report-toolbar report-toolbar-bar"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          try {
            filterQuery(draft);
            setFilterError('');
            apply(draft);
          } catch (error) {
            setFilterError(error instanceof Error ? error.message : 'Check the dates.');
            const inverted = Boolean(draft.start && draft.end && draft.start > draft.end);
            if (!draft.start || inverted) startDateRef.current?.focus();
            else endDateRef.current?.focus();
          }
        }}
      >
        <label>
          Reporting period
          <select
            aria-label="Reporting period"
            value={draft.range}
            onChange={(event) => {
              const range = event.target.value as Filter['range'];
              setDraft({ ...draft, range });
              setFilterError('');
            }}
          >
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="all">All dates</option>
            <option value="custom">Custom dates</option>
          </select>
        </label>
        <label>
          Activity
          <select
            aria-label="Reporting activity"
            value={draft.activityId}
            onChange={(event) => setDraft({ ...draft, activityId: event.target.value })}
          >
            <option value="">All activities</option>
            {identity.data?.catalog.items.map((activity) => (
              <option key={activity.id} value={activity.id}>
                {activity.title}
              </option>
            ))}
          </select>
        </label>
        {draft.range === 'custom' && (
          <>
            <label>
              Start date
              <input
                ref={startDateRef}
                type="date"
                aria-invalid={startInvalid || undefined}
                aria-describedby={startInvalid ? 'report-filter-error' : undefined}
                value={draft.start}
                onChange={(event) => {
                  setDraft({ ...draft, start: event.target.value });
                  setFilterError('');
                }}
              />
            </label>
            <label>
              End date
              <input
                ref={endDateRef}
                type="date"
                aria-invalid={endInvalid || undefined}
                aria-describedby={endInvalid ? 'report-filter-error' : undefined}
                value={draft.end}
                onChange={(event) => {
                  setDraft({ ...draft, end: event.target.value });
                  setFilterError('');
                }}
              />
            </label>
          </>
        )}
        <div className="report-toolbar-actions">
          <Button type="submit">Apply</Button>
          <Button type="button" variant="secondary" onClick={refresh}>
            Refresh
          </Button>
        </div>
        {filterError && (
          <div className="report-filter-callout-row">
            <FieldValidationCallout id="report-filter-error" message={filterError} />
          </div>
        )}
      </form>
      {filter.range === 'custom' && (
        <p className="muted report-applied-range">
          {filter.start} – {filter.end} (UTC+8) · Inclusive dates
        </p>
      )}
      {identity.error && (
        <Notice
          title="Profile unavailable"
          tone="danger"
          action={<Button onClick={identity.reload}>Retry profile</Button>}
        >
          <ReportError error={identity.error} />
        </Notice>
      )}
      {identity.data?.student.archived && <p className="badge">Archived · History is read only</p>}
    </>
  );
}
function isAuthenticationRequired(error: (Error & { status?: number }) | undefined) {
  return error?.status === 401;
}
function ReportError({ error }: { error: Error }) {
  return isAuthenticationRequired(error) ? error.message : <ErrorDetails error={error} />;
}
function needsLocalAttention(row: QueueEntry) {
  return ['needs_auth', 'conflict', 'invalid'].includes(row.state);
}
function localQueueView(local: LocalQuery, unavailable: boolean) {
  const ready = !unavailable && !local.loading && !local.error;
  const rows = ready ? (local.data ?? []) : [];
  const awaiting = rows.filter((row) => !isSent(row)).length;
  const attention = rows.filter(needsLocalAttention).length;
  const unknown = Boolean(unavailable || local.error);
  let status = 'Checking local records…';
  if (unknown) status = 'Local status: Unknown';
  else if (ready)
    status = awaiting
      ? `${awaiting} unconfirmed records · ${attention} need attention`
      : 'This browser has no unconfirmed records';
  return { ready, rows, awaiting, attention, unknown, status };
}
type LocalQueueView = ReturnType<typeof localQueueView>;

function ReportChartsSkeleton() {
  return (
    <div className="report-charts-skeleton" aria-hidden="true">
      <section className="panel">
        <h2>Planned session completion</h2>
        <p className="muted">Loading chart…</p>
      </section>
      <section className="panel">
        <h2>Question mastery balance</h2>
        <p className="muted">Loading chart…</p>
      </section>
    </div>
  );
}

function ReportSummary({
  summary,
  attempts,
  contexts,
  catalog,
  localView,
  onJumpToUnconfirmed,
}: {
  summary: Query<Awaited<ReturnType<typeof api.summary>>>;
  attempts?: Awaited<ReturnType<typeof api.attempts>>;
  contexts?: Awaited<ReturnType<typeof api.contexts>>;
  catalog?: IdentityData['catalog']['items'];
  localView: LocalQueueView;
  onJumpToUnconfirmed: () => void;
}) {
  return (
    <>
      <p className="summary-status" role="status">
        {summary.loading ? 'Loading confirmed summary…' : null}
      </p>
      {summary.loading && !summary.data && <ReportMetricsSkeleton />}
      {summary.error && (
        <Notice
          title="Summary unavailable"
          tone="danger"
          action={<Button onClick={summary.reload}>Retry summary</Button>}
        >
          <ReportError error={summary.error} />
        </Notice>
      )}
      {summary.data && (
        <>
          <ReportMetrics summary={summary.data} />
          <div className="report-summary-transition">
            <p className="muted report-time">Generated: {formatTime(summary.data.generatedAt)}</p>
            {localView.ready && localView.awaiting > 0 && (
              <button
                type="button"
                className={`report-unconfirmed-jump${localView.attention > 0 ? ' report-unconfirmed-jump--attention' : ''}`}
                data-testid="unconfirmed-jump-badge"
                onClick={onJumpToUnconfirmed}
              >
                <span>
                  {localView.awaiting} unconfirmed on this device
                  {localView.attention > 0 ? ` · ${localView.attention} need attention` : ''}
                </span>
                <span aria-hidden="true">↓</span>
              </button>
            )}
          </div>
          <Suspense fallback={<ReportChartsSkeleton />}>
            <LazyReportCharts
              summary={summary.data}
              attempts={attempts}
              contexts={contexts}
              catalog={catalog}
            />
          </Suspense>
        </>
      )}
      {!summary.data && localView.ready && localView.awaiting > 0 && (
        <div className="report-summary-transition">
          <button
            type="button"
            className={`report-unconfirmed-jump${localView.attention > 0 ? ' report-unconfirmed-jump--attention' : ''}`}
            data-testid="unconfirmed-jump-badge"
            onClick={onJumpToUnconfirmed}
          >
            <span>
              {localView.awaiting} unconfirmed on this device
              {localView.attention > 0 ? ` · ${localView.attention} need attention` : ''}
            </span>
            <span aria-hidden="true">↓</span>
          </button>
        </div>
      )}
    </>
  );
}
const slotStatusLabels = {
  completed: 'Completed',
  finished_with_skips: 'Finished with skips',
  ended_early: 'Ended early',
  unstarted: 'Unstarted',
} as const;
const slotStatusClasses = {
  completed: 'badge success',
  finished_with_skips: 'badge warning',
  ended_early: 'badge outcome-unfinished',
  unstarted: 'badge outcome-unstarted',
} as const;

function ReportSessions({
  contexts,
  path,
  page,
  pageSize,
  onPage,
  onPageSize,
  setSelected,
}: {
  contexts: Query<Awaited<ReturnType<typeof api.contexts>>>;
  path: string;
  page: number;
  pageSize: number;
  onPage: (next: number) => void;
  onPageSize: (size: number) => void;
  setSelected: Dispatch<SetStateAction<string | undefined>>;
}) {
  return (
    <Panel title="Session history">
      <p className="muted">Learning sessions ordered newest first.</p>
      {contexts.loading && <p role="status">Loading session history…</p>}
      {contexts.error && (
        <Notice
          title="Session history unavailable"
          tone="danger"
          action={<Button onClick={contexts.reload}>Retry sessions</Button>}
        >
          <ReportError error={contexts.error} />
        </Notice>
      )}
      {contexts.data && (
        <>
          {contexts.data.items.length > 0 ? (
            <div className="session-history-list">
              {contexts.data.items.map((sessionItem) => (
                <article
                  className="session-history-card"
                  key={sessionItem.contextId}
                  data-context-id={sessionItem.contextId}
                >
                  <div className="session-history-head">
                    <div className="activity-row-heading">
                      <h3>Session {sessionItem.contextId.slice(0, 8)}</h3>
                      <span className={sessionItem.status === 'ACTIVE' ? 'badge info' : 'badge'}>
                        {sessionItem.status === 'ACTIVE' ? 'Active' : 'Closed'}
                      </span>
                      <span
                        className="badge locale-badge"
                        aria-label={`Language: ${localeLabel(sessionItem.language)}`}
                      >
                        {localeBadge(sessionItem.language)}
                      </span>
                    </div>
                    <p className="session-history-counts">
                      <strong>
                        {sessionItem.completedActivityCount} / {sessionItem.plannedActivityCount}{' '}
                        completed
                      </strong>{' '}
                      · {sessionItem.unstartedActivityCount} unstarted
                    </p>
                  </div>
                  <p className="muted session-history-times">
                    Started {formatTime(sessionItem.activatedAt)}
                    {sessionItem.closedAt
                      ? ` · Closed ${formatTime(sessionItem.closedAt)}`
                      : ' · Session currently open'}
                  </p>
                  <ol className="session-slot-list">
                    {sessionItem.activities.map((slot) => (
                      <li className="session-slot-row" key={slot.position}>
                        <div className="session-slot-title">
                          <span className="step-number">{slot.position}</span>
                          <span lang={sessionItem.language === 'ms' ? 'ms' : undefined}>
                            <strong>{slot.title}</strong>
                          </span>
                        </div>
                        <span className={slotStatusClasses[slot.status]}>
                          {slotStatusLabels[slot.status]}
                        </span>
                        <div className="session-slot-actions">
                          {slot.attemptId ? (
                            <>
                              <Button
                                variant="secondary"
                                aria-label={`Inspect slot: ${slot.title} in session ${sessionItem.contextId.slice(0, 8)}`}
                                onClick={() => setSelected(slot.attemptId!)}
                              >
                                Inspect slot
                              </Button>
                              <a
                                className="button quiet"
                                href={`/teacher/attempts/${slot.attemptId}?returnTo=${encodeURIComponent(path)}`}
                              >
                                Full detail
                              </a>
                            </>
                          ) : (
                            <span className="muted">Not started</span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ol>
                </article>
              ))}
            </div>
          ) : (
            <div className="empty">
              <h3>
                {contexts.data.total > 0
                  ? 'No sessions on this page'
                  : 'No activated sessions in this period'}
              </h3>
              <p className="muted">
                Prepared sessions appear here once learning is started on a device.
              </p>
              {contexts.data.total > 0 && (
                <Button onClick={() => onPage(0)}>Back to first page</Button>
              )}
            </div>
          )}
          <Pagination
            page={page}
            pageSize={pageSize}
            total={contexts.data.total}
            onPage={onPage}
            onPageSize={onPageSize}
          />
        </>
      )}
    </Panel>
  );
}

function ReportRecordsPanel({
  activeTab,
  onTabChange,
  unconfirmedTabRef,
  localView,
  controller,
  attempts,
  identity,
  filter,
  page,
  pageSize,
  apply,
  setSelected,
  setEditing,
}: {
  activeTab: RecordsTab;
  onTabChange: (next: RecordsTab) => void;
  unconfirmedTabRef: React.RefObject<HTMLButtonElement | null>;
  localView: LocalQueueView;
  controller: LocalIssueController;
  attempts: Query<Awaited<ReturnType<typeof api.attempts>> & { readAt: string }>;
  identity: Query<IdentityData>;
  filter: Filter;
  page: number;
  pageSize: number;
  apply: (next: Filter, nextPage?: number, size?: number) => void;
  setSelected: Dispatch<SetStateAction<string | undefined>>;
  setEditing: Dispatch<SetStateAction<EditMode>>;
}) {
  const confirmedTabId = useId();
  const unconfirmedTabId = useId();
  const confirmedPanelId = useId();
  const unconfirmedPanelId = useId();
  const confirmedTabRef = useRef<HTMLButtonElement>(null);
  const counts = syncCounts(localView.rows);
  const unconfirmedRows = localView.rows.filter((row) => !isSent(row));

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (
      event.key !== 'ArrowRight' &&
      event.key !== 'ArrowLeft' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return;
    }
    event.preventDefault();
    let next: RecordsTab = activeTab;
    if (event.key === 'Home') next = 'confirmed';
    else if (event.key === 'End') next = 'unconfirmed';
    else next = activeTab === 'confirmed' ? 'unconfirmed' : 'confirmed';
    onTabChange(next);
    if (next === 'confirmed') confirmedTabRef.current?.focus();
    else unconfirmedTabRef.current?.focus();
  }

  return (
    <Panel title={activeTab === 'confirmed' ? 'Confirmed practices' : 'Unconfirmed on this device'}>
      <div
        className="report-records-tablist"
        role="tablist"
        aria-label="Practice record categories"
        onKeyDown={handleTabKeyDown}
      >
        <button
          ref={confirmedTabRef}
          type="button"
          role="tab"
          id={confirmedTabId}
          aria-controls={confirmedPanelId}
          className="report-records-tab"
          aria-selected={activeTab === 'confirmed'}
          tabIndex={activeTab === 'confirmed' ? 0 : -1}
          onClick={() => onTabChange('confirmed')}
        >
          <span>Confirmed practices</span>
          {attempts.data && <span className="report-tab-count">{attempts.data.total}</span>}
        </button>
        <button
          ref={unconfirmedTabRef}
          type="button"
          role="tab"
          id={unconfirmedTabId}
          aria-controls={unconfirmedPanelId}
          className="report-records-tab"
          aria-selected={activeTab === 'unconfirmed'}
          tabIndex={activeTab === 'unconfirmed' ? 0 : -1}
          onClick={() => onTabChange('unconfirmed')}
        >
          <span>Unconfirmed on this device</span>
          {localView.awaiting > 0 && (
            <span
              className={`report-tab-count${localView.attention > 0 ? ' report-tab-count--attention' : ''}`}
            >
              {localView.awaiting}
            </span>
          )}
        </button>
      </div>

      <div
        id={confirmedPanelId}
        role="tabpanel"
        aria-labelledby={confirmedTabId}
        hidden={activeTab !== 'confirmed'}
        tabIndex={activeTab === 'confirmed' && !attempts.data?.items.length ? 0 : undefined}
      >
        <div className="report-tabpanel-body">
          {attempts.loading && <p role="status">Loading confirmed attempts…</p>}
          {attempts.error && (
            <Notice
              title="Attempt list unavailable"
              tone="danger"
              action={<Button onClick={attempts.reload}>Retry attempts</Button>}
            >
              <ReportError error={attempts.error} />
            </Notice>
          )}
          {attempts.data && (
            <>
              <AttemptList
                items={attempts.data.items}
                catalog={identity.data?.catalog.items ?? []}
                onQuickView={setSelected}
              />
              {!attempts.data.items.length && (
                <ReportEmpty
                  total={attempts.data.total}
                  filter={filter}
                  apply={apply}
                  setEditing={setEditing}
                />
              )}
              <Pagination
                page={page}
                pageSize={pageSize}
                total={attempts.data.total}
                onPage={(next) => apply(filter, next)}
                onPageSize={(size) => apply(filter, 0, size)}
              />
            </>
          )}
        </div>
      </div>

      <div
        id={unconfirmedPanelId}
        role="tabpanel"
        data-surface="S-10"
        aria-labelledby={unconfirmedTabId}
        hidden={activeTab !== 'unconfirmed'}
        tabIndex={activeTab === 'unconfirmed' && unconfirmedRows.length === 0 ? 0 : undefined}
      >
        <div className="report-tabpanel-body">
          <div
            className={`report-unconfirmed-header${localView.attention ? ' report-unconfirmed-header--attention' : ''}`}
          >
            <div>
              <p role="status">{localView.status}</p>
              <p className="muted">
                {localView.unknown
                  ? 'Local queue: Unknown'
                  : `${localView.awaiting} records await confirmation for this student on this device.`}
              </p>
            </div>
            {localView.ready && localView.awaiting > 0 && (
              <a className="button secondary" href="/teacher/sync">
                Open Sync
              </a>
            )}
          </div>
          {localView.ready && (
            <>
              {localView.awaiting > 0 ? (
                <>
                  <dl className="report-local-counts">
                    {queueStates.map((state) => (
                      <div key={state}>
                        <dt>{queueStateLabel(state)}</dt>
                        <dd>{counts[state]}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="report-unconfirmed-list">
                    {unconfirmedRows.map((row) => (
                      <div className="report-local-issue" key={row.envelope.attemptId}>
                        <div className="report-local-issue-meta">
                          <strong>{row.title}</strong>
                          <span className="muted">
                            {queueLabel(row)} · Occurred {formatTime(row.envelope.endedAt)}
                          </span>
                        </div>
                        {(needsLocalAttention(row) || row.state === 'pending') && (
                          <Button
                            variant="secondary"
                            onClick={(event) => controller.openIssue(row, event.currentTarget)}
                          >
                            Review issue
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="empty">
                  <h3>No unconfirmed records on this device</h3>
                  <p className="muted">
                    Saved practices waiting for service confirmation on this browser appear here.
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </Panel>
  );
}
function ReportEmpty({
  total,
  filter,
  apply,
  setEditing,
}: {
  total: number;
  filter: Filter;
  apply: (filter: Filter) => void;
  setEditing: Dispatch<SetStateAction<EditMode>>;
}) {
  let title = 'No records match these filters';
  if (total) title = 'No records on this page';
  else if (filter.range === 'all' && !filter.activityId) title = 'No confirmed records yet';
  return (
    <div className="empty">
      <h3>{title}</h3>
      <p className="muted">Confirmed practices for this student will appear here.</p>
      {total > 0 ? (
        <Button onClick={() => apply(filter)}>Back to first page</Button>
      ) : (
        (filter.range !== 'all' || !!filter.activityId) && (
          <Button onClick={() => setEditing('current')}>Change filters</Button>
        )
      )}
    </div>
  );
}
function ReportIssueDialog({
  controller,
  ownerTeacherId,
}: {
  controller: LocalIssueController;
  ownerTeacherId: string | undefined;
}) {
  const { localIssue, issueBusy, closeIssue, issueError, online, retryIssue } = controller;
  return (
    <>
      {localIssue && (
        <Dialog
          size="wide"
          initialFocus="heading"
          title="Sync record detail"
          surfaceId="S-11"
          busy={issueBusy}
          onClose={closeIssue}
        >
          <p>
            {localIssue.title} · {queueLabel(localIssue)}
          </p>
          <p>
            Practice {localIssue.envelope.attemptId.slice(0, 8)} · Occurred:{' '}
            {formatTime(localIssue.envelope.endedAt)}
          </p>
          <p>{localIssue.error ?? 'Saved practice record on this device.'}</p>
          {issueError && (
            <Notice title="Action not confirmed" tone="warning" live="alert">
              {issueError}
            </Notice>
          )}
          <div className="actions">
            {(localIssue.state === 'pending' || localIssue.state === 'needs_auth') && (
              <Button
                data-issue-retry
                pending={issueBusy}
                disabled={!online || !ownerTeacherId}
                onClick={() => void retryIssue()}
              >
                Retry this record
              </Button>
            )}
            {!issueBusy && localIssue.state === 'needs_auth' && (
              <a className="button primary" href="/login?reauth=1&amp;returnTo=%2Fteacher%2Fsync">
                Sign in as original teacher
              </a>
            )}
            {!issueBusy && (
              <a className="button secondary" href="/teacher/sync">
                Open sync center
              </a>
            )}
          </div>
        </Dialog>
      )}
    </>
  );
}
