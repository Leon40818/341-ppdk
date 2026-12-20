import type { Bundle, DTO } from '../api/types';
import { emptyCounts } from '../features/learning/evidence';
import { reject } from './repository';

export type ReportableContext = {
  info: DTO['ContextInfo'];
  bundle: Bundle;
};

export function parseReportWindow(url: URL) {
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const fromMs = from ? Date.parse(from) : null;
  const toMs = to ? Date.parse(to) : null;
  if (
    (from !== null && !Number.isFinite(fromMs)) ||
    (to !== null && !Number.isFinite(toMs)) ||
    (fromMs !== null && toMs !== null && fromMs >= toMs)
  )
    reject(422, 'VALIDATION_FAILED', 'Use a valid date range.');
  const activityId = url.searchParams.get('activityId');
  if (activityId !== null && activityId !== '' && !/^[a-z][a-z0-9-]{0,63}$/.test(activityId))
    reject(422, 'VALIDATION_FAILED', 'Use a valid activity filter.');
  return { from, to, fromMs, toMs, activityId: activityId || null };
}

export function confirmedSet(attempts: DTO['AttemptDetail'][], studentId: string, url: URL) {
  const { fromMs, toMs, activityId } = parseReportWindow(url);
  return attempts
    .filter(
      (a) =>
        a.receipt.studentId === studentId &&
        (!activityId || a.activityId === activityId) &&
        (fromMs === null || Date.parse(a.occurredAt) >= fromMs) &&
        (toMs === null || Date.parse(a.occurredAt) < toMs),
    )
    .sort(
      (a, b) =>
        b.occurredAt.localeCompare(a.occurredAt) ||
        b.receipt.attemptId.localeCompare(a.receipt.attemptId),
    );
}
const ratio = (n: number, d: number) => (d ? Math.round((n / d) * 1e6) / 1e6 : null);
const stateRank: Record<DTO['AttemptReceipt']['state'], number> = {
  completed: 3,
  finished_with_skips: 2,
  ended_early: 1,
};

function resolveContextLanguage(bundle: Bundle): 'en' | 'ms' {
  if (bundle.settings.language === 'ms') return 'ms';
  if (bundle.settings.language === 'en') return 'en';
  return bundle.activities.length > 0 && bundle.activities.every((a) => a.locale === 'ms')
    ? 'ms'
    : 'en';
}

export function summarize(
  attempts: DTO['AttemptDetail'][],
  studentId: string,
  url: URL,
  contexts: ReportableContext[] = [],
  allAttempts: DTO['AttemptDetail'][] = attempts,
): DTO['Summary'] {
  const { from, to, fromMs, toMs, activityId } = parseReportWindow(url);
  const counts = emptyCounts();
  for (const attempt of attempts)
    for (const key of Object.keys(counts) as (keyof typeof counts)[])
      counts[key] += attempt.receipt.counts[key];
  const completedCount = attempts.filter((a) => a.receipt.state === 'completed').length;
  const studentAttempts = allAttempts.filter((a) => a.receipt.studentId === studentId);
  let plannedActivityCount = 0;
  let completedActivityCount = 0;
  let unstartedActivityCount = 0;
  for (const context of contexts) {
    if (
      context.info.studentId !== studentId ||
      !context.info.activatedAt ||
      context.info.status !== 'CLOSED'
    )
      continue;
    const effectiveMs = Date.parse(context.info.closedAt ?? context.info.activatedAt);
    if (fromMs !== null && effectiveMs < fromMs) continue;
    if (toMs !== null && effectiveMs >= toMs) continue;
    for (const planned of context.bundle.activities) {
      if (activityId && planned.id !== activityId) continue;
      plannedActivityCount++;
      const slotAttempts = studentAttempts.filter(
        (a) =>
          a.receipt.contextId === context.info.contextId &&
          a.activityId === planned.id &&
          a.activityVersion === planned.version,
      );
      if (slotAttempts.length === 0) unstartedActivityCount++;
      else if (slotAttempts.some((a) => a.receipt.state === 'completed')) completedActivityCount++;
    }
  }
  const sessionCompletionRate =
    plannedActivityCount > 0 ? ratio(completedActivityCount, plannedActivityCount) : null;
  const completionRate =
    plannedActivityCount > 0 ? sessionCompletionRate : ratio(completedCount, attempts.length);
  return {
    studentId,
    generatedAt: new Date().toISOString(),
    latestReceivedAt: attempts.length
      ? attempts
          .map((a) => a.receipt.receivedAt)
          .sort()
          .at(-1)!
      : null,
    from,
    to,
    counts,
    completedCount,
    finishedWithSkipsCount: attempts.filter((a) => a.receipt.state === 'finished_with_skips')
      .length,
    endedEarlyCount: attempts.filter((a) => a.receipt.state === 'ended_early').length,
    rewardCount: attempts.filter((a) => a.receipt.rewardKind !== null).length,
    completionRate,
    firstCorrectRate: ratio(counts.firstCorrectUnassisted, counts.firstSubmitted),
    responseCoverage: ratio(counts.firstSubmitted, counts.plannedItems),
    resolutionRate: ratio(counts.resolvedItems, counts.plannedItems),
    adultAssistance: 'UNKNOWN',
    otherDeviceSyncState: 'UNKNOWN',
    plannedActivityCount,
    completedActivityCount,
    unstartedActivityCount,
    sessionCompletionRate,
  };
}

