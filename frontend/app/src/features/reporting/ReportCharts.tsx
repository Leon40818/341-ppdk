import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DTO } from '../../api/types';

export interface ReportChartsProps {
  summary: DTO['Summary'];
  attempts?: DTO['AttemptPage'];
  contexts?: DTO['StudentContextListResponse'];
  catalog?: Pick<DTO['ActivitySummary'], 'id' | 'version' | 'title'>[];
}

const PALETTE = {
  independent: '#365c3d',
  supported: '#315d83',
  skipped: '#b87214',
  remaining: '#c8b8a8',
  replay: '#97472f',
  grid: '#e2d1bf',
  text: '#442f28',
  muted: '#665045',
  surface: '#fffcf7',
} as const;

const TOOLTIP_STYLE = {
  backgroundColor: '#ffffff',
  border: '1px solid #92735e',
  borderRadius: '12px',
  color: '#442f28',
  fontSize: '0.875rem',
} as const;

const SHORT_TIME_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'Asia/Kuala_Lumpur',
});

function formatShortTime(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return SHORT_TIME_FORMATTER.format(new Date(parsed));
}

function pct(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Number(((numerator / denominator) * 100).toFixed(1));
}

function truncateLabel(text: string, max = 18): string {
  return text.length <= max ? text : text.slice(0, max - 1).trimEnd() + '…';
}

