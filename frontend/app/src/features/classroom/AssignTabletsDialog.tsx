import { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../../api/client';
import type { ClassroomDevice, DTO, Student } from '../../api/types';
import { Button } from '../../components/Button';
import { Avatar, Dialog, Notice } from '../../components/ui';
import { localeBadge } from '../shared/ActivityPresentation';
import { navigate } from '../../routes/navigation';
import { useClassroomEvents } from './ClassroomEventContext';

type DispatchRow = {
  student: Student;
  plan?: DTO['Plan'];
  loadingPlan: boolean;
  selectedDeviceId: string;
  contextId: string;
  state: 'idle' | 'sending' | 'dispatched' | 'conflict' | 'error';
  activeDeviceLabel?: string;
  message?: string;
};

/**
 * Pure initial tablet preselection helper (MD-SUP-07):
 * - Single-tablet picker opened with multiple students stays unselected so the teacher picks which student gets that tablet.
 * - Single-student or batch dispatch assigns distinct Standby tablets 1-to-1 and skips 0-entry plans.
 */
export function computeInitialDeviceSelection(
  rows: ReadonlyArray<{ student: { id: string }; plan?: { entries: unknown[] } }>,
  standbyDevices: ReadonlyArray<Pick<ClassroomDevice, 'classroomDeviceId'>>,
  preselectedDeviceId?: string,
): Record<string, string> {
  const result: Record<string, string> = {};
  if (preselectedDeviceId && rows.length > 1) {
    for (const row of rows) result[row.student.id] = '';
    return result;
  }
  const taken = new Set<string>();
  for (const row of rows) {
    if (!row.plan || row.plan.entries.length === 0) {
      result[row.student.id] = '';
      continue;
    }
    if (
      preselectedDeviceId &&
      !taken.has(preselectedDeviceId) &&
      standbyDevices.some((d) => d.classroomDeviceId === preselectedDeviceId)
    ) {
      taken.add(preselectedDeviceId);
      result[row.student.id] = preselectedDeviceId;
      continue;
    }
    const available = standbyDevices.find((d) => !taken.has(d.classroomDeviceId));
    if (!available) {
      result[row.student.id] = '';
      continue;
    }
    taken.add(available.classroomDeviceId);
    result[row.student.id] = available.classroomDeviceId;
  }
  return result;
}

/**
 * Shared single-student & 1-to-N batch tablet assignment modal (MD-18, MD-19).
 * Uses client-generated UUID contextId for idempotent retries (BR-37), disables 0-entry plans (BR-36),
 * and surfaces guided prompts with Problem.extensions.activeDeviceLabel on 409 ACTIVE_CONTEXT_EXISTS.
 */
export function AssignTabletsDialog({
  students,
  preselectedDeviceId,
  onClose,
  onDispatched,
}: {
  students: Student[];
  preselectedDeviceId?: string;
  onClose: () => void;
  onDispatched?: () => void;
}) {
  const { devices, reloadDevices, upsertDeviceLocally } = useClassroomEvents();
  const [rows, setRows] = useState<DispatchRow[]>(() =>
    students
      .filter((s) => !s.archived)
      .map((student) => ({
        student,
        loadingPlan: true,
        selectedDeviceId: '',
        contextId: crypto.randomUUID(),
        state: 'idle',
      })),
  );
  const [sending, setSending] = useState(false);
  const initializedSelectionRef = useRef(false);
  const activeStudentsRef = useRef(students.filter((s) => !s.archived));
  activeStudentsRef.current = students.filter((s) => !s.archived);
  const studentIdsKey = activeStudentsRef.current.map((s) => s.id).join(',');

  const standbyDevices = useMemo(
    () => devices.filter((d) => d.status === 'PAIRED' && !d.currentContext),
    [devices],
  );

  // Load each student's saved plan once per dialog student set (immune to parent SSE re-renders)
  useEffect(() => {
    let active = true;
    const targets = activeStudentsRef.current;
    void reloadDevices();
    void Promise.all(
      targets.map(async (student) => {
        try {
          const plan = await api.plan(student.id);
          return { studentId: student.id, plan };
        } catch (e) {
          return {
            studentId: student.id,
            error: e instanceof Error ? e.message : 'Plan could not be checked.',
          };
        }
      }),
    ).then((results) => {
      if (!active) return;
      setRows((prev) =>
        prev.map((row) => {
          const hit = results.find((r) => r.studentId === row.student.id);
          if (!hit) return { ...row, loadingPlan: false };
          if ('error' in hit && hit.error) {
            return { ...row, loadingPlan: false, state: 'error', message: hit.error };
          }
          return {
            ...row,
            loadingPlan: false,
            plan: hit.plan,
            message:
              hit.plan && hit.plan.entries.length === 0
                ? '0 activities arranged — save 1–3 activities before sending to a tablet.'
                : undefined,
          };
        }),
      );
    });
    return () => {
      active = false;
    };
  }, [reloadDevices, studentIdsKey]);

  // Auto-preselect distinct Standby tablets once plans load (never assigning the same tablet twice)
  useEffect(() => {
    if (initializedSelectionRef.current) return;
    if (rows.some((r) => r.loadingPlan)) return;
    if (standbyDevices.length === 0) return;

    initializedSelectionRef.current = true;
    const selections = computeInitialDeviceSelection(rows, standbyDevices, preselectedDeviceId);
    setRows((prev) =>
      prev.map((row) => ({
        ...row,
        selectedDeviceId: selections[row.student.id] ?? '',
      })),
    );
  }, [preselectedDeviceId, rows, standbyDevices]);

  function updateRow(studentId: string, patch: Partial<DispatchRow>) {
    setRows((prev) =>
      prev.map((row) => (row.student.id === studentId ? { ...row, ...patch } : row)),
    );
  }

  const chosenDeviceIds = new Set(
    rows
      .filter((r) => r.state !== 'dispatched' && r.selectedDeviceId)
      .map((r) => r.selectedDeviceId),
  );

  const sendableRows = rows.filter(
    (row) =>
      row.state !== 'dispatched' &&
      !row.loadingPlan &&
      Boolean(row.plan && row.plan.entries.length > 0) &&
      Boolean(row.selectedDeviceId),
  );

  async function sendAssignments() {
    if (sending || sendableRows.length === 0) return;
    setSending(true);
    let anyDispatched = false;
    for (const row of sendableRows) {
      updateRow(row.student.id, {
        state: 'sending',
        message: undefined,
        activeDeviceLabel: undefined,
      });
      try {
        const res = await api.assignStudentToDevice(row.selectedDeviceId, {
          studentId: row.student.id,
          contextId: row.contextId,
        });
        upsertDeviceLocally(res.device);
        anyDispatched = true;
        updateRow(row.student.id, {
          state: 'dispatched',
          message: `Sent to ${res.device.label}`,
        });
      } catch (e) {
        if (e instanceof ApiError) {
          if (e.status === 409 && e.problem.code === 'ACTIVE_CONTEXT_EXISTS') {
            const labelExt = e.problem.extensions?.activeDeviceLabel;
            const activeDeviceLabel =
              typeof labelExt === 'string' && labelExt.trim() ? labelExt.trim() : undefined;
            updateRow(row.student.id, {
              state: 'conflict',
              activeDeviceLabel,
              contextId: crypto.randomUUID(),
              message: activeDeviceLabel
                ? `${row.student.alias} already has an active session on ${activeDeviceLabel}. End & release ${activeDeviceLabel} before assigning a new tablet.`
                : `${row.student.alias} already has an active learning session. Release it in Classroom first.`,
            });
            continue;
          }
          if (e.status === 409 && e.problem.code === 'DEVICE_BUSY') {
            void reloadDevices();
            updateRow(row.student.id, {
              state: 'error',
              selectedDeviceId: '',
              contextId: crypto.randomUUID(),
              message:
                'That tablet just received another assignment. Choose another Standby tablet.',
            });
            continue;
          }
          if (e.status === 409 && e.problem.code === 'EMPTY_LEARNING_PLAN') {
            updateRow(row.student.id, {
              state: 'error',
              selectedDeviceId: '',
              contextId: crypto.randomUUID(),
              message: 'This student has 0 planned activities. Arrange 1–3 activities first.',
            });
            continue;
          }
        }
        updateRow(row.student.id, {
          state: 'error',
          message: e instanceof Error ? e.message : 'Assignment could not be confirmed.',
        });
      }
    }
    setSending(false);
    if (anyDispatched) {
      onDispatched?.();
    }
  }

  async function releaseConflictingAndRetry(row: DispatchRow) {
    if (sending) return;
    const conflictingDevice = devices.find(
      (d) =>
        d.currentStudent?.id === row.student.id ||
        (row.activeDeviceLabel && d.label === row.activeDeviceLabel),
    );
    if (!conflictingDevice) {
      navigate('/teacher/classroom');
      onClose();
      return;
    }
    setSending(true);
    try {
      const released = await api.releaseClassroomDevice(conflictingDevice.classroomDeviceId, {
        force: true,
      });
      upsertDeviceLocally(released);
      const targetDeviceId = row.selectedDeviceId || released.classroomDeviceId;
      const nextContextId = crypto.randomUUID();
      const assigned = await api.assignStudentToDevice(targetDeviceId, {
        studentId: row.student.id,
        contextId: nextContextId,
      });
      upsertDeviceLocally(assigned.device);
      updateRow(row.student.id, {
        selectedDeviceId: targetDeviceId,
        contextId: nextContextId,
        state: 'dispatched',
        activeDeviceLabel: undefined,
        message: `Released ${conflictingDevice.label} and sent to ${assigned.device.label}`,
      });
      onDispatched?.();
    } catch (e) {
      updateRow(row.student.id, {
        state: 'error',
        message: e instanceof Error ? e.message : 'Could not release previous session.',
      });
    } finally {
      setSending(false);
    }
  }

  function liveBadgeForDispatched(deviceIdValue: string): { label: string; ready: boolean } {
    const liveDevice: ClassroomDevice | undefined = devices.find(
      (d) => d.classroomDeviceId === deviceIdValue,
    );
    if (!liveDevice?.currentContext) return { label: 'Sent', ready: false };
    if (
      liveDevice.currentContext.status === 'ACTIVE' ||
      (liveDevice.liveState &&
        liveDevice.liveState.screen !== 'STANDBY' &&
        liveDevice.liveState.screen !== 'PREPARING')
    ) {
      return { label: `${liveDevice.label} · Ready`, ready: true };
    }
    return { label: `${liveDevice.label} · Preparing…`, ready: false };
  }

  const allDispatched =
    rows.length > 0 &&
    rows.every((r) => r.state === 'dispatched' || (r.plan && r.plan.entries.length === 0));

  return (
    <Dialog
      title={
        rows.length === 1
          ? `Assign ${rows[0].student.alias} to a tablet`
          : `Assign ${rows.length} students to paired tablets`
      }
      size="wide"
      surfaceId="S-21"
      busy={sending}
      onClose={onClose}
    >
      <div className="classroom-dispatch-form">
        <div className="classroom-dispatch-body stack">
          <p className="muted">
            Pair each student with an available Standby tablet. Each tablet downloads its activities
            automatically and opens the student’s learning plan with no password required.
          </p>

          {devices.length === 0 && (
            <Notice
              title="No tablets are paired yet"
              tone="info"
              action={
                <Button
                  variant="secondary"
                  onClick={() => {
                    onClose();
                    navigate('/teacher/classroom');
                  }}
                >
                  Open Classroom to pair tablets
                </Button>
              }
            >
              Open Classroom and tap <strong>Pair a tablet</strong> to scan a QR code or enter a
              6-character short code on your student tablets.
            </Notice>
          )}

          {devices.length > 0 &&
            standbyDevices.length === 0 &&
            !rows.some((r) => r.state === 'dispatched') && (
              <Notice
                title="All paired tablets are currently assigned"
                tone="warning"
                action={
                  <Button
                    variant="secondary"
                    onClick={() => {
                      onClose();
                      navigate('/teacher/classroom');
                    }}
                  >
                    Manage tablets in Classroom
                  </Button>
                }
              >
                End &amp; release a finished tablet or pair another tablet (up to 10) in Classroom.
              </Notice>
            )}

          <ul className="classroom-dispatch-list" role="list">
            {rows.map((row) => {
              const emptyPlan = !row.loadingPlan && row.plan && row.plan.entries.length === 0;
              const dispatchedStatus =
                row.state === 'dispatched'
                  ? liveBadgeForDispatched(row.selectedDeviceId)
                  : undefined;
              const selectId = `assign-device-${row.student.id}`;

              return (
                <li className="classroom-dispatch-row" key={row.student.id}>
                  <div className="classroom-dispatch-student">
                    <Avatar avatarKey={row.student.avatarKey} />
                    <div>
                      <div className="activity-row-heading">
                        <strong>{row.student.alias}</strong>
                        <span className="badge locale-badge">
                          {localeBadge(row.student.settings.language)}
                        </span>
                      </div>
                      <p className="muted">
                        {row.loadingPlan
                          ? 'Checking saved activities…'
                          : `${row.plan?.entries.length ?? 0} ${
                              (row.plan?.entries.length ?? 0) === 1 ? 'activity' : 'activities'
                            } saved`}
                      </p>
                    </div>
                  </div>

                  <div className="classroom-dispatch-target">
                    {dispatchedStatus ? (
                      <span
                        className={`badge ${
                          dispatchedStatus.ready ? 'classroom-pill--ok' : 'classroom-pill--info'
                        }`}
                        role="status"
                      >
                        {dispatchedStatus.label}
                      </span>
                    ) : (
                      <>
                        <label className="sr-only" htmlFor={selectId}>
                          {`Select tablet for ${row.student.alias}`}
                        </label>
                        <select
                          id={selectId}
                          aria-label={`Tablet for ${row.student.alias}`}
                          disabled={
                            sending ||
                            row.loadingPlan ||
                            Boolean(emptyPlan) ||
                            standbyDevices.length === 0
                          }
                          value={row.selectedDeviceId}
                          onChange={(event) => {
                            const value = event.target.value;
                            updateRow(row.student.id, {
                              selectedDeviceId: value,
                              state: 'idle',
                              message: undefined,
                            });
                          }}
                        >
                          <option value="">
                            {emptyPlan ? 'Arrange activities first' : 'Do not assign yet'}
                          </option>
                          {standbyDevices.map((device) => {
                            const usedElsewhere =
                              chosenDeviceIds.has(device.classroomDeviceId) &&
                              row.selectedDeviceId !== device.classroomDeviceId;
                            return (
                              <option
                                key={device.classroomDeviceId}
                                value={device.classroomDeviceId}
                                disabled={usedElsewhere}
                              >
                                {device.label}{' '}
                                {device.online ? '(Standby · Online)' : '(Standby · Offline)'}
                                {usedElsewhere ? ' — selected above' : ''}
                              </option>
                            );
                          })}
                        </select>
                      </>
                    )}
                  </div>

                  {row.message &&
                    row.state !== 'dispatched' &&
                    (() => {
                      let noticeTitle = 'Could not assign';
                      if (row.state === 'conflict') {
                        noticeTitle = `Already active${row.activeDeviceLabel ? ` on ${row.activeDeviceLabel}` : ''}`;
                      } else if (emptyPlan) {
                        noticeTitle = 'Empty learning plan';
                      }

                      let noticeAction: React.ReactNode = undefined;
                      if (row.state === 'conflict') {
                        noticeAction = (
                          <Button
                            variant="secondary"
                            disabled={sending}
                            onClick={() => void releaseConflictingAndRetry(row)}
                          >
                            {row.activeDeviceLabel
                              ? `Release ${row.activeDeviceLabel} & send`
                              : 'Open Classroom'}
                          </Button>
                        );
                      } else if (emptyPlan) {
                        noticeAction = (
                          <a
                            className="button secondary"
                            href={`/teacher/students/${encodeURIComponent(row.student.id)}/plan`}
                          >
                            Edit activities
                          </a>
                        );
                      }

                      return (
                        <div className="classroom-dispatch-feedback">
                          <Notice
                            title={noticeTitle}
                            tone="warning"
                            live="alert"
                            action={noticeAction}
                          >
                            {row.message}
                          </Notice>
                        </div>
                      );
                    })()}
                </li>
              );
            })}
          </ul>
        </div>

        <div className="classroom-dispatch-footer actions between">
          <Button data-safe variant="secondary" disabled={sending} onClick={onClose}>
            {allDispatched ? 'Done' : 'Close'}
          </Button>
          <div className="actions">
            {rows.some((r) => r.state === 'dispatched') && (
              <Button
                variant="secondary"
                disabled={sending}
                onClick={() => {
                  onClose();
                  navigate('/teacher/classroom');
                }}
              >
                Open Classroom wall
              </Button>
            )}
            {!allDispatched && (
              <Button
                pending={sending}
                disabled={sendableRows.length === 0}
                onClick={() => void sendAssignments()}
              >
                {(() => {
                  if (sending) return 'Sending to tablets…';
                  return sendableRows.length <= 1
                    ? 'Send to tablet'
                    : `Send to ${sendableRows.length} tablets`;
                })()}
              </Button>
            )}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