export function listStudentContexts(
  contexts: ReportableContext[],
  allAttempts: DTO['AttemptDetail'][],
  studentId: string,
  url: URL,
): DTO['StudentContextItem'][] {
  const { fromMs, toMs, activityId } = parseReportWindow(url);
  const studentAttempts = allAttempts.filter((a) => a.receipt.studentId === studentId);
  return contexts
    .filter((c) => {
      if (
        c.info.studentId !== studentId ||
        !c.info.activatedAt ||
        (c.info.status !== 'ACTIVE' && c.info.status !== 'CLOSED')
      )
        return false;
      const effectiveMs = Date.parse(c.info.closedAt ?? c.info.activatedAt);
      if (fromMs !== null && effectiveMs < fromMs) return false;
      if (toMs !== null && effectiveMs >= toMs) return false;
      if (activityId && !c.bundle.activities.some((a) => a.id === activityId)) return false;
      return true;
    })
    .sort((a, b) => {
      const aTs = a.info.closedAt ?? a.info.activatedAt!;
      const bTs = b.info.closedAt ?? b.info.activatedAt!;
      return Date.parse(bTs) - Date.parse(aTs) || b.info.contextId.localeCompare(a.info.contextId);
    })
    .map((c) => {
      const activities: DTO['ContextPlannedActivity'][] = c.bundle.activities.map(
        (planned, index) => {
          const matched = studentAttempts
            .filter(
              (a) =>
                a.receipt.contextId === c.info.contextId &&
                a.activityId === planned.id &&
                a.activityVersion === planned.version,
            )
            .sort(
              (a, b) =>
                stateRank[b.receipt.state] - stateRank[a.receipt.state] ||
                b.occurredAt.localeCompare(a.occurredAt) ||
                b.receipt.attemptId.localeCompare(a.receipt.attemptId),
            )[0];
          return {
            position: index + 1,
            activityId: planned.id,
            activityVersion: planned.version,
            title: planned.title,
            status: matched ? matched.receipt.state : 'unstarted',
            attemptId: matched ? matched.receipt.attemptId : null,
            occurredAt: matched ? matched.occurredAt : null,
          };
        },
      );
      return {
        contextId: c.info.contextId,
        status: c.info.status as 'ACTIVE' | 'CLOSED',
        planRevisionId: c.info.planRevisionId,
        language: resolveContextLanguage(c.bundle),
        activatedAt: c.info.activatedAt!,
        closedAt: c.info.closedAt,
        plannedActivityCount: activities.length,
        completedActivityCount: activities.filter((a) => a.status === 'completed').length,
        unstartedActivityCount: activities.filter((a) => a.status === 'unstarted').length,
        activities,
      };
    });
}

export function listItem(detail: DTO['AttemptDetail']): DTO['AttemptListItem'] {
  return {
    attemptId: detail.receipt.attemptId,
    contextId: detail.receipt.contextId,
    activityId: detail.activityId,
    activityVersion: detail.activityVersion,
    state: detail.receipt.state,
    occurredAt: detail.occurredAt,
    receivedAt: detail.receipt.receivedAt,
    activeMs: detail.activeMs,
    counts: detail.receipt.counts,
  };
}
