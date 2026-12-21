import type { DTO } from '../api/types';
import { Button } from './Button';
import { formatTime, stateLabels } from '../features/reporting/filters';
const statusTone = {
  completed: 'success',
  finished_with_skips: 'warning',
  ended_early: '',
} as const;
export function AttemptList({
  items,
  catalog,
  onQuickView,
}: {
  items: DTO['AttemptListItem'][];
  catalog: Pick<DTO['ActivitySummary'], 'id' | 'version' | 'title'>[];
  onQuickView: (id: string) => void;
}) {
  return (
    <div className="attempt-list">
      {items.length > 0 && (
        <div className="attempt-list-head" aria-hidden="true">
          <span>Activity</span>
          <span>Occurred (UTC+8)</span>
          <span>Received (UTC+8)</span>
          <span>Status</span>
          <span>Detail</span>
        </div>
      )}
      {items.map((item) => {
        const activity = catalog.find(
          (a) => a.id === item.activityId && a.version === item.activityVersion,
        );
        const title = activity?.title ?? item.activityId;
        const occurredLabel = formatTime(item.occurredAt);
        return (
          <article className="attempt-row" key={item.attemptId} data-context-id={item.contextId}>
            <div>
              <h3>
                {title} · Version {item.activityVersion}
              </h3>
              <p className="muted">
                Approx. {(item.activeMs / 1000).toFixed(1)}s interaction ·{' '}
                {item.counts.resolvedItems} resolved / {item.counts.plannedItems} planned · Session{' '}
                {item.contextId.slice(0, 8)}
              </p>
            </div>
            <p>
              <small className="mobile-label">Occurred (UTC+8): </small>
              {occurredLabel}
              {Date.parse(item.occurredAt) > Date.parse(item.receivedAt) && (
                <small className="clock-warning">
                  Device clock may be inaccurate. Original times are kept.
                </small>
              )}
            </p>
            <p>
              <small className="mobile-label">Received (UTC+8): </small>
              {formatTime(item.receivedAt)}
            </p>
            <p>
              <span className="mobile-label">Status: </span>
              <span className={`badge ${statusTone[item.state]}`}>{stateLabels[item.state]}</span>
            </p>
            <Button
              variant="secondary"
              aria-label={`Quick view: ${title}, ${occurredLabel}`}
              onClick={() => onQuickView(item.attemptId)}
            >
              Quick view
            </Button>
          </article>
        );
      })}
    </div>
  );
}
