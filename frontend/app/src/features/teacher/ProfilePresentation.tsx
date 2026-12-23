import type { DTO, Student } from '../../api/types';
import { Button } from '../../components/Button';
import { ActivityRow, Notice, Panel, SettingsSummary } from '../../components/ui';

type ProfileData = { plan: DTO['Plan']; catalog: DTO['ActivityCatalog'] };
/** Two-column desktop overview: student supports & profile alongside planned activities. */
export function ProfilePanels({
  student,
  studentId,
  data,
  onEdit,
  onAssignTablet,
}: {
  student: Student;
  studentId: string;
  data: ProfileData;
  onEdit: () => void;
  onAssignTablet?: () => void;
}) {
  return (
    <div className="profile-panels profile-columns">
      <Panel
        title="Learning supports"
        action={
          !student.archived && (
            <Button variant="secondary" onClick={onEdit}>
              Edit profile
            </Button>
          )
        }
      >
        <SettingsSummary
          settings={student.settings}
          basis="Defaults for the next learning session"
        />
      </Panel>
      <Panel
        title="Next session activities"
        action={
          !student.archived && (
            <a className="button secondary" href={`/teacher/students/${studentId}/plan`}>
              Edit activities
            </a>
          )
        }
      >
        <p className="muted">
          {data.plan.entries.length} {data.plan.entries.length === 1 ? 'activity' : 'activities'}{' '}
          arranged for the next learning session
        </p>
        {data.plan.entries.map((entry, index) => {
          const activity = data.catalog.items.find(
            (a) => a.id === entry.activityId && a.version === entry.activityVersion,
          );
          return activity ? (
            <ActivityRow activity={activity} key={activity.id} index={index} />
          ) : (
            <Notice key={entry.activityId} title="Activity version unavailable" tone="warning">
              {entry.activityId} · Version {entry.activityVersion}
            </Notice>
          );
        })}
        {!data.plan.entries.length && (
          <div className="empty">
            <h3>Choose activities to begin</h3>
            <p>Choose 1–3 activities in the order you would like to offer them.</p>
          </div>
        )}
        {!student.archived && data.plan.entries.length > 0 && (
          <div className="actions">
            {onAssignTablet ? (
              <Button onClick={onAssignTablet}>Assign to tablet</Button>
            ) : (
              <a className="button primary" href="/teacher/classroom">
                Assign in Classroom
              </a>
            )}
          </div>
        )}
      </Panel>
    </div>
  );
}
export function ProfileActions({
  student,
  onArchive,
}: {
  student: Student;
  studentId: string;
  data: ProfileData;
  onArchive: () => void;
}) {
  if (student.archived) return null;
  return (
    <section className="profile-danger-zone section-gap" aria-label="Archive student">
      <h2>Archive student</h2>
      <p>Archive this profile while keeping past practice history.</p>
      <Button variant="danger" onClick={onArchive}>
        Archive student
      </Button>
    </section>
  );
}
