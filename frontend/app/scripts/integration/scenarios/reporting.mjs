import fs from 'node:fs';
import path from 'node:path';
import { appRoot, hash } from '../live-harness.mjs';
import { signOut } from './teacher.mjs';
import { Problem as isProblem } from '../../../src/api/validators.generated.js';

function learningFixture(h) {
  const root = fs.realpathSync(path.join(appRoot, '../verification/live'));
  const pointer = JSON.parse(fs.readFileSync(path.join(root, 'current-learning.json'), 'utf8'));
  const file = fs.realpathSync(pointer.path);
  if (!file.startsWith(root + path.sep)) throw new Error('The input must be a scoped live proof.');
  const bytes = fs.readFileSync(file);
  if (hash(bytes) !== pointer.sha256 || pointer.providerJarSha256 !== h.result.providerJarSha256)
    throw new Error('The reporting fixture belongs to another or changed provider run.');
  const input = JSON.parse(bytes);
  if (input.status !== 'passed' || input.business.attempts.total !== 3)
    throw new Error('Run the actual learning scenario first.');
  h.result.fixtureReference = { path: file, sha256: pointer.sha256, runTag: input.runTag };
  h.result.synthetic = input.synthetic;
  return input;
}

function summaryResponse(h, predicate = () => true, timeout = 15000) {
  const route = '/api/v1/students/' + h.result.synthetic.studentId + '/summary';
  return h.page.waitForResponse(
    (response) => new URL(response.url()).pathname === route && predicate(response),
    { timeout },
  );
}

async function customDay(h, day, probeInvalid = false) {
  const { page, expect } = h;
  h.step('explicit_custom_dates_and_UTC8_half_open_interval');
  let reportRequests = 0;
  const count = (request) => {
    if (/\/(summary|attempts)$/.test(new URL(request.url()).pathname)) reportRequests++;
  };
  page.on('request', count);
  try {
    await page.getByLabel('Reporting period', { exact: true }).selectOption('custom');
    await page.getByLabel('Start date', { exact: true }).fill(day);
    await page.getByLabel('End date', { exact: true }).fill(day);
    if (probeInvalid) {
      const tomorrow = new Date(Date.parse(day + 'T00:00:00Z') + 86400000)
        .toISOString()
        .slice(0, 10);
      await page.getByLabel('Start date', { exact: true }).fill(tomorrow);
      await page.getByRole('button', { name: 'Apply', exact: true }).click();
      await expect(page.getByLabel('Start date', { exact: true })).toHaveAttribute(
        'aria-invalid',
        'true',
      );
      await expect(page.getByLabel('Start date', { exact: true })).toHaveValue(tomorrow);
      h.check('Invalid date candidate stays local and retained', reportRequests === 0);
      await page.getByLabel('Start date', { exact: true }).fill(day);
    }
    h.check('Valid filter draft does not request before explicit Apply', reportRequests === 0);
    const from = Date.parse(day + 'T00:00:00+08:00');
    const response = summaryResponse(h, (reply) => {
      const query = new URL(reply.url()).searchParams;
      return (
        Date.parse(query.get('from')) === from && Date.parse(query.get('to')) === from + 86400000
      );
    });
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    const actual = await (await response).json();
    h.check(
      'Real summary echoes inclusive UTC+8 day as half-open UTC interval',
      Date.parse(actual.from) === from && Date.parse(actual.to) === from + 86400000,
    );
    return actual;
  } finally {
    page.off('request', count);
  }
}

async function filterDayAndActivity(h, input) {
  const { page, expect } = h;
  const day = new Date(Date.parse(input.business.details[0].occurredAt) + 8 * 3600000)
    .toISOString()
    .slice(0, 10);
  const sameDay = await customDay(h, day, true);
  h.check(
    'Custom day retains the actual three executions',
    sameDay.completedCount === 1 &&
      sameDay.finishedWithSkipsCount === 1 &&
      sameDay.endedEarlyCount === 1,
  );
  const filteredResponse = summaryResponse(
    h,
    (response) => new URL(response.url()).searchParams.get('activityId') === 'daily-sequences',
  );
  await page.getByLabel('Reporting activity', { exact: true }).selectOption('daily-sequences');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  const filtered = await (await filteredResponse).json();
  h.check(
    'Real activity filter keeps its integer denominator and null-free ratio',
    filtered.completedCount === 0 &&
      filtered.finishedWithSkipsCount === 1 &&
      filtered.endedEarlyCount === 0 &&
      filtered.rewardCount === 0 &&
      filtered.counts.plannedItems === 3,
  );
  await expect(page.getByRole('button', { name: /^Quick view\b/ })).toHaveCount(1);
  return { day, filteredCounts: filtered.counts };
}

