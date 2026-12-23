import { ErrorDetails } from '../../components/ErrorDetails';
import { useEffect, useId, useRef, useState } from 'react';
import { api, ApiError } from '../../api/client';
import type { DTO, Student } from '../../api/types';
import { useQuery } from '../../api/useQuery';
import { navigate } from '../../routes/navigation';
import { useNavigationGuard, type NavigationIntent } from '../../routes/useNavigationGuard';
import { Button } from '../../components/Button';
import { Avatar, Dialog, Icon, Identity, Notice, Pagination, Panel } from '../../components/ui';
import { localeBadge, localeLabel } from '../shared/ActivityPresentation';
import { rememberStudents } from '../shared/student-cache';
import { StudentEditor } from './StudentEditor';
import { ActivitySelection, PlanSummary } from './PlanEditor';
import { AssignTabletsDialog } from '../classroom/AssignTabletsDialog';
import { useOptionalClassroomEvents } from '../classroom/ClassroomEventContext';

export type StudentSortBy = 'createdAt' | 'alias' | 'lastActivityAt';
export type StudentSortDir = 'asc' | 'desc';

function parseStudentSortBy(raw: string | null): StudentSortBy {
  if (raw === 'alias' || raw === 'lastActivityAt' || raw === 'createdAt') return raw;
  return 'createdAt';
}

function parseStudentSortDir(raw: string | null): StudentSortDir {
  return raw === 'asc' ? 'asc' : 'desc';
}

function formatLatestActivity(iso?: string | null): string | undefined {
  if (!iso) return undefined;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return undefined;
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeZone: 'Asia/Kuala_Lumpur',
  }).format(new Date(ms));
}

function normalizeSearchQuery(raw: string): string {
  return [...raw.normalize('NFC').trim()].slice(0, 40).join('');
}

function clampSearchInput(raw: string): string {
  return [...raw].slice(0, 40).join('');
}

type StudentListState = {
  page: number;
  pageSize: number;
  archived: boolean;
  q: string;
  sortBy: StudentSortBy;
  sortDir: StudentSortDir;
};

