import type { ReactNode } from 'react';
import type { DTO, Student } from '../../api/types';
import { ActivityRow, Checklist, Panel, SettingsSummary } from '../../components/ui';
import type { Check } from './HandoffPresentation';

type CurrentData = { student: Student; plan: DTO['Plan']; catalog: DTO['ActivityCatalog'] };
/** Before preparation, this view labels all displayed settings as current, not frozen. */
export function InitialHandoff({
  data,
  loading,
  waiting,
}: {
  data?: CurrentData;
  loading: boolean;
  waiting: Check[];
}) {
  let activitiesContent: ReactNode;
  if (loading) {
    activitiesContent = (
      <div>
        <p role="status">Loading the saved arrangement…</p>
        {[0, 1, 2].map((slot) => (
          <div className="activity-row skeleton-row" aria-hidden="true" key={slot}>
            <span className="activity-thumbnail skeleton-block" />
            <div className="grow">
              <span className="skeleton-line" />
              <span className="skeleton-line" />
            </div>
          </div>
        ))}
      </div>
    );
  } else if (data?.plan.entries.length) {
    activitiesContent = data.plan.entries.map((entry, index) => {
      const activity = data.catalog.items.find(
        (a) => a.id === entry.activityId && a.version === entry.activityVersion,
      );
      return activity ? (
        <ActivityRow key={activity.id} activity={activity} index={index} />
      ) : (
        <p key={entry.activityId}>
          {entry.activityId} · Version {entry.activityVersion}
        </p>
      );
    });
  } else {
    activitiesContent = (
      <p className="muted">No activities arranged for the next learning session.</p>
    );
  }
  return (
    <>
      <div className="two-column" aria-busy={loading || undefined}>
        <Panel title="Activities to prepare">{activitiesContent}</Panel>
        <Panel title="Current profile">
          {data ? (
            <SettingsSummary
              settings={data.student.settings}
              basis="For the next session"
              variant="compact"
            />
          ) : (
            <div className="settings-loading">
              <p>Loading learning supports…</p>
              {[0, 1, 2, 3, 4].map((slot) => (
                <span key={slot} className="skeleton-line" aria-hidden="true" />
              ))}
            </div>
          )}
        </Panel>
      </div>
      <div className="section-gap">
        <Panel title="Device checks">
          <Checklist checks={waiting} />
        </Panel>
      </div>
    </>
  );
}
