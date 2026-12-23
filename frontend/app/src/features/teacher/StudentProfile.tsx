import { ErrorDetails } from '../../components/ErrorDetails';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../../api/client';
import type { Student } from '../../api/types';
import { useQuery } from '../../api/useQuery';
import { Button } from '../../components/Button';
import { StudentBreadcrumb, StudentWorkspaceNav } from '../../components/StudentWorkspaceNav';
import { Dialog, Identity, Notice } from '../../components/ui';
import { localeBadge, localeLabel } from '../shared/ActivityPresentation';
import { readCachedStudent, rememberStudent } from '../shared/student-cache';
import { ProfileActions, ProfilePanels } from './ProfilePresentation';
import { StudentEditor } from './StudentEditor';
import { AssignTabletsDialog } from '../classroom/AssignTabletsDialog';
import { useOptionalClassroomEvents } from '../classroom/ClassroomEventContext';

export function StudentProfile({ studentId }: { studentId: string }) {
  const classroom = useOptionalClassroomEvents();
  const result = useQuery('student:' + studentId, async () => {
    const [student, plan] = await Promise.all([api.student(studentId), api.plan(studentId)]);
    const catalog = await api.activities(student.settings.language === 'ms' ? 'ms' : 'en');
    return { student, plan, catalog };
  });
  const [editing, setEditing] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [archiveStale, setArchiveStale] = useState(false);
  const [archiveLatest, setArchiveLatest] = useState<Student>();
  const archiveDialogRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (archiveStale) {
      archiveDialogRef.current?.querySelector<HTMLElement>('[data-conflict-reload]')?.focus();
    }
  }, [archiveStale]);
  const student = result.data?.student;
  const cachedStudent = readCachedStudent(studentId);
  const displayStudent = student ?? cachedStudent;
  useEffect(() => {
    rememberStudent(student);
  }, [student]);
  const assignedDevice = classroom?.devices.find((d) => d.currentStudent?.id === studentId);
  function closeArchiveDialog() {
    setArchiving(false);
    setArchiveStale(false);
    setArchiveLatest(undefined);
    setError('');
  }
  async function archive() {
    if (busy || archiveStale) return;
    setBusy(true);
    setError('');
    try {
      await api.updateStudent(studentId, { archived: true });
      closeArchiveDialog();
      result.reload();
    } catch (e) {
      if (e instanceof ApiError && [412, 428].includes(e.status)) {
        setArchiveStale(true);
        setArchiveLatest(undefined);
        setError('');
      } else {
        setError(e instanceof Error ? e.message : 'Unable to archive.');
      }
    } finally {
      setBusy(false);
    }
  }
  async function reloadForArchive() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const refreshed = await api.student(studentId);
      if (refreshed.archived) {
        closeArchiveDialog();
        result.reload();
        return;
      }
      setArchiveLatest(refreshed);
      setArchiveStale(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to reload the current version.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <StudentBreadcrumb
        studentId={studentId}
        studentAlias={displayStudent?.alias}
        active="Overview"
      />
      {!result.error && (
        <>
          <Identity
            title={displayStudent?.alias ?? 'Student'}
            alias={displayStudent?.alias}
            avatarKey={displayStudent?.avatarKey}
            loading={result.loading && !displayStudent}
            subtitle={student ? `Overview · ${localeLabel(student.settings.language)}` : 'Overview'}
            backHref="/teacher/students"
            backLabel="Back to students"
          >
            {student && (
              <span
                className="badge locale-badge"
                aria-label={`Instructional language: ${localeLabel(student.settings.language)}`}
              >
                {localeBadge(student.settings.language)} · {localeLabel(student.settings.language)}
              </span>
            )}
          </Identity>
          <StudentWorkspaceNav studentId={studentId} active="Overview" />
        </>
      )}
      {result.loading && <p role="status">Loading profile…</p>}
      {result.error && (
        <Notice
          tone="danger"
          title="Profile unavailable"
          action={<Button onClick={result.reload}>Retry</Button>}
        >
          <ErrorDetails error={result.error} />
        </Notice>
      )}
      {student && result.data && (
        <>
          {student.archived && (
            <Notice title="Archived profile" tone="neutral">
              History is retained. An existing learning arrangement is not automatically closed.
            </Notice>
          )}
          {assignedDevice && (
            <Notice
              title={`Assigned on ${assignedDevice.label}`}
              tone="info"
              action={
                <a
                  className="button secondary"
                  href={`/teacher/classroom/observe/${encodeURIComponent(assignedDevice.classroomDeviceId)}`}
                >
                  Observe live
                </a>
              }
            >
              This student currently has a learning session assigned on{' '}
              <strong>{assignedDevice.label}</strong>. Manage or release it from Classroom.
            </Notice>
          )}
          <ProfilePanels
            student={student}
            studentId={studentId}
            data={result.data}
            onEdit={() => setEditing(true)}
            onAssignTablet={classroom ? () => setAssigning(true) : undefined}
          />
          <ProfileActions
            student={student}
            studentId={studentId}
            data={result.data}
            onArchive={() => setArchiving(true)}
          />
          {assigning && classroom && (
            <AssignTabletsDialog
              students={[student]}
              onClose={() => setAssigning(false)}
              onDispatched={() => void classroom.reloadDevices()}
            />
          )}
          {editing && (
            <StudentEditor
              student={student}
              onClose={() => setEditing(false)}
              onSaved={() => {
                setEditing(false);
                result.reload();
              }}
            />
          )}
          {archiving && (
            <Dialog
              title="Archive this student?"
              surfaceId="S-04"
              onClose={closeArchiveDialog}
              busy={busy}
            >
              <p>
                <strong>{(archiveLatest ?? student).alias}</strong> will become read only. This
                cannot be undone. History and saved records are kept; an active learning session is
                not closed.
              </p>
              {archiveStale && (
                <div ref={archiveDialogRef}>
                  <Notice tone="warning" live="alert" title="Review the current version">
                    <p>
                      Someone saved changes to this student first. Reload the current version before
                      confirming archive.
                    </p>
                    <Button
                      variant="secondary"
                      data-conflict-reload
                      onClick={() => void reloadForArchive()}
                      pending={busy}
                    >
                      Reload current version
                    </Button>
                  </Notice>
                </div>
              )}
              {archiveLatest && !archiveStale && (
                <Notice tone="info" live="status" title="Current version loaded">
                  Current alias: {archiveLatest.alias} · version {archiveLatest.version}. Confirm if
                  you still want to archive this student.
                </Notice>
              )}
              {error && (
                <Notice tone="danger" title="Not archived">
                  {error}
                </Notice>
              )}
              <div className="actions">
                <Button data-safe variant="secondary" onClick={closeArchiveDialog} disabled={busy}>
                  Keep student
                </Button>
                <Button
                  variant="danger"
                  onClick={() => void archive()}
                  pending={busy}
                  disabled={archiveStale}
                >
                  Archive student
                </Button>
              </div>
            </Dialog>
          )}
        </>
      )}
    </>
  );
}