export function Students() {
  const [listState, setListState] = useState<StudentListState>(() => {
    const params = new URLSearchParams(location.search);
    const parsedPage = Number(params.get('page'));
    const parsedSize = Number(params.get('pageSize'));
    return {
      page: Number.isFinite(parsedPage) && parsedPage > 0 ? Math.trunc(parsedPage) : 0,
      pageSize: [10, 20, 50].includes(parsedSize) ? parsedSize : 20,
      archived: params.get('archived') === '1',
      q: normalizeSearchQuery(params.get('q') ?? ''),
      sortBy: parseStudentSortBy(params.get('sortBy')),
      sortDir: parseStudentSortDir(params.get('sortDir')),
    };
  });
  const listStateRef = useRef(listState);
  listStateRef.current = listState;
  const { page, pageSize, archived: includeArchived, q: appliedQuery, sortBy, sortDir } = listState;
  const [searchInput, setSearchInput] = useState(appliedQuery);
  const [adding, setAdding] = useState(false);
  const [selectedMap, setSelectedMap] = useState<Map<string, Student>>(() => new Map());
  const [recipients, setRecipients] = useState<Student[]>();
  const switchedView = useRef(false);
  const searchInputId = useId();
  const sortById = useId();
  const sortDirId = useId();

  useEffect(() => {
    if (!switchedView.current) return;
    switchedView.current = false;
    document.querySelector<HTMLElement>('main h1')?.focus();
  }, [recipients]);

  function syncUrl(next: StudentListState) {
    const queryParams = new URLSearchParams({
      page: String(next.page),
      pageSize: String(next.pageSize),
      archived: next.archived ? '1' : '0',
    });
    if (next.q) queryParams.set('q', next.q);
    if (next.sortBy !== 'createdAt') queryParams.set('sortBy', next.sortBy);
    if (next.sortDir !== 'desc') queryParams.set('sortDir', next.sortDir);
    history.replaceState(history.state, '', location.pathname + '?' + queryParams);
  }

  function updateListState(patch: Partial<StudentListState>) {
    const next: StudentListState = { ...listStateRef.current, ...patch };
    listStateRef.current = next;
    setListState(next);
    syncUrl(next);
  }

  useEffect(() => {
    const normalized = normalizeSearchQuery(searchInput);
    if (normalized === appliedQuery) return;
    const timer = setTimeout(() => {
      updateListState({ page: 0, q: normalized });
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput, appliedQuery]);

  function clearSearch() {
    setSearchInput('');
    if (listStateRef.current.q !== '' || listStateRef.current.page !== 0) {
      updateListState({ page: 0, q: '' });
    }
  }

  const result = useQuery(
    `students:${page}:${pageSize}:${includeArchived}:${appliedQuery}:${sortBy}:${sortDir}`,
    () =>
      api.students({
        page,
        pageSize,
        includeArchived,
        ...(appliedQuery ? { q: appliedQuery } : {}),
        sortBy,
        sortDir,
      }),
  );
  useEffect(() => {
    const pageItems = result.data?.items;
    if (!pageItems) return;
    rememberStudents(pageItems);
    setSelectedMap((current) => {
      if (current.size === 0) return current;
      let changed = false;
      const next = new Map(current);
      for (const item of pageItems) {
        if (next.has(item.id)) {
          if (item.archived) {
            next.delete(item.id);
            changed = true;
          } else if (next.get(item.id) !== item) {
            next.set(item.id, item);
            changed = true;
          }
        }
      }
      return changed ? next : current;
    });
  }, [result.data]);
  const selectable = result.data?.items.filter((s) => !s.archived) ?? [];
  const selectedOnPageCount = selectable.filter((s) => selectedMap.has(s.id)).length;
  const allSelectedStudents = [...selectedMap.values()].filter((s) => !s.archived);
  function changePage(nextPage: number, size = pageSize, archived = includeArchived) {
    updateListState({ page: nextPage, pageSize: size, archived });
  }
  if (recipients)
    return (
      <BatchActivities
        students={recipients}
        onClose={() => {
          switchedView.current = true;
          setRecipients(undefined);
          setSelectedMap(new Map());
        }}
      />
    );
  return (
    <>
      <Identity
        title="Students"
        subtitle="Manage student profiles or select students to arrange activities together."
      >
        <Button onClick={() => setAdding(true)}>Add student</Button>
      </Identity>
      <section aria-label="Student profiles">
        <search className="students-toolbar" aria-label="Search and sort students">
          <div className="students-search-field">
            <label htmlFor={searchInputId}>Search by alias</label>
            <div className="students-search-input-wrap">
              <input
                id={searchInputId}
                type="search"
                value={searchInput}
                placeholder="Filter student aliases…"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                onChange={(e) => setSearchInput(clampSearchInput(e.target.value))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    const normalized = normalizeSearchQuery(searchInput);
                    if (normalized !== listStateRef.current.q) {
                      updateListState({ page: 0, q: normalized });
                    }
                  }
                }}
              />
              {searchInput.length > 0 && (
                <button
                  type="button"
                  className="students-search-clear"
                  aria-label="Clear student search"
                  onClick={clearSearch}
                >
                  <Icon name="close" size={18} />
                </button>
              )}
            </div>
          </div>
          <div className="students-sort-group">
            <div className="students-sort-field">
              <label htmlFor={sortById}>Sort by</label>
              <select
                id={sortById}
                value={sortBy}
                onChange={(e) =>
                  updateListState({ page: 0, sortBy: parseStudentSortBy(e.target.value) })
                }
              >
                <option value="createdAt">Created date</option>
                <option value="alias">Alias</option>
                <option value="lastActivityAt">Latest activity</option>
              </select>
            </div>
            <div className="students-sort-field">
              <label htmlFor={sortDirId}>Order</label>
              <select
                id={sortDirId}
                value={sortDir}
                onChange={(e) =>
                  updateListState({ page: 0, sortDir: parseStudentSortDir(e.target.value) })
                }
              >
                <option value="desc">Descending</option>
                <option value="asc">Ascending</option>
              </select>
            </div>
          </div>
        </search>
        <div className="students-filter">
          <label className="check-label">
            <input
              type="checkbox"
              disabled={!selectable.length || result.loading}
              checked={selectable.length > 0 && selectedOnPageCount === selectable.length}
              ref={(element) => {
                if (element)
                  element.indeterminate =
                    selectedOnPageCount > 0 && selectedOnPageCount < selectable.length;
              }}
              onChange={(e) =>
                setSelectedMap((current) => {
                  const next = new Map(current);
                  if (e.target.checked) {
                    for (const student of selectable) next.set(student.id, student);
                  } else {
                    for (const student of selectable) next.delete(student.id);
                  }
                  return next;
                })
              }
            />
            Select all on this page ({selectable.length})
          </label>
          <label className="check-label">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => changePage(0, pageSize, e.target.checked)}
            />
            Include archived
          </label>
        </div>
        {result.loading && <p role="status">Loading students…</p>}
        {result.error && (
          <Notice
            tone="danger"
            title="Students could not be loaded"
            action={
              <Button variant="secondary" onClick={result.reload}>
                Retry
              </Button>
            }
          >
            <ErrorDetails error={result.error} />
          </Notice>
        )}
        {result.data && (
          <>
            {(result.data.total > 0 || page > 0) && (
              <Pagination
                position="top"
                page={page}
                pageSize={pageSize}
                total={result.data.total}
                onPage={(next) => changePage(next)}
                onPageSize={(size) => changePage(0, size)}
              />
            )}
            <ul className="student-list">
              {result.data.items.map((student) => {
                const latestLabel = formatLatestActivity(student.lastActivityAt);
                return (
                  <li className="student-row" key={student.id}>
                    <label className="student-select">
                      <input
                        type="checkbox"
                        aria-label={`Select ${student.alias}`}
                        disabled={student.archived}
                        checked={!student.archived && selectedMap.has(student.id)}
                        onChange={(e) =>
                          setSelectedMap((current) => {
                            const next = new Map(current);
                            if (e.target.checked) next.set(student.id, student);
                            else next.delete(student.id);
                            return next;
                          })
                        }
                      />
                    </label>
                    <Avatar avatarKey={student.avatarKey} />
                    <div className="grow">
                      <div className="activity-row-heading">
                        <h2>{student.alias}</h2>
                        <span
                          className="badge locale-badge"
                          aria-label={`Instructional language: ${localeLabel(student.settings.language)}`}
                        >
                          {localeBadge(student.settings.language)}
                        </span>
                      </div>
                      <p className="muted">
                        {localeLabel(student.settings.language)} · {student.settings.optionCount}{' '}
                        picture choices · Sound {student.settings.soundEnabled ? 'on' : 'off'}
                        {latestLabel ? ` · Latest activity ${latestLabel}` : ''}
                      </p>
                      {student.archived && (
                        <p className="muted">Archived students cannot receive new activities.</p>
                      )}
                    </div>
                    {student.archived && <span className="badge">Archived</span>}
                    <a className="button secondary" href={`/teacher/students/${student.id}`}>
                      Open profile
                    </a>
                  </li>
                );
              })}
            </ul>
            {!result.data.items.length && (
              <StudentsEmptyState
                total={result.data.total}
                appliedQuery={appliedQuery}
                onFirstPage={() => changePage(0)}
                onClearSearch={clearSearch}
                onAddStudent={() => setAdding(true)}
              />
            )}
            <Pagination
              position="bottom"
              page={page}
              pageSize={pageSize}
              total={result.data.total}
              onPage={(next) => changePage(next)}
              onPageSize={(size) => changePage(0, size)}
            />
          </>
        )}
        {allSelectedStudents.length > 0 && (
          <div className="batch-selection-bar" role="region" aria-label="Selected students">
            <p role="status">
              {allSelectedStudents.length}{' '}
              {allSelectedStudents.length === 1 ? 'student' : 'students'} selected
            </p>
            <div className="actions">
              <Button
                onClick={() => {
                  switchedView.current = true;
                  setRecipients(allSelectedStudents);
                }}
              >
                Set activities
              </Button>
              <Button variant="quiet" onClick={() => setSelectedMap(new Map())}>
                Clear selection
              </Button>
            </div>
          </div>
        )}
      </section>
      {adding && (
        <StudentEditor
          onClose={() => setAdding(false)}
          onSaved={(student) => {
            setAdding(false);
            navigate(`/teacher/students/${student.id}`);
          }}
        />
      )}
    </>
  );
}

