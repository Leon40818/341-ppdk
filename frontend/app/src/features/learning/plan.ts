import type { Bundle } from '../../api/types';
import type { Draft } from './draft';

/** A terminal attempt consumes its frozen slot, regardless of its result. */
export function orderedPlan(bundle: Bundle, drafts: Draft[]) {
  const matching = drafts.filter((draft) => draft.envelope.contextId === bundle.contextId);
  const active = matching.find((draft) => !draft.terminal);
  const consumed = new Set(
    matching.filter((draft) => draft.terminal).map((draft) => draft.envelope.activityId),
  );
  const next = bundle.activities.find((activity) => !consumed.has(activity.id));
  return { active, consumed, next };
}

/** Returns the terminal STOPPED draft for this context when the learner ended the entire session early. */
export function findStoppedSessionDraft(
  contextId: string,
  drafts: readonly Draft[],
): Draft | undefined {
  return drafts.find(
    (draft) =>
      draft.terminal &&
      draft.envelope.contextId === contextId &&
      draft.envelope.endReason === 'STOPPED',
  );
}