export function ReportCharts({ summary, attempts, contexts, catalog = [] }: ReportChartsProps) {
  const counts = summary.counts;
  const plannedSessions = summary.plannedActivityCount;
  const completedSessions = summary.completedActivityCount;
  const unstartedSessions = summary.unstartedActivityCount;
  const partialSessions = Math.max(0, plannedSessions - completedSessions - unstartedSessions);
  const activeSessionCount = contexts?.items.filter((item) => item.status === 'ACTIVE').length ?? 0;

  const sessionPctText =
    summary.sessionCompletionRate === null
      ? '—'
      : `${Number((summary.sessionCompletionRate * 100).toFixed(1))}%`;

  const donutData = [
    { name: 'Completed planned', value: completedSessions, fill: PALETTE.independent },
    ...(partialSessions > 0
      ? [{ name: 'Partial (skipped or stopped)', value: partialSessions, fill: PALETTE.skipped }]
      : []),
    { name: 'Unstarted planned', value: unstartedSessions, fill: PALETTE.remaining },
  ].filter((slice) => slice.value > 0);

  const plannedItems = counts.plannedItems;
  const independentCount = counts.firstCorrectUnassisted;
  const supportedResolvedCount = Math.max(0, counts.resolvedItems - counts.firstCorrectUnassisted);
  const skippedCount = counts.skippedItems;
  const remainingCount = counts.unfinishedItems + counts.unattemptedItems;

  const masterySegments = [
    {
      key: 'independentPct',
      label: 'Independent first try',
      count: independentCount,
      percent: pct(independentCount, plannedItems),
      fill: PALETTE.independent,
    },
    {
      key: 'supportedPct',
      label: 'Resolved with support',
      count: supportedResolvedCount,
      percent: pct(supportedResolvedCount, plannedItems),
      fill: PALETTE.supported,
    },
    {
      key: 'skippedPct',
      label: 'Skipped',
      count: skippedCount,
      percent: pct(skippedCount, plannedItems),
      fill: PALETTE.skipped,
    },
    {
      key: 'remainingPct',
      label: 'Unfinished / unattempted',
      count: remainingCount,
      percent: pct(remainingCount, plannedItems),
      fill: PALETTE.remaining,
    },
  ];

  const exactPct = (count: number) => (plannedItems > 0 ? (count / plannedItems) * 100 : 0);
  const masteryRow = [
    {
      name: 'Questions',
      independentPct: exactPct(independentCount),
      supportedPct: exactPct(supportedResolvedCount),
      skippedPct: exactPct(skippedCount),
      remainingPct: exactPct(remainingCount),
    },
  ];

  const supportRows = [
    {
      name: 'With help',
      fullLabel: 'Questions with help',
      count: counts.hintedItems,
      fill: PALETTE.supported,
    },
    {
      name: 'With example',
      fullLabel: 'Questions with an example',
      count: counts.demonstratedItems,
      fill: PALETTE.replay,
    },
    {
      name: 'Audio replays',
      fullLabel: 'Audio prompt replays',
      count: counts.replayCount,
      fill: PALETTE.skipped,
    },
  ];
  const totalSupportEvents = counts.hintedItems + counts.demonstratedItems + counts.replayCount;
  const maxSupportValue = Math.max(4, ...supportRows.map((row) => row.count));

  const attemptItems = attempts?.items ?? [];
  const chronological = [...attemptItems]
    .sort(
      (a, b) =>
        Date.parse(a.occurredAt) - Date.parse(b.occurredAt) ||
        a.attemptId.localeCompare(b.attemptId),
    )
    .map((item, idx) => {
      const title =
        catalog.find((c) => c.id === item.activityId && c.version === item.activityVersion)
          ?.title ?? item.activityId;
      return {
        slot: `#${idx + 1}`,
        when: formatShortTime(item.occurredAt),
        title,
        independentRate: pct(item.counts.firstCorrectUnassisted, item.counts.plannedItems),
        resolvedRate: pct(item.counts.resolvedItems, item.counts.plannedItems),
        plannedItems: item.counts.plannedItems,
      };
    });

  const byActivityMap = new Map<
    string,
    {
      activityId: string;
      title: string;
      practices: number;
      planned: number;
      independent: number;
      resolved: number;
    }
  >();
  for (const item of attemptItems) {
    const title =
      catalog.find((c) => c.id === item.activityId && c.version === item.activityVersion)?.title ??
      item.activityId;
    const existing = byActivityMap.get(item.activityId) ?? {
      activityId: item.activityId,
      title,
      practices: 0,
      planned: 0,
      independent: 0,
      resolved: 0,
    };
    existing.practices += 1;
    existing.planned += item.counts.plannedItems;
    existing.independent += item.counts.firstCorrectUnassisted;
    existing.resolved += item.counts.resolvedItems;
    byActivityMap.set(item.activityId, existing);
  }
  const perActivity = [...byActivityMap.values()].map((entry) => ({
    ...entry,
    shortTitle: truncateLabel(entry.title, 18),
    independentRate: pct(entry.independent, entry.planned),
    resolvedRate: pct(entry.resolved, entry.planned),
  }));

  const adultAssistanceLabel =
    summary.adultAssistance === 'UNKNOWN'
      ? 'Adult assistance: Not recorded (UNKNOWN)'
      : `Adult assistance: ${summary.adultAssistance}`;

  return (
    <section
      className="report-charts-section"
      aria-label="Teaching insights and visual progress"
      data-testid="report-charts"
    >
      <div className="report-charts-grid">
        {/* 1. Planned Session Completion Donut */}
        <article className="panel report-chart-card" data-chart="session-completion">
          <div className="report-chart-header">
            <h2>Planned session completion</h2>
            <p className="muted">
              Closed-session completion balance across planned teaching activities.
            </p>
          </div>
          {plannedSessions === 0 ? (
            <div className="report-chart-empty" role="status">
              <strong>No closed planned sessions in this period</strong>
              <p className="muted">
                Completion ring appears once an activated learning session is closed.
                {activeSessionCount > 0
                  ? ` (${activeSessionCount} active ${activeSessionCount === 1 ? 'session is' : 'sessions are'} currently open.)`
                  : ''}
              </p>
            </div>
          ) : (
            <figure
              className="report-chart-figure"
              aria-label={`Planned session completion chart: ${completedSessions} completed and ${unstartedSessions} unstarted out of ${plannedSessions} planned activities (${sessionPctText}).`}
            >
              <div className="report-donut-wrap">
                <ResponsiveContainer
                  width="100%"
                  height={210}
                  initialDimension={{ width: 320, height: 210 }}
                >
                  <PieChart>
                    <Pie
                      data={donutData}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={58}
                      outerRadius={84}
                      paddingAngle={donutData.length > 1 ? 2 : 0}
                      stroke={PALETTE.surface}
                      strokeWidth={2}
                      isAnimationActive={false}
                    />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="report-donut-center" aria-hidden="true">
                  <strong>{sessionPctText}</strong>
                  <span>
                    {completedSessions}/{plannedSessions}
                  </span>
                </div>
              </div>
              <figcaption className="report-chart-legend">
                <div className="report-legend-item">
                  <span
                    className="report-legend-swatch"
                    style={{ backgroundColor: PALETTE.independent }}
                    aria-hidden="true"
                  />
                  <span>Completed: {completedSessions}</span>
                </div>
                {partialSessions > 0 && (
                  <div className="report-legend-item">
                    <span
                      className="report-legend-swatch"
                      style={{ backgroundColor: PALETTE.skipped }}
                      aria-hidden="true"
                    />
                    <span>Partial: {partialSessions}</span>
                  </div>
                )}
                <div className="report-legend-item">
                  <span
                    className="report-legend-swatch report-legend-swatch--muted"
                    style={{ backgroundColor: PALETTE.remaining }}
                    aria-hidden="true"
                  />
                  <span>Unstarted: {unstartedSessions}</span>
                </div>
              </figcaption>
            </figure>
          )}
        </article>

        {/* 2. Question Mastery 100% Stacked Bar */}
        <article className="panel report-chart-card" data-chart="question-mastery">
          <div className="report-chart-header">
            <h2>Question mastery balance</h2>
            <p className="muted">
              Independent first-try mastery versus scaffolded resolution and skips ({plannedItems}{' '}
              planned {plannedItems === 1 ? 'question' : 'questions'}).
            </p>
          </div>
          {plannedItems === 0 ? (
            <div className="report-chart-empty" role="status">
              <strong>No confirmed questions in this period</strong>
              <p className="muted">
                Mastery distribution appears once confirmed practices are recorded for this filter.
              </p>
            </div>
          ) : (
            <figure
              className="report-chart-figure"
              aria-label={`Question mastery stacked bar across ${plannedItems} planned questions: ${independentCount} independent first try, ${supportedResolvedCount} resolved with support, ${skippedCount} skipped, ${remainingCount} unfinished or unattempted.`}
            >
              <div className="report-stacked-wrap">
                <ResponsiveContainer
                  width="100%"
                  height={116}
                  initialDimension={{ width: 420, height: 116 }}
                >
                  <BarChart
                    data={masteryRow}
                    layout="vertical"
                    margin={{ top: 12, right: 16, bottom: 12, left: 8 }}
                  >
                    <XAxis
                      type="number"
                      domain={[0, 100]}
                      ticks={[0, 25, 50, 75, 100]}
                      tickFormatter={(v) => `${v}%`}
                      stroke={PALETTE.muted}
                      tick={{ fill: PALETTE.text, fontSize: 12 }}
                    />
                    <YAxis type="category" dataKey="name" hide />
                    <Tooltip
                      contentStyle={TOOLTIP_STYLE}
                      formatter={(value) => [`${Number(Number(value).toFixed(1))}%`, 'Share']}
                    />
                    <Bar
                      dataKey="independentPct"
                      name="Independent first try"
                      stackId="mastery"
                      fill={PALETTE.independent}
                      barSize={34}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="supportedPct"
                      name="Resolved with support"
                      stackId="mastery"
                      fill={PALETTE.supported}
                      barSize={34}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="skippedPct"
                      name="Skipped"
                      stackId="mastery"
                      fill={PALETTE.skipped}
                      barSize={34}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="remainingPct"
                      name="Unfinished / unattempted"
                      stackId="mastery"
                      fill={PALETTE.remaining}
                      barSize={34}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <figcaption className="report-chart-legend report-chart-legend--grid">
                {masterySegments.map((seg) => (
                  <div className="report-legend-item" key={seg.key}>
                    <span
                      className="report-legend-swatch"
                      style={{ backgroundColor: seg.fill }}
                      aria-hidden="true"
                    />
                    <span>
                      {seg.label}: <strong>{seg.count}</strong> ({seg.percent}%)
                    </span>
                  </div>
                ))}
              </figcaption>
            </figure>
          )}
        </article>

        {/* 3. Scaffolding & Prompt Dependence Horizontal Bar */}
        <article
          className="panel report-chart-card report-chart-card--wide"
          data-chart="scaffolding-dependence"
        >
          <div className="report-chart-header">
            <div>
              <h2>Scaffolding &amp; prompt dependence</h2>
              <p className="muted">
                Tracks help reveals, worked examples (may overlap), and prompt replays to guide
                prompt fading or 2-option vs 3-option adjustments.
              </p>
            </div>
            {plannedItems > 0 && totalSupportEvents === 0 && (
              <span className="badge success">0 prompts used across {plannedItems} questions</span>
            )}
          </div>
          {plannedItems === 0 && totalSupportEvents === 0 ? (
            <div className="report-chart-empty" role="status">
              <strong>No support events recorded yet</strong>
              <p className="muted">
                Help steps, worked examples, and audio replays appear once practices are confirmed.
              </p>
            </div>
          ) : (
            <figure
              className="report-chart-figure"
              aria-label={`Scaffolding and prompt dependence: ${counts.hintedItems} questions with help, ${counts.demonstratedItems} questions with example, and ${counts.replayCount} audio replays.`}
            >
              <ResponsiveContainer
                width="100%"
                height={186}
                initialDimension={{ width: 560, height: 186 }}
              >
                <BarChart
                  data={supportRows}
                  layout="vertical"
                  margin={{ top: 8, right: 24, bottom: 8, left: 8 }}
                >
                  <CartesianGrid stroke={PALETTE.grid} strokeDasharray="3 3" horizontal={false} />
                  <XAxis
                    type="number"
                    domain={[0, maxSupportValue]}
                    allowDecimals={false}
                    stroke={PALETTE.muted}
                    tick={{ fill: PALETTE.text, fontSize: 12 }}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={116}
                    stroke={PALETTE.muted}
                    tick={{ fill: PALETTE.text, fontSize: 13 }}
                  />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Bar
                    dataKey="count"
                    name="Recorded count"
                    barSize={24}
                    radius={[0, 8, 8, 0]}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
              <figcaption className="report-chart-legend">
                {supportRows.map((row) => (
                  <div className="report-legend-item" key={row.name}>
                    <span
                      className="report-legend-swatch"
                      style={{ backgroundColor: row.fill }}
                      aria-hidden="true"
                    />
                    <span>
                      {row.fullLabel}: <strong>{row.count}</strong>
                    </span>
                  </div>
                ))}
              </figcaption>
            </figure>
          )}
        </article>

        {/* 4. Recent Practice Trajectory & Per-Activity Comparison */}
        <article
          className="panel report-chart-card report-chart-card--wide"
          data-chart="practice-trajectory"
        >
          <div className="report-chart-header">
            <div>
              <h2>Recent practice trajectory &amp; activity comparison</h2>
              <p className="muted">
                Derived from confirmed practices on the current report page ({attemptItems.length}{' '}
                shown). Outside-app physical or verbal prompts are not assumed to be zero.
              </p>
            </div>
            <span
              className="badge report-assistance-badge"
              data-assistance={summary.adultAssistance}
            >
              {adultAssistanceLabel}
            </span>
          </div>
          {attemptItems.length === 0 ? (
            <div className="report-chart-empty" role="status">
              <strong>No confirmed practices on this page</strong>
              <p className="muted">
                Chronological trajectory and per-activity comparison appear when confirmed practices
                match the active filters.
              </p>
            </div>
          ) : (
            <div className="report-trajectory-split">
              <figure
                className="report-chart-figure"
                aria-label={`Chronological practice trajectory across ${chronological.length} confirmed practices comparing independent first-try rate and resolved rate.`}
              >
                <h3 className="report-subchart-title">Chronological trend (oldest → newest)</h3>
                <ResponsiveContainer
                  width="100%"
                  height={220}
                  initialDimension={{ width: 460, height: 220 }}
                >
                  <LineChart
                    data={chronological}
                    margin={{ top: 12, right: 16, bottom: 8, left: 0 }}
                  >
                    <CartesianGrid stroke={PALETTE.grid} strokeDasharray="3 3" />
                    <XAxis
                      dataKey="slot"
                      stroke={PALETTE.muted}
                      tick={{ fill: PALETTE.text, fontSize: 12 }}
                    />
                    <YAxis
                      domain={[0, 100]}
                      ticks={[0, 50, 100]}
                      tickFormatter={(v) => `${v}%`}
                      width={44}
                      stroke={PALETTE.muted}
                      tick={{ fill: PALETTE.text, fontSize: 12 }}
                    />
                    <Tooltip
                      contentStyle={TOOLTIP_STYLE}
                      labelFormatter={(_label, payload) => {
                        const first = payload?.[0]?.payload as
                          (typeof chronological)[number] | undefined;
                        return first ? `${first.slot} · ${first.title} (${first.when})` : '';
                      }}
                      formatter={(value) => [`${value}%`]}
                    />
                    <Line
                      type="monotone"
                      dataKey="resolvedRate"
                      name="Resolved %"
                      stroke={PALETTE.supported}
                      strokeWidth={2.5}
                      dot={{ r: 4, fill: PALETTE.supported }}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="independentRate"
                      name="Independent first-try %"
                      stroke={PALETTE.independent}
                      strokeWidth={2.5}
                      dot={{ r: 4, fill: PALETTE.independent }}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
                <figcaption className="report-chart-legend">
                  <div className="report-legend-item">
                    <span
                      className="report-legend-swatch"
                      style={{ backgroundColor: PALETTE.independent }}
                      aria-hidden="true"
                    />
                    <span>Independent first-try %</span>
                  </div>
                  <div className="report-legend-item">
                    <span
                      className="report-legend-swatch"
                      style={{ backgroundColor: PALETTE.supported }}
                      aria-hidden="true"
                    />
                    <span>Resolved %</span>
                  </div>
                </figcaption>
              </figure>

              <figure
                className="report-chart-figure"
                aria-label={`Per-activity mastery comparison across ${perActivity.length} activities.`}
              >
                <h3 className="report-subchart-title">Per-activity breakdown</h3>
                <ResponsiveContainer
                  width="100%"
                  height={220}
                  initialDimension={{ width: 460, height: 220 }}
                >
                  <BarChart data={perActivity} margin={{ top: 12, right: 16, bottom: 8, left: 0 }}>
                    <CartesianGrid stroke={PALETTE.grid} strokeDasharray="3 3" />
                    <XAxis
                      dataKey="shortTitle"
                      stroke={PALETTE.muted}
                      tick={{ fill: PALETTE.text, fontSize: 12 }}
                    />
                    <YAxis
                      domain={[0, 100]}
                      ticks={[0, 50, 100]}
                      tickFormatter={(v) => `${v}%`}
                      width={44}
                      stroke={PALETTE.muted}
                      tick={{ fill: PALETTE.text, fontSize: 12 }}
                    />
                    <Tooltip
                      contentStyle={TOOLTIP_STYLE}
                      labelFormatter={(_label, payload) => {
                        const first = payload?.[0]?.payload as
                          (typeof perActivity)[number] | undefined;
                        return first
                          ? `${first.title} (${first.practices} ${first.practices === 1 ? 'practice' : 'practices'})`
                          : '';
                      }}
                      formatter={(value) => [`${value}%`]}
                    />
                    <Bar
                      dataKey="independentRate"
                      name="Independent first-try %"
                      fill={PALETTE.independent}
                      radius={[6, 6, 0, 0]}
                      maxBarSize={28}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="resolvedRate"
                      name="Resolved %"
                      fill={PALETTE.supported}
                      radius={[6, 6, 0, 0]}
                      maxBarSize={28}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
                <figcaption className="report-chart-legend">
                  {perActivity.map((act) => (
                    <span className="report-activity-pill" key={act.activityId}>
                      {act.title}: {act.independent}/{act.planned} first-try ({act.practices}{' '}
                      {act.practices === 1 ? 'run' : 'runs'})
                    </span>
                  ))}
                </figcaption>
              </figure>
            </div>
          )}
        </article>
      </div>
    </section>
  );
}

export default ReportCharts;
