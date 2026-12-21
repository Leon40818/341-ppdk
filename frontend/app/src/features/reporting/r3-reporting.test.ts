import { expect, test } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Counts, DTO } from '../../api/types';
import type { QueueEntry } from '../../storage/database';
import { ReportMetrics } from '../../components/ReportMetrics';
import { DeviceSyncStatus } from '../../components/DeviceSyncStatus';
import { progressReturnTarget } from './AttemptDetail';
import { filterSyncRows, isSent, needsAttention, syncCounts } from './sync-view';

const counts: Counts = {
  plannedItems: 0,
  resolvedItems: 0,
  skippedItems: 0,
  unfinishedItems: 0,
  unattemptedItems: 0,
  firstSubmitted: 0,
  firstCorrectUnassisted: 0,
  hintedItems: 0,
  demonstratedItems: 0,
  replayCount: 0,
};
function record(state: QueueEntry['state'], error?: string): QueueEntry {
  const envelope: DTO['AttemptEnvelope'] = {
    attemptId: state,
    contextId: 'context',
    activityId: 'activity',
    activityVersion: 1,
    payloadVersion: 1,
    deviceId: 'device',
    startedAt: '2026-11-12T00:00:00Z',
    endedAt: '2026-11-12T00:00:01Z',
    activeMs: 1000,
    endReason: 'FINISHED',
    items: [],
  };
  return {
    state,
    error,
    ownerTeacherId: 'teacher',
    studentId: 'student',
    alias: 'Learner',
    title: 'Activity',
    envelope,
    retries: 0,
    retryAt: 0,
  };
}
function receipt(row: QueueEntry): DTO['AttemptReceipt'] {
  return {
    attemptId: row.envelope.attemptId,
    contextId: row.envelope.contextId,
    studentId: row.studentId,
    state: 'completed',
    receivedAt: '2026-11-12T00:00:02Z',
    counts,
    rewardKind: null,
    replayed: false,
  };
}

test('attention is the exact subset; pending network failures remain unconfirmed and sent needs matching saved receipt', () => {
  const sent = record('synced');
  sent.receipt = receipt(sent);
  const unverified = record('synced');
  unverified.receipt = { ...receipt(unverified), contextId: 'other' };
  const pending = record('pending', 'Network unavailable');
  const rows = [
    pending,
    record('sending'),
    record('needs_auth'),
    record('conflict'),
    record('invalid'),
    sent,
    unverified,
  ];
  expect(needsAttention(pending)).toBe(false);
  expect(filterSyncRows(rows, 'attention').map((row) => row.state)).toEqual([
    'needs_auth',
    'conflict',
    'invalid',
  ]);
  expect(filterSyncRows(rows, 'unconfirmed')).toHaveLength(6);
  expect(filterSyncRows(rows, 'sent')).toEqual([sent]);
  expect(isSent(unverified)).toBe(false);
  expect(syncCounts(rows)).toEqual({
    pending: 2,
    sending: 1,
    synced: 1,
    needs_auth: 1,
    conflict: 1,
    invalid: 1,
  });
  const summary = renderToStaticMarkup(
    createElement(DeviceSyncStatus, { counts: syncCounts(rows) }),
  );
  expect(summary).toContain('Unconfirmed: 6 · Needs attention: 3');
});

test('detail return preserves filters and pagination while rejecting invalid or cross-student destinations', () => {
  const source =
    '/teacher/students/student/progress?range=custom&start=2026-11-10&end=2026-11-12&activityId=lesson&page=2&pageSize=50';
  expect(progressReturnTarget(source, 'student')).toBe(source);
  for (const unsafe of [
    'https://outside.invalid',
    '//outside.invalid',
    '/teacher/students/student/progress?range=bad',
    '/teacher/students/student/progress?page=-1',
    '/teacher/students/other/progress',
  ])
    expect(progressReturnTarget(unsafe, 'student')).toBe('/teacher/students/student/progress');
  expect(progressReturnTarget(undefined, 'student')).toBe('/teacher/students/student/progress');
});

test('empty confirmed denominators retain null and all ten counts are grouped as 5/2/3 with units', () => {
  const summary: DTO['Summary'] = {
    studentId: 'student',
    generatedAt: '2026-11-12T00:00:00Z',
    latestReceivedAt: null,
    from: null,
    to: null,
    counts,
    completedCount: 0,
    finishedWithSkipsCount: 0,
    endedEarlyCount: 0,
    rewardCount: 0,
    completionRate: null,
    firstCorrectRate: null,
    responseCoverage: null,
    resolutionRate: null,
    adultAssistance: 'UNKNOWN',
    otherDeviceSyncState: 'UNKNOWN',
    plannedActivityCount: 0,
    completedActivityCount: 0,
    unstartedActivityCount: 0,
    sessionCompletionRate: null,
  };
  const html = renderToStaticMarkup(createElement(ReportMetrics, { summary }));
  expect(html.match(/Not enough data/g)).toHaveLength(4);
  expect(html).not.toContain('0%');
  const groups = html.match(/<dl class="count-group-values">.*?<\/dl>/g) ?? [];
  expect(groups.map((group) => (group.match(/<dt>/g) ?? []).length)).toEqual([5, 2, 3]);
  expect(html).toContain('Replays (times)');
  expect(html).toContain('may overlap');
});

test('closed-session planned activity metrics display partial session progress (1 of 3 -> 33.3%)', () => {
  const partialSummary: DTO['Summary'] = {
    studentId: 'student',
    generatedAt: '2026-12-06T00:00:00Z',
    latestReceivedAt: '2026-12-06T00:00:00Z',
    from: null,
    to: null,
    counts: {
      ...counts,
      plannedItems: 5,
      firstSubmitted: 5,
      firstCorrectUnassisted: 5,
      resolvedItems: 5,
    },
    completedCount: 1,
    finishedWithSkipsCount: 0,
    endedEarlyCount: 0,
    rewardCount: 1,
    completionRate: 0.333333,
    firstCorrectRate: 1,
    responseCoverage: 1,
    resolutionRate: 1,
    adultAssistance: 'UNKNOWN',
    otherDeviceSyncState: 'UNKNOWN',
    plannedActivityCount: 3,
    completedActivityCount: 1,
    unstartedActivityCount: 2,
    sessionCompletionRate: 0.333333,
  };
  const html = renderToStaticMarkup(createElement(ReportMetrics, { summary: partialSummary }));
  expect(html).toContain('Planned session completion');
  expect(html).toContain('33.3%');
  expect(html).toContain('1 / 3 planned activities');
  expect(html).toContain('<dt>Unstarted planned activities</dt><dd>2</dd>');
});
