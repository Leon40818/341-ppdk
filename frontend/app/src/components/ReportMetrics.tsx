import type { Counts, DTO } from '../api/types';
import { Popover } from './ui';

const groups: { title: string; note: string; keys: (keyof Counts)[] }[] = [
  {
    title: 'Question outcomes',
    note: 'Breakdown of planned questions in this period.',
    keys: ['plannedItems', 'resolvedItems', 'skippedItems', 'unfinishedItems', 'unattemptedItems'],
  },
  {
    title: 'Answer evidence',
    note: 'First-attempt responses and unassisted correct answers.',
    keys: ['firstSubmitted', 'firstCorrectUnassisted'],
  },
  {
    title: 'Support used',
    note: 'Questions using help or examples (may overlap) and audio replays.',
    keys: ['hintedItems', 'demonstratedItems', 'replayCount'],
  },
];
const countLabels: Record<keyof Counts, string> = {
  plannedItems: 'Planned questions',
  resolvedItems: 'Resolved questions',
  skippedItems: 'Skipped questions',
  unfinishedItems: 'Unfinished questions',
  unattemptedItems: 'Unstarted questions',
  firstSubmitted: 'Questions answered',
  firstCorrectUnassisted: 'Correct first time without help',
  hintedItems: 'Questions with help',
  demonstratedItems: 'Questions with an example',
  replayCount: 'Replays (times)',
};
const overviewLabels = [
  'Completed practices',
  'With skipped questions',
  'Ended early',
  'Participation rewards',
];
const rateLabels = [
  'Completed practice rate',
  'Correct first time without help',
  'Questions answered',
  'Questions resolved',
];

function MetricInfoIcon() {
  return (
    <svg
      className="metric-info-svg"
      viewBox="0 0 20 20"
      width="20"
      height="20"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="10" cy="10" r="10" fill="currentColor" />
      <circle cx="10" cy="5.75" r="1.25" fill="#ffffff" />
      <rect x="8.85" y="8.6" width="2.3" height="6.4" rx="1.15" fill="#ffffff" />
    </svg>
  );
}

function CountGroups({ counts }: { counts?: Counts }) {
  return (
    <div className="count-groups">
      {groups.map((group) => (
        <section className="panel count-group" key={group.title}>
          <h2>{group.title}</h2>
          <p className="muted">{group.note}</p>
          <dl className="count-group-values">
            {group.keys.map((key) => (
              <div key={key}>
                <dt>{countLabels[key]}</dt>
                <dd>{counts ? counts[key] : '…'}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

export function ReportMetrics({ summary }: { summary: DTO['Summary'] }) {
  const count = summary.counts;
  const total = summary.completedCount + summary.finishedWithSkipsCount + summary.endedEarlyCount;
  const hasClosedSessions = summary.plannedActivityCount > 0;
  const sessionPct =
    summary.sessionCompletionRate === null
      ? null
      : `${Number((summary.sessionCompletionRate * 100).toFixed(1))}%`;
  const values = [
    summary.completedCount,
    summary.finishedWithSkipsCount,
    summary.endedEarlyCount,
    summary.rewardCount,
  ];
  const dynamicRateLabels = [
    hasClosedSessions ? 'Planned session completion' : rateLabels[0],
    rateLabels[1],
    rateLabels[2],
    rateLabels[3],
  ];
  const denominatorUnits = [
    hasClosedSessions ? 'planned activities' : 'practices',
    'answered questions',
    'planned questions',
    'planned questions',
  ];
  const metrics = [
    {
      value: summary.completionRate,
      n: hasClosedSessions ? summary.completedActivityCount : summary.completedCount,
      d: hasClosedSessions ? summary.plannedActivityCount : total,
      definition: hasClosedSessions
        ? 'Completed planned activities / all planned activities in closed sessions (including unstarted slots)'
        : 'Completed practices / all completed, finished with skips and ended-early practices',
    },
    {
      value: summary.firstCorrectRate,
      n: count.firstCorrectUnassisted,
      d: count.firstSubmitted,
      definition: 'Questions correct first time without help / questions answered',
    },
    {
      value: summary.responseCoverage,
      n: count.firstSubmitted,
      d: count.plannedItems,
      definition: 'Questions answered / planned questions',
    },
    {
      value: summary.resolutionRate,
      n: count.resolvedItems,
      d: count.plannedItems,
      definition: 'Resolved questions / planned questions',
    },
  ];
  return (
    <>
      <section className="panel planned-session-banner" aria-label="Planned session progress">
        <div className="planned-session-header">
          <div>
            <h2>Planned session progress (closed sessions)</h2>
            <p className="muted">Completed and unstarted activities across closed sessions.</p>
          </div>
          <strong className="planned-session-rate">
            {sessionPct ?? 'No closed sessions in period'}
          </strong>
        </div>
        <dl className="planned-session-stats">
          <div>
            <dt>Completed / planned</dt>
            <dd>
              {summary.completedActivityCount} / {summary.plannedActivityCount}
            </dd>
          </div>
          <div>
            <dt>Unstarted planned activities</dt>
            <dd>{summary.unstartedActivityCount}</dd>
          </div>
          <div>
            <dt>Session completion rate</dt>
            <dd>{sessionPct ?? '—'}</dd>
          </div>
        </dl>
      </section>
      <div className="metrics-grid">
        {overviewLabels.map((label, index) => (
          <section className="panel metric state-metric" key={label}>
            <h2>{label}</h2>
            <strong>{values[index]}</strong>
            <p className="muted">
              {index === 3 ? 'reward' : 'practice'}
              {values[index] === 1 ? '' : 's'}
            </p>
          </section>
        ))}
      </div>
      <div className="metrics-grid">
        {metrics.map((metric, index) => (
          <section className="panel metric" key={dynamicRateLabels[index]}>
            <div className="metric-heading">
              <h2>{dynamicRateLabels[index]}</h2>
              <Popover
                label={`About ${dynamicRateLabels[index].toLowerCase()}`}
                surfaceId="S-23"
                iconNode={<MetricInfoIcon />}
              >
                <p className="metric-formula">
                  {metric.n} / {metric.d} ={' '}
                  {metric.value === null ? '—' : `${Number((metric.value * 100).toFixed(1))}%`}
                </p>
                <p>{metric.definition}. A zero denominator means there is not enough data.</p>
                <p>Based on confirmed practice records.</p>
              </Popover>
            </div>
            <strong>
              {metric.value === null ? '—' : `${Number((metric.value * 100).toFixed(1))}%`}
            </strong>
            <p className="metric-denominator">
              {metric.n} / {metric.d} {denominatorUnits[index]}
              {metric.value === null && <span> · Not enough data</span>}
            </p>
          </section>
        ))}
      </div>
      <CountGroups counts={count} />
    </>
  );
}

/** Geometry only. No number or ratio is guessed while the summary is unavailable. */
export function ReportMetricsSkeleton() {
  return (
    <div aria-hidden="true">
      {[overviewLabels, rateLabels].map((labels, index) => (
        <div className="metrics-grid" key={index}>
          {labels.map((label) => (
            <section className="panel metric" key={label}>
              <h2>{label}</h2>
              <strong>…</strong>
              <p>Loading</p>
            </section>
          ))}
        </div>
      ))}
      <CountGroups />
    </div>
  );
}