async function distantPage(h) {
  const { page, expect } = h;
  await page
    .locator('#confirmed-practices')
    .getByRole('combobox', { name: 'Rows per page', exact: true })
    .selectOption('50');
  const distant = new URL(page.url());
  distant.searchParams.set('page', '9');
  const farResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname.endsWith('/attempts') &&
      url.searchParams.get('page') === '9' &&
      url.searchParams.get('pageSize') === '50'
    );
  });
  await page.goto(distant.href);
  const far = await (await farResponse).json();
  h.check(
    'Actual distant page preserves total and explicit page size',
    far.page === 9 && far.pageSize === 50 && far.total === 1 && far.items.length === 0,
  );
  await expect(page.getByText('No records on this page', { exact: true })).toBeVisible();
  await expect(page.getByText('Requested page 10 · 1 record', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Back to first page', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Quick view\b/ })).toHaveCount(1);
}

async function emptyFutureDay(h, day) {
  await h.page.getByLabel('Reporting activity', { exact: true }).selectOption('');
  const future = new Date(Date.parse(day + 'T00:00:00Z') + 7 * 86400000).toISOString().slice(0, 10);
  const empty = await customDay(h, future);
  await h.expect(h.page.getByText('No records match these filters', { exact: true })).toBeVisible();
  h.check(
    'Real empty summary has null ratios and explicit unknowns',
    empty.latestReceivedAt === null &&
      empty.completionRate === null &&
      empty.firstCorrectRate === null &&
      empty.responseCoverage === null &&
      empty.resolutionRate === null &&
      empty.adultAssistance === 'UNKNOWN' &&
      empty.otherDeviceSyncState === 'UNKNOWN',
  );
  return [
    empty.completionRate,
    empty.firstCorrectRate,
    empty.responseCoverage,
    empty.resolutionRate,
  ];
}

async function restoreAllDates(h) {
  const allResponse = summaryResponse(h, (response) => {
    const query = new URL(response.url()).searchParams;
    return !query.has('from') && !query.has('to') && !query.has('activityId');
  });
  await h.page.getByLabel('Reporting period', { exact: true }).selectOption('all');
  await h.page.getByRole('button', { name: 'Apply', exact: true }).click();
  const all = await (await allResponse).json();
  h.check(
    'Clearing filters restores confirmed data without rewriting history',
    all.completedCount === 1 &&
      all.finishedWithSkipsCount === 1 &&
      all.endedEarlyCount === 1 &&
      all.rewardCount === 1 &&
      all.from === null &&
      all.to === null,
  );
  await h.expect(h.page.getByRole('button', { name: /^Quick view\b/ })).toHaveCount(3);
  return all;
}

async function filterAndPage(h, input) {
  const applied = await filterDayAndActivity(h, input);
  await distantPage(h);
  const emptyRatios = await emptyFutureDay(h, applied.day);
  const restoredSummary = await restoreAllDates(h);
  h.result.reporting = {
    appliedDay: applied.day,
    filteredCounts: applied.filteredCounts,
    emptyRatios,
    restoredSummary,
  };
}

async function controlledOutage(h, controlFolder) {
  // Only the external owner controls Docker; this observing test never changes services.
  const folder = fs.realpathSync(controlFolder);
  const verification = fs.realpathSync(path.join(appRoot, '../verification'));
  if (!folder.startsWith(verification + path.sep))
    throw new Error('Use an owned verification control folder.');
  const marker = (name) => path.join(folder, name + '.json');
  fs.writeFileSync(
    marker('ready'),
    JSON.stringify({
      runnerPid: process.pid,
      studentId: h.result.synthetic.studentId,
      stage: 'report_ready_before_owner_database_outage',
    }),
    { flag: 'wx' },
  );
  await h.expect.poll(() => fs.existsSync(marker('stopped')), { timeout: 60000 }).toBe(true);
  h.step('actual_provider_503_during_owner_controlled_database_outage');
  const unavailable = summaryResponse(h, (response) => response.status() === 503, 60000);
  await h.page.getByRole('button', { name: 'Refresh', exact: true }).click();
  const rejection = await unavailable;
  const problem = await rejection.json();
  await h
    .expect(h.page.getByText('Summary unavailable', { exact: true }))
    .toBeVisible({ timeout: 60000 });
  await h
    .expect(h.page.getByText('Attempt list unavailable', { exact: true }))
    .toBeVisible({ timeout: 60000 });
  h.result.actualUnavailable = {
    status: rejection.status(),
    code: problem.code,
    source: 'Actual owned database stopped by external owner; no browser response fulfillment.',
  };
  h.check(
    'Actual provider unavailable response matches the adopted Problem and retryable error',
    isProblem(problem) && problem.status === 503 && problem.code === 'RETRYABLE_FAILURE',
  );
  fs.writeFileSync(marker('observed'), JSON.stringify(h.result.actualUnavailable), { flag: 'wx' });
  await h.expect.poll(() => fs.existsSync(marker('restored')), { timeout: 60000 }).toBe(true);
  h.step('real_database_restored_explicit_report_refresh');
  const recovered = summaryResponse(h, (response) => response.status() === 200);
  await h.page.getByRole('button', { name: 'Refresh', exact: true }).click();
  const body = await (await recovered).json();
  await h.expect(h.page.getByRole('button', { name: /^Quick view\b/ })).toHaveCount(3);
  h.check(
    'Real recovery restores original persisted counts and reward',
    body.completedCount === 1 &&
      body.finishedWithSkipsCount === 1 &&
      body.endedEarlyCount === 1 &&
      body.rewardCount === 1,
  );
}

export async function run(h) {
  const input = learningFixture(h);
  await h.login();
  await h.page.goto(h.options.browserOrigin + '/teacher/students/' + input.synthetic.studentId);
  await h.page
    .getByRole('navigation', { name: 'Student workspace' })
    .getByRole('link', { name: 'Progress', exact: true })
    .click();
  await h.expect(h.page.getByRole('button', { name: /^Quick view\b/ })).toHaveCount(3);
  await filterAndPage(h, input);
  if (process.env.PPDK_T09_REPORT_OUTAGE_CONTROL)
    await controlledOutage(h, process.env.PPDK_T09_REPORT_OUTAGE_CONTROL);
  await signOut(h);
}