function StudentsEmptyState({
  total,
  appliedQuery,
  onFirstPage,
  onClearSearch,
  onAddStudent,
}: {
  total: number;
  appliedQuery: string;
  onFirstPage: () => void;
  onClearSearch: () => void;
  onAddStudent: () => void;
}) {
  if (total > 0) {
    return (
      <div className="empty">
        <h2>No students on this page</h2>
        <p className="muted">Return to the first page to see your students.</p>
        <Button onClick={onFirstPage}>Back to first page</Button>
      </div>
    );
  }
  if (appliedQuery) {
    return (
      <div className="empty">
        <h2>No students match your search</h2>
        <p className="muted">{`No student aliases matched "${appliedQuery}".`}</p>
        <Button variant="secondary" onClick={onClearSearch}>
          Clear search
        </Button>
      </div>
    );
  }
  return (
    <div className="empty">
      <h2>Add your first student</h2>
      <p className="muted">Add a student profile to start arranging activities.</p>
      <Button onClick={onAddStudent}>Add student</Button>
    </div>
  );
}

type Recipient = {
  student: Student;
  plan?: DTO['Plan'];
  status: 'ready' | 'updated' | 'failed' | 'kept';
  reason?: string;
  reviewed: boolean;
  refreshed?: boolean;
};
/** Sequential individual writes preserve each success and never silently refresh an ETag. */
export function BatchActivities({
  students,
  onClose,
}: {
  students: Student[];
  onClose: () => void;
}) {
  const data = useQuery('batch:' + students.map((s) => s.id).join(','), async () => {
    const catalog = await api.activities('en');
    const rows: Recipient[] = await Promise.all(
      students.map(async (student) => {
        try {
          return {
            student,
            plan: await api.plan(student.id),
            status: 'ready' as const,
            reviewed: false,
          };
        } catch (e) {
          return {
            student,
            status: 'failed' as const,
            reviewed: false,
            reason: e instanceof Error ? e.message : 'Current activities could not be loaded.',
          };
        }
      }),
    );
    return { catalog, rows };
  });
  const [rows, setRows] = useState<Recipient[]>();
  const [removedIds, setRemovedIds] = useState<Set<string>>(() => new Set());
  const activeStudents = students.filter((student) => !removedIds.has(student.id));
  const recipients = (rows ?? data.data?.rows ?? []).filter(
    (row) => !removedIds.has(row.student.id),
  );
  const classroom = useOptionalClassroomEvents();
  const [entries, setEntries] = useState<DTO['PlanEntry'][]>([]);
  const [busy, setBusy] = useState(false);
  const [started, setStarted] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const destination = useRef<NavigationIntent | undefined>(undefined);
  const allowNavigation = useRef(false);
  const targets = recipients.filter((row) => row.status !== 'updated' && row.status !== 'kept');
  useNavigationGuard(
    () => !allowNavigation.current && (busy || (entries.length > 0 && targets.length > 0)),
    (intent) => {
      if (!busy) {
        destination.current = intent;
        setLeaving(true);
      }
    },
  );
  function change(id: string, patch: Partial<Recipient>) {
    setRows((current) =>
      (current ?? data.data?.rows ?? []).map((row) =>
        row.student.id === id ? { ...row, ...patch } : row,
      ),
    );
  }
  const eligible = targets.filter((row) => row.plan && row.reviewed);
  const reviewableRows = targets.filter(
    (row) =>
      Boolean(row.plan) && (row.status === 'ready' || (row.status === 'failed' && row.refreshed)),
  );
  const allReviewed = reviewableRows.length > 0 && reviewableRows.every((row) => row.reviewed);
  const updated = recipients.filter((row) => row.status === 'updated').length;
  async function apply() {
    if (
      busy ||
      !entries.length ||
      entries.length > 3 ||
      eligible.length !== targets.length ||
      !eligible.length
    )
      return;
    setBusy(true);
    setStarted(true);
    for (const row of eligible) {
      try {
        await api.replacePlan(row.student.id, { entries });
        change(row.student.id, {
          status: 'updated',
          reason: 'Saved for the next learning session.',
          reviewed: false,
        });
      } catch (e) {
        const conflict = e instanceof ApiError && [412, 428].includes(e.status);
        let reason =
          e instanceof Error
            ? e.message
            : 'Save not confirmed. Load and review the latest plan before retrying.';
        if (conflict)
          reason = 'The saved activities changed. Load and review the latest plan before retrying.';
        change(row.student.id, { status: 'failed', reviewed: false, refreshed: false, reason });
      }
    }
    setBusy(false);
  }
  async function refresh(row: Recipient) {
    if (busy) return;
    setBusy(true);
    try {
      const plan = await api.plan(row.student.id);
      change(row.student.id, {
        plan,
        refreshed: true,
        reviewed: false,
        reason: 'Latest saved activities loaded. Compare them with your selection before deciding.',
      });
    } catch (e) {
      change(row.student.id, {
        refreshed: false,
        reviewed: false,
        reason: e instanceof Error ? e.message : 'Latest plan unavailable. Retry is blocked.',
      });
    } finally {
      setBusy(false);
    }
  }
  function leave() {
    allowNavigation.current = true;
    const next = destination.current;
    if (next?.resume) next.resume();
    else if (next) navigate(next.path, next.replace);
    else onClose();
  }
  function requestExit() {
    if (busy) return;
    if (entries.length > 0 && targets.length > 0) setLeaving(true);
    else leave();
  }
  function toggleReviewAll() {
    if (busy || !entries.length || !reviewableRows.length || !data.data) return;
    const nextReviewed = !allReviewed;
    setRows((current) =>
      (current ?? data.data!.rows).map((row) =>
        row.plan && (row.status === 'ready' || (row.status === 'failed' && row.refreshed))
          ? { ...row, reviewed: nextReviewed }
          : row,
      ),
    );
  }
  const recipientSection = data.data && (
    <div className="stack batch-review-section">
      <div className="row between batch-review-header">
        <h2>{started ? 'Per-student results' : 'Review each student'}</h2>
        {reviewableRows.length > 0 && (
          <Button
            variant="secondary"
            disabled={busy || !entries.length}
            aria-pressed={allReviewed}
            onClick={toggleReviewAll}
          >
            {allReviewed ? 'Unreview all' : 'Review all'}
          </Button>
        )}
      </div>
      {started && (
        <p role="status">
          {updated} updated · {recipients.filter((r) => r.status === 'failed').length} not updated ·{' '}
          {recipients.filter((r) => r.status === 'kept').length} kept unchanged
        </p>
      )}
      <div className="stack">
        {recipients.map((row) => (
          <Panel
            key={row.student.id}
            title={row.student.alias}
            className={row.status === 'failed' ? 'batch-failed' : ''}
            action={
              !started && !busy && activeStudents.length > 1 ? (
                <button
                  type="button"
                  className="batch-remove-student"
                  aria-label={`Remove ${row.student.alias} from batch`}
                  title={`Remove ${row.student.alias}`}
                  onClick={() =>
                    setRemovedIds((current) => {
                      if (activeStudents.length <= 1) return current;
                      const next = new Set(current);
                      next.add(row.student.id);
                      return next;
                    })
                  }
                >
                  <Icon name="close" size={20} />
                </button>
              ) : undefined
            }
          >
            <p>
              <strong>
                {row.status === 'failed' && <Icon name="warning" />}
                {
                  {
                    ready: 'Ready for review',
                    updated: 'Updated',
                    failed: 'Not updated',
                    kept: 'Kept unchanged',
                  }[row.status]
                }
              </strong>
              {row.reason ? ` — ${row.reason}` : ''}
            </p>
            <div className="batch-comparison">
              <div>
                <h3>
                  {row.status === 'updated' && 'Before'}
                  {row.status !== 'updated' &&
                    (row.refreshed ? 'Latest saved activities' : 'Saved activities')}
                </h3>
                {row.plan ? (
                  <PlanSummary entries={row.plan.entries} catalog={data.data!.catalog} />
                ) : (
                  <p>Current plan unavailable</p>
                )}
              </div>
              <div>
                <h3>{row.status === 'updated' ? 'Now saved' : 'New activities'}</h3>
                <PlanSummary entries={entries} catalog={data.data!.catalog} />
              </div>
            </div>
            {row.plan &&
              entries.length === row.plan.entries.length &&
              entries.every(
                (entry, index) =>
                  entry.activityId === row.plan!.entries[index].activityId &&
                  entry.activityVersion === row.plan!.entries[index].activityVersion,
              ) && (
                <p className="muted">
                  Saved contents match your selection.
                  {row.status === 'failed' && ' Review the newer version before retrying.'}
                </p>
              )}
            {row.status === 'ready' && (
              <label className="check-label">
                <input
                  type="checkbox"
                  disabled={busy || !entries.length}
                  checked={row.reviewed}
                  onChange={(e) => change(row.student.id, { reviewed: e.target.checked })}
                />
                I reviewed {row.student.alias}'s current and new activities
              </label>
            )}
            {row.status === 'failed' && (
              <div className="actions">
                {!row.refreshed && (
                  <Button variant="secondary" pending={busy} onClick={() => void refresh(row)}>
                    Load latest for {row.student.alias}
                  </Button>
                )}
                {row.refreshed && (
                  <>
                    <label className="check-label">
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked={row.reviewed}
                        onChange={(e) => change(row.student.id, { reviewed: e.target.checked })}
                      />
                      I reviewed latest; apply my selection to {row.student.alias}
                    </label>
                    <Button
                      variant="quiet"
                      disabled={busy}
                      onClick={() =>
                        change(row.student.id, {
                          status: 'kept',
                          reviewed: false,
                          reason: 'Latest saved activities retained.',
                        })
                      }
                    >
                      Keep latest for {row.student.alias}
                    </Button>
                  </>
                )}
              </div>
            )}
            {row.status === 'updated' && (
              <a className="button secondary" href={`/teacher/students/${row.student.id}/plan`}>
                Adjust activities for {row.student.alias}
              </a>
            )}
          </Panel>
        ))}
      </div>
      <div className="actions between task-action-bar">
        <Button variant="quiet" disabled={busy} onClick={requestExit}>
          {started || !targets.length ? 'Back to students' : 'Cancel'}
        </Button>
        <div className="actions">
          {classroom &&
            (updated > 0 || recipients.some((row) => (row.plan?.entries.length ?? 0) > 0)) && (
              <Button
                variant={targets.length === 0 ? 'primary' : 'secondary'}
                disabled={busy}
                onClick={() => setDispatching(true)}
              >
                Assign to paired tablets
              </Button>
            )}
          {targets.length > 0 && (
            <Button
              pending={busy}
              disabled={!entries.length || eligible.length !== targets.length}
              onClick={() => void apply()}
            >
              {busy
                ? 'Applying…'
                : `${started ? 'Retry' : 'Apply to'} ${targets.length} ${targets.length === 1 ? 'student' : 'students'}`}
            </Button>
          )}
        </div>
        {targets.length > 0 && eligible.length !== targets.length && (
          <p className="muted batch-retry-guidance">
            Review each pending row, or keep its latest plan. Only reviewed rows will be retried.
          </p>
        )}
      </div>
    </div>
  );
  return (
    <>
      <Identity
        title={`Set activities for ${activeStudents.length} ${activeStudents.length === 1 ? 'student' : 'students'}`}
        subtitle="Arrange 1–3 activities for the next learning session."
        onBack={requestExit}
        backLabel="Back to students"
        backDisabled={busy}
      />
      {data.loading && <p role="status">Loading activities and each student's current plan…</p>}
      {data.error && (
        <Notice
          title="Batch details unavailable"
          tone="danger"
          action={<Button onClick={data.reload}>Retry</Button>}
        >
          <ErrorDetails error={data.error} />
        </Notice>
      )}
      {data.data && !started && (
        <ActivitySelection
          entries={entries}
          catalog={data.data.catalog}
          disabled={busy}
          onChange={(next) => {
            setEntries(next);
            setRows((current) =>
              (current ?? data.data!.rows).map((row) => ({ ...row, reviewed: false })),
            );
          }}
        >
          {recipientSection}
        </ActivitySelection>
      )}
      {data.data && started && (
        <div className="plan-workspace-grid">
          <div className="plan-column-available">
            <Panel title="Selected activities for the next session">
              <PlanSummary entries={entries} catalog={data.data.catalog} />
            </Panel>
          </div>
          <div className="stack plan-column-selected">{recipientSection}</div>
        </div>
      )}
      {dispatching && classroom && (
        <AssignTabletsDialog
          students={recipients
            .filter((row) => row.status === 'updated' || (row.plan && row.plan.entries.length > 0))
            .map((row) => row.student)}
          onClose={() => setDispatching(false)}
          onDispatched={() => void classroom.reloadDevices()}
        />
      )}
      {leaving && (
        <Dialog title="Leave this batch?" onClose={() => setLeaving(false)}>
          <p>Saved updates are kept. Any pending selections will not be applied.</p>
          <div className="actions">
            <Button
              data-safe
              variant="secondary"
              onClick={() => {
                destination.current = undefined;
                setLeaving(false);
              }}
            >
              Stay
            </Button>
            <Button variant="quiet" onClick={leave}>
              Leave
            </Button>
          </div>
        </Dialog>
      )}
    </>
  );
}
