import { ErrorDetails } from '../../components/ErrorDetails';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from '../../api/client';
import { useQuery } from '../../api/useQuery';
import type { DTO } from '../../api/types';
import { navigate } from '../../routes/navigation';
import { useNavigationGuard, type NavigationIntent } from '../../routes/useNavigationGuard';
import { Button } from '../../components/Button';
import { StudentBreadcrumb, StudentWorkspaceNav } from '../../components/StudentWorkspaceNav';
import { ActivityRow, Dialog, Identity, Notice, Panel, Popover } from '../../components/ui';
import { readCachedStudent, rememberStudent } from '../shared/student-cache';
import { QuickPreview } from './QuickPreview';

type Entry = DTO['PlanEntry'];
/** Shared single/batch draft picker. It never reads or writes a student's plan. */
export function ActivitySelection({
  entries,
  catalog,
  onChange,
  disabled = false,
  returnTo,
  locale = 'en',
  emptyMessage,
  children,
}: {
  entries: Entry[];
  catalog: DTO['ActivityCatalog'];
  onChange: (entries: Entry[]) => void;
  disabled?: boolean;
  returnTo?: string;
  locale?: 'en' | 'ms';
  emptyMessage?: string;
  children?: ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [announcement, setAnnouncement] = useState('');
  const pendingFocus = useRef<
    { activityId?: string; action: 'up' | 'down' | 'remove'; index: number } | undefined
  >(undefined);
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target || !rootRef.current) return;
    pendingFocus.current = undefined;
    const scope = rootRef.current;
    if (target.action === 'up' || target.action === 'down') {
      const id = target.activityId ?? '';
      const order: ('up' | 'down' | 'remove')[] =
        target.action === 'up' ? ['up', 'down', 'remove'] : ['down', 'up', 'remove'];
      for (const kind of order) {
        const button = scope.querySelector<HTMLButtonElement>(
          `button[data-plan-action="${kind}"][data-activity-id="${CSS.escape(id)}"]:not(:disabled)`,
        );
        if (button) {
          button.focus();
          return;
        }
      }
    } else if (target.action === 'remove') {
      const remaining = scope.querySelectorAll<HTMLButtonElement>(
        'button[data-plan-action="remove"]:not(:disabled)',
      );
      if (remaining.length > 0) {
        remaining[Math.min(target.index, remaining.length - 1)]?.focus();
        return;
      }
      const addBtn = scope.querySelector<HTMLButtonElement>(
        'button[data-plan-action="add"]:not(:disabled)',
      );
      addBtn?.focus();
    }
  }, [entries]);
  function move(index: number, delta: number) {
    const next = [...entries];
    const moved = next[index];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    const title =
      catalog.items.find((a) => a.id === moved.activityId && a.version === moved.activityVersion)
        ?.title ?? moved.activityId;
    pendingFocus.current = {
      activityId: moved.activityId,
      action: delta < 0 ? 'up' : 'down',
      index: index + delta,
    };
    setAnnouncement(`Moved ${title} to position ${index + delta + 1} of ${next.length}.`);
    onChange(next);
  }
  function remove(index: number) {
    const removed = entries[index];
    const title =
      catalog.items.find(
        (a) => a.id === removed.activityId && a.version === removed.activityVersion,
      )?.title ?? removed.activityId;
    pendingFocus.current = { action: 'remove', index };
    setAnnouncement(`Removed ${title}.`);
    onChange(entries.filter((_, i) => i !== index));
  }
  return (
    <div className="plan-workspace-grid" ref={rootRef}>
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
      <div className="plan-column-available">
        <Panel title="Available activities">
          {catalog.items.map((activity) => {
            const selected = entries.some((entry) => entry.activityId === activity.id);
            let label = 'Add';
            let accessibleName = `Add ${activity.title}`;
            if (selected) {
              label = 'Already added';
              accessibleName = `Already added: ${activity.title}`;
            } else if (entries.length >= 3) {
              label = '3 selected';
              accessibleName = `3 selected: ${activity.title}`;
            }
            const resolvedLocale = activity.locale === 'ms' ? 'ms' : locale;
            return (
              <ActivityRow activity={activity} key={activity.id}>
                <div className="plan-picker-controls">
                  <Button
                    variant="secondary"
                    data-plan-action="add"
                    aria-label={accessibleName}
                    disabled={disabled || selected || entries.length >= 3}
                    onClick={() =>
                      onChange([
                        ...entries,
                        { activityId: activity.id, activityVersion: activity.version },
                      ])
                    }
                  >
                    {label}
                  </Button>
                  <Popover label={`Preview ${activity.title}`} surfaceId="S-06">
                    <QuickPreview
                      activityId={activity.id}
                      version={activity.version}
                      locale={resolvedLocale}
                      returnTo={returnTo}
                    />
                  </Popover>
                </div>
              </ActivityRow>
            );
          })}
          {!catalog.items.length && (
            <p>No activities are available. The saved selection is kept.</p>
          )}
        </Panel>
      </div>
      <div className="stack plan-column-selected">
        <Panel title={`Selected activities · ${entries.length} / 3`}>
          <p className="muted">Arrange up to 3 activities in teaching order.</p>
          {entries.map((entry, index) => {
            const activity = catalog.items.find(
              (a) => a.id === entry.activityId && a.version === entry.activityVersion,
            );
            const title =
              activity?.title ?? `${entry.activityId} · Version ${entry.activityVersion}`;
            const controls = (
              <div className="row plan-entry-controls">
                <Button
                  variant="quiet"
                  data-plan-action="up"
                  data-activity-id={entry.activityId}
                  aria-label={`Move ${title} up`}
                  disabled={disabled || index === 0}
                  onClick={() => move(index, -1)}
                >
                  <span aria-hidden="true">↑ </span>Up
                </Button>
                <Button
                  variant="quiet"
                  data-plan-action="down"
                  data-activity-id={entry.activityId}
                  aria-label={`Move ${title} down`}
                  disabled={disabled || index === entries.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <span aria-hidden="true">↓ </span>Down
                </Button>
                <Button
                  variant="quiet"
                  data-plan-action="remove"
                  data-activity-id={entry.activityId}
                  aria-label={`Remove ${title}`}
                  disabled={disabled}
                  onClick={() => remove(index)}
                >
                  Remove
                </Button>
              </div>
            );
            return activity ? (
              <ActivityRow activity={activity} index={index} key={entry.activityId}>
                {controls}
              </ActivityRow>
            ) : (
              <div className="activity-row" key={entry.activityId}>
                <p>
                  {index + 1}. {title}
                </p>
                {controls}
              </div>
            );
          })}
          {!entries.length && (
            <p className="empty">{emptyMessage ?? 'Choose at least 1 activity before saving.'}</p>
          )}
        </Panel>
        {children}
      </div>
    </div>
  );
}

