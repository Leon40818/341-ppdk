import type { Bundle, DeviceLiveState } from '../../api/types';
import type { Draft } from './draft';
import { orderedPlan } from './plan';

export type PlanActivityStateValue = NonNullable<DeviceLiveState['planActivityStates']>[string];

export type PlanActivityStatesMap = Record<string, PlanActivityStateValue>;

export type PlanProgressSummary = {
  total: number;
  finished: number;
  stopped: number;
  inProgress: number;
  remaining: number;
};

/**
 * Pure mapper producing complete `planActivityStates` for every Kiosk screen
 * (`LearnerPlan`, `LearningAttempt`, `LearningResult`) without schema changes.
 */
export function buildPlanActivityStates(
  bundle: Pick<Bundle, 'contextId' | 'activities'>,
  drafts: Draft[],
): PlanActivityStatesMap {
  const plan = orderedPlan(bundle as Bundle, drafts);
  const matching = drafts.filter((draft) => draft.envelope.contextId === bundle.contextId);
  const states: PlanActivityStatesMap = {};
  for (const activity of bundle.activities) {
    const terminalDraft = matching.find(
      (draft) => draft.terminal && draft.envelope.activityId === activity.id,
    );
    let status: PlanActivityStateValue = 'LATER';
    if (plan.next?.id === activity.id) status = 'UP_NEXT';
    if (plan.active?.envelope.activityId === activity.id) status = 'IN_PROGRESS';
    if (terminalDraft) {
      status = terminalDraft.envelope.endReason === 'STOPPED' ? 'ENDED_EARLY' : 'FINISHED';
    }
    states[activity.id] = status;
  }
  return states;
}

export function summarizePlanStates(
  states: PlanActivityStatesMap | null | undefined,
  fallbackTotal = 0,
): PlanProgressSummary {
  if (!states) {
    return {
      total: fallbackTotal,
      finished: 0,
      stopped: 0,
      inProgress: 0,
      remaining: fallbackTotal,
    };
  }
  const values = Object.values(states);
  const total = values.length > 0 ? values.length : fallbackTotal;
  let finished = 0;
  let stopped = 0;
  let inProgress = 0;
  for (const value of values) {
    if (value === 'FINISHED') finished += 1;
    else if (value === 'ENDED_EARLY') stopped += 1;
    else if (value === 'IN_PROGRESS') inProgress += 1;
  }
  const remaining = Math.max(0, total - finished - stopped);
  return { total, finished, stopped, inProgress, remaining };
}
