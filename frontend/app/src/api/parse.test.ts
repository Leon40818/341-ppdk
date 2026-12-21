import { expect, test } from 'vitest';
import fixtures from '../mocks/fixtures.json';
import { ApiResponseError } from './errors';
import { parseDto } from './parse';

test('the adopted settings enums and additional-property boundary are enforced', () => {
  const settings = {
    optionCount: 2,
    soundEnabled: false,
    celebrationEnabled: false,
    rewardKind: 'LEAF',
  };
  expect(parseDto('SupportSettings', settings)).toBe(settings);
  expect(() => parseDto('SupportSettings', { ...settings, rewardKind: 'POINTS' })).toThrow(
    ApiResponseError,
  );
  expect(() => parseDto('SupportSettings', { ...settings, serverInvented: true })).toThrow(
    ApiResponseError,
  );
});

test('nullable report facts stay null while nonnullable receipts reject null', () => {
  const summary = {
    ...fixtures.readSummary,
    counts: Object.fromEntries(Object.keys(fixtures.readSummary.counts).map((name) => [name, 0])),
    completedCount: 0,
    finishedWithSkipsCount: 0,
    endedEarlyCount: 0,
    rewardCount: 0,
    latestReceivedAt: null,
    from: null,
    to: null,
    completionRate: null,
    firstCorrectRate: null,
    responseCoverage: null,
    resolutionRate: null,
    plannedActivityCount: 0,
    completedActivityCount: 0,
    unstartedActivityCount: 0,
    sessionCompletionRate: null,
  };
  expect(parseDto('Summary', summary)).toBe(summary);
  expect(() => parseDto('AttemptReceipt', { ...fixtures.putAttempt, replayed: null })).toThrow(
    ApiResponseError,
  );
});

test('validation errors expose neither invalid response values nor fabricated server details', () => {
  const body = { mode: 'TEACHER', teacherId: 'private-invalid-value' };
  try {
    parseDto('SessionView', body);
    throw new Error('Expected validation failure');
  } catch (error) {
    expect(error).toBeInstanceOf(ApiResponseError);
    expect((error as Error).message).not.toContain('private-invalid-value');
    expect(error).not.toHaveProperty('problem');
  }
});