export function PlanSummary({
  entries,
  catalog,
}: {
  entries: Entry[];
  catalog: DTO['ActivityCatalog'];
}) {
  if (!entries.length) return <p>No activities arranged</p>;
  return (
    <ol className="plan-summary">
      {entries.map((entry) => (
        <li key={entry.activityId}>
          {catalog.items.find(
            (a) => a.id === entry.activityId && a.version === entry.activityVersion,
          )?.title ?? entry.activityId}{' '}
          <span className="muted">· v{entry.activityVersion}</span>
        </li>
      ))}
    </ol>
  );
}

export function PlanEditor({ studentId }: { studentId: string }) {
  const baseResult = useQuery('plan-base:' + studentId, async () => {
    const [student, plan] = await Promise.all([api.student(studentId), api.plan(studentId)]);
    return { student, plan };
  });
  const activeLocale = baseResult.data?.student.settings.language === 'ms' ? 'ms' : 'en';
  const catalogResult = useQuery(`plan-catalog:${studentId}:${activeLocale}`, () =>
    api.activities(activeLocale),
  );
  const result = {
    loading: baseResult.loading || (!catalogResult.data && catalogResult.loading),
    error: baseResult.error ?? catalogResult.error,
    reload: () => {
      baseResult.reload();
      catalogResult.reload();
    },
    data:
      baseResult.data && catalogResult.data
        ? {
            student: baseResult.data.student,
            plan: baseResult.data.plan,
            catalog: catalogResult.data,
          }
        : undefined,
  };
  const [entries, setEntries] = useState<Entry[]>([]);
  const [initial, setInitial] = useState('[]');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [latest, setLatest] = useState<DTO['Plan']>();
  const staleNoticeRef = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState(false);
  const allowNavigation = useRef(false);
  const destination = useRef<NavigationIntent | undefined>(undefined);
  useEffect(() => {
    if (stale) {
      staleNoticeRef.current?.querySelector<HTMLElement>('[data-conflict-reload]')?.focus();
    }
  }, [stale]);
  useEffect(() => {
    if (baseResult.data) {
      rememberStudent(baseResult.data.student);
      setEntries(baseResult.data.plan.entries);
      setInitial(JSON.stringify(baseResult.data.plan.entries));
    }
  }, [baseResult.data]);
  const cachedStudent = readCachedStudent(studentId);
  const displayStudent = baseResult.data?.student ?? cachedStudent;
  const dirty = JSON.stringify(entries) !== initial;
  useNavigationGuard(
    () => !allowNavigation.current && (busy || dirty),
    (intent) => {
      if (busy) {
        setError('Wait for this save to be confirmed before leaving.');
        return;
      }
      destination.current = intent;
      setLeaving(true);
    },
  );
  useEffect(() => {
    const before = (event: BeforeUnloadEvent) => {
      if (busy || dirty) event.preventDefault();
    };
    window.addEventListener('beforeunload', before);
    return () => window.removeEventListener('beforeunload', before);
  }, [busy, dirty]);
  function leave() {
    allowNavigation.current = true;
    const next = destination.current;
    if (next?.resume) next.resume();
    else navigate(next?.path ?? `/teacher/students/${studentId}`, next?.replace);
  }
  async function save() {
    if (
      busy ||
      stale ||
      entries.length > 3 ||
      (!entries.length && !dirty) ||
      new Set(entries.map((e) => e.activityId)).size !== entries.length
    )
      return;
    setBusy(true);
    setError('');
    try {
      await api.replacePlan(studentId, { entries });
      allowNavigation.current = true;
      navigate(`/teacher/students/${studentId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save. Your selection is kept.');
      if (e instanceof ApiError && [412, 428].includes(e.status)) setStale(true);
    } finally {
      setBusy(false);
    }
  }
  async function reloadVersion() {
    setBusy(true);
    setLatest(undefined);
    try {
      setLatest(await api.plan(studentId));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to reload. Your selection is kept.');
    } finally {
      setBusy(false);
    }
  }
  function requestBackToStudents() {
    if (busy) return;
    if (dirty) {
      destination.current = { path: '/teacher/students' };
      setLeaving(true);
    } else {
      navigate('/teacher/students');
    }
  }
  return (
    <>
      <StudentBreadcrumb
        studentId={studentId}
        studentAlias={displayStudent?.alias}
        active="Activities"
      />
      {!result.error && (
        <>
          <Identity
            title="Activities"
            loading={result.loading && !displayStudent}
            alias={displayStudent?.alias}
            avatarKey={displayStudent?.avatarKey}
            onBack={requestBackToStudents}
            backLabel="Back to students"
            backDisabled={busy}
          />
          <StudentWorkspaceNav studentId={studentId} active="Activities" />
        </>
      )}
      {result.loading && <p role="status">Loading activities…</p>}
      {result.error && (
        <Notice
          tone="danger"
          title="Activities unavailable"
          action={<Button onClick={result.reload}>Retry</Button>}
        >
          <ErrorDetails error={result.error} />
        </Notice>
      )}
      {result.data && (
        <>
          <h2 className="section-gap">Activities for the next learning session</h2>
          {result.data.student.archived ? (
            <Notice title="Archived profile" tone="neutral">
              Activities are read only.
              <PlanSummary entries={result.data.plan.entries} catalog={result.data.catalog} />
            </Notice>
          ) : (
            <ActivitySelection
              entries={entries}
              catalog={result.data.catalog}
              locale={activeLocale}
              onChange={setEntries}
              disabled={busy}
              returnTo={`/teacher/students/${studentId}/plan`}
              emptyMessage={
                dirty
                  ? 'No activities selected. Save to clear the next session plan.'
                  : 'Choose 1–3 activities in teaching order.'
              }
            >
              {error && (
                <Notice title="Activities not saved" tone="danger">
                  {error}
                </Notice>
              )}
              {stale && (
                <div ref={staleNoticeRef}>
                  <Notice title="Review the newer activities" tone="warning" live="alert">
                    <p>
                      Your selection is kept. Read the latest saved order before choosing whether to
                      replace it.
                    </p>
                    <Button
                      data-conflict-reload
                      onClick={() => void reloadVersion()}
                      pending={busy}
                      variant="secondary"
                    >
                      Reload current version
                    </Button>
                    {latest && (
                      <>
                        <div className="batch-comparison">
                          <div>
                            <h3>Latest saved · version {latest.version}</h3>
                            <PlanSummary entries={latest.entries} catalog={result.data.catalog} />
                          </div>
                          <div>
                            <h3>Your selection</h3>
                            <PlanSummary entries={entries} catalog={result.data.catalog} />
                          </div>
                        </div>
                        <div className="actions">
                          <Button
                            variant="secondary"
                            onClick={() => {
                              setEntries(latest.entries);
                              setInitial(JSON.stringify(latest.entries));
                              setStale(false);
                              setLatest(undefined);
                            }}
                          >
                            Use latest activities
                          </Button>
                          <Button
                            variant="secondary"
                            onClick={() => {
                              setStale(false);
                              setLatest(undefined);
                            }}
                          >
                            I reviewed latest; keep my selection
                          </Button>
                        </div>
                      </>
                    )}
                  </Notice>
                </div>
              )}
              <div className="actions between task-action-bar">
                <Button
                  variant="quiet"
                  disabled={busy}
                  onClick={() =>
                    dirty ? setLeaving(true) : navigate(`/teacher/students/${studentId}`)
                  }
                >
                  Cancel
                </Button>
                <Button
                  onClick={() => void save()}
                  pending={busy}
                  disabled={stale || (!entries.length && !dirty)}
                >
                  {busy ? 'Saving…' : 'Save activities'}
                </Button>
              </div>
            </ActivitySelection>
          )}
        </>
      )}
      {leaving && (
        <Dialog title="Leave without saving?" surfaceId="S-21" onClose={() => setLeaving(false)}>
          <p>Your activity selection has not been saved.</p>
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
