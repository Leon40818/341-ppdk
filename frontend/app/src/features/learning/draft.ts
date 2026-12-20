import type { Activity, Bundle, DTO, Envelope, Settings } from '../../api/types';
import { isTerminal, replayAttempt, replayItem } from './evidence';

export type Draft = {
  envelope: Envelope;
  ownerTeacherId: string;
  index: number;
  order: string[];
  selected?: string;
  helpStep?: 0 | 1 | 2;
  paused: boolean;
  terminal: boolean;
};
export type EventInput =
  Omit<DTO['SupportEvent'], 'seq'> | { kind: 'ANSWER'; answer: DTO['Answer'] };
export const MAX_ACTIVE_MS = 86400000;
const MAX_EVENTS = 2000;
const MAX_BODY_BYTES = 1048576;
export class LearningBudgetReached extends Error {
  constructor() {
    super('This practice needs an adult to help finish safely.');
  }
}
function bodyBytes(draft: Draft) {
  return new TextEncoder().encode(JSON.stringify(draft.envelope)).byteLength;
}
export function learningBudgetReached(draft: Draft) {
  return (
    draft.envelope.activeMs >= MAX_ACTIVE_MS ||
    draft.envelope.items.some((item) => item.events.length >= MAX_EVENTS) ||
    bodyBytes(draft) >= MAX_BODY_BYTES - 1
  );
}
function assertWithinBudget(draft: Draft) {
  if (
    draft.envelope.activeMs > MAX_ACTIVE_MS ||
    draft.envelope.items.some((item) => item.events.length > MAX_EVENTS) ||
    bodyBytes(draft) > MAX_BODY_BYTES
  )
    throw new LearningBudgetReached();
}
export function createDraft(bundle: Bundle, activity: Activity, deviceId: string): Draft {
  const now = new Date().toISOString();
  return {
    ownerTeacherId: bundle.student.ownerTeacherId,
    index: 0,
    order: [],
    helpStep: 0,
    paused: false,
    terminal: false,
    envelope: {
      attemptId: crypto.randomUUID(),
      contextId: bundle.contextId,
      activityId: activity.id,
      activityVersion: activity.version,
      payloadVersion: 1,
      deviceId,
      startedAt: now,
      endedAt: now,
      activeMs: 0,
      endReason: 'STOPPED',
      items: activity.items.map((item, index) => ({
        itemId: item.id,
        visited: index === 0,
        activeMs: 0,
        events: [],
      })),
    },
  };
}
export function appendEvent(
  draft: Draft,
  activity: Activity,
  input: EventInput,
  elapsed: number,
  optionCount: Settings['optionCount'] = 3,
): Draft {
  if (draft.terminal) throw new Error('This practice is already saved.');
  const next = structuredClone(draft);
  const evidence = next.envelope.items[next.index];
  const item = activity.items[next.index];
  if (isTerminal(replayItem(item, evidence, optionCount).outcome))
    throw new Error('This item has ended.');
  if (learningBudgetReached(draft)) throw new LearningBudgetReached();
  evidence.events.push({ ...input, seq: evidence.events.length + 1 } as DTO['EvidenceEvent']);
  evidence.activeMs += Math.max(0, Math.round(elapsed));
  next.envelope.activeMs = next.envelope.items.reduce((total, row) => total + row.activeMs, 0);
  assertWithinBudget(next);
  replayItem(item, evidence, optionCount);
  if (input.kind === 'ANSWER' && input.answer.type === 'SELECT_ONE')
    next.selected = input.answer.selectedChoiceId;
  return next;
}
export function advanceDraft(
  draft: Draft,
  activity: Activity,
  optionCount: Settings['optionCount'] = 3,
): Draft {
  if (
    !isTerminal(
      replayItem(activity.items[draft.index], draft.envelope.items[draft.index], optionCount)
        .outcome,
    )
  )
    throw new Error('Finish this item first.');
  if (draft.index + 1 >= activity.items.length) throw new Error('This is the last item.');
  const next = structuredClone(draft);
  next.index++;
  next.order = [];
  next.helpStep = 0;
  delete next.selected;
  next.envelope.items[next.index].visited = true;
  return next;
}
/** Skip is an advance command: its evidence and destination must share one save. */
export function skipDraft(draft: Draft, activity: Activity, settings: Settings, elapsed: number) {
  const skipped = appendEvent(draft, activity, { kind: 'SKIP' }, elapsed, settings.optionCount);
  return skipped.index === activity.items.length - 1
    ? freezeDraft(skipped, activity, settings, 'FINISHED')
    : advanceDraft(skipped, activity, settings.optionCount);
}
export function freezeDraft(
  draft: Draft,
  activity: Activity,
  settings: Settings,
  reason: Envelope['endReason'],
) {
  const next = structuredClone(draft);
  next.envelope.endReason = reason;
  next.envelope.endedAt = new Date().toISOString();
  const derived = replayAttempt(activity, next.envelope, settings);
  assertWithinBudget(next);
  next.terminal = true;
  next.paused = true;
  return { ...next, derived };
}
