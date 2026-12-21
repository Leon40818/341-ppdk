import { api, ApiError } from '../../api/client';
import type { DTO, Student } from '../../api/types';
import {
  deviceId,
  probeStorage,
  readLocal,
  saveLocal,
  type LocalContext,
} from '../../storage/database';
import { acquireLearningLock, releaseLearningLock } from '../../storage/learning-lock';
import { prepareResources } from '../../storage/resources';
import { prepareAppShell } from '../../storage/app-shell';
import type { Check } from './HandoffPresentation';

type Mark = (index: number, state: Check['state'], detail?: string) => void;

/** Reuses the original input when present and persists a new ID before any prepare request. */
export async function preparationInput(
  studentId: string,
  student: Student,
  plan: DTO['Plan'],
  known?: LocalContext,
) {
  if (student.archived || !plan.revisionId || !plan.entries.length)
    throw new Error('Save an arrangement for an active student first.');
  const key = 'prepare:' + studentId;
  let input = await readLocal<DTO['PrepareContextRequest']>(key);
  if (known) input = known.input;
  if (!input) {
    input = {
      contextId: crypto.randomUUID(),
      studentId,
      planRevisionId: plan.revisionId,
      expectedProfileVersion: student.version,
      deviceId: await deviceId(),
    };
    await saveLocal(key, input);
  }
  return input;
}

/** Reads and persists the exact frozen bundle before local verification begins. */
export async function loadPreparedBundle(
  input: DTO['PrepareContextRequest'],
  known?: LocalContext,
) {
  if (known?.closeUnknown)
    throw new Error('Closure is unconfirmed. Review this known session in Sync before continuing.');
  const info = known ? await api.context(input.contextId) : await api.prepare(input);
  if (info.status === 'CLOSED')
    throw new Error('This known session is closed. Review the profile before preparing a new one.');
  const bundle = await api.bundle(info.contextId);
  const candidate: LocalContext = { info, bundle, input, ready: false };
  await saveLocal('context:' + info.contextId, candidate);
  return candidate;
}

/** Verifies resources, storage and lock in order; an abandoned lock is released. */
export async function verifyPreparedBundle(
  candidate: LocalContext,
  mark: Mark,
  alive: () => boolean,
  owner: symbol,
) {
  mark(0, 'checking', 'Verifying each resource');
  mark(3, 'checking', 'Checking required media');
  await prepareResources(candidate.bundle, (count, total) =>
    mark(0, 'checking', `${count} of ${total} verified`),
  );
  await Promise.all([
    import('../learning/LearnerArea'),
    import('../adult/AdultHelp'),
    import('../../api/parse'),
  ]);
  await prepareAppShell();
  mark(0, 'ready', 'Resources ready');
  mark(3, 'ready', 'Media ready');
  mark(1, 'checking');
  await probeStorage();
  mark(1, 'ready', 'Storage ready');
  if (!alive()) return;
  mark(2, 'checking');
  await acquireLearningLock(candidate.info.contextId, owner);
  if (!alive()) {
    releaseLearningLock(owner);
    return;
  }
  mark(2, 'ready', 'Learning lock ready');
  const info = await api.context(candidate.info.contextId);
  const ready = { ...candidate, info, ready: true };
  await saveLocal('context:' + info.contextId, ready);
  return ready;
}

/** Rechecks activation prerequisites in transaction order and reports the failing step. */
export async function recheckActivation(
  candidate: LocalContext,
  owner: symbol,
  mark: Mark,
  step: (index: number) => void,
) {
  step(1);
  mark(1, 'checking');
  await probeStorage();
  mark(1, 'ready', 'Storage ready');
  step(2);
  mark(2, 'checking');
  await acquireLearningLock(candidate.info.contextId, owner);
  mark(2, 'ready', 'Learning lock ready');
  step(0);
  mark(0, 'checking');
  await prepareResources(candidate.bundle, () => undefined);
  mark(0, 'ready', 'Resources ready');
}

/** Classifies server responses consistently for preparation and activation recovery. */
export function handoffProblem(error: unknown) {
  if (!(error instanceof ApiError)) return undefined;
  const code = error.problem.code;
  return {
    status: error.status,
    code,
    conflict: code === 'ACTIVE_CONTEXT_EXISTS',
    review: [
      'CONTEXT_STALE',
      'CONTEXT_CLOSED',
      'STUDENT_ARCHIVED',
      'CONTEXT_ID_CONFLICT',
      'CONTEXT_CONFLICT',
    ].includes(code),
  };
}

/** Resolves whether the original preparation may be discarded, without inventing a new ID. */
export async function inspectOriginalPreparation(input: DTO['PrepareContextRequest']) {
  let info: DTO['ContextInfo'] | undefined;
  try {
    info = await api.context(input.contextId);
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error;
  }
  if (info && info.status !== 'CLOSED') {
    throw new Error(
      'This preparation exists. Keep its record and check resources, or review known sessions in Sync.',
    );
  }
  return info;
}

/** Interprets an activation failure without assuming an unacknowledged write failed. */
export function activationFailure(error: unknown, sent: boolean, acknowledged: boolean) {
  const rejected = !acknowledged && error instanceof ApiError && error.status < 500;
  const problem = handoffProblem(error);
  return {
    unknown: sent && !rejected,
    failedCheck: !sent,
    checkMessage: error instanceof Error ? error.message : 'Check did not finish.',
    invalidateReadiness: !sent || rejected,
    problem,
    conflict: rejected && !!problem?.conflict,
    review: rejected && !!problem?.review,
    message: error instanceof Error ? error.message : 'Check the session before continuing.',
  };
}

/** A prepared snapshot cannot silently adopt newer profile or plan versions. */
export function isPreparedSnapshotOutdated(
  candidate: LocalContext,
  input: DTO['PrepareContextRequest'],
  student: Student,
  plan: DTO['Plan'],
) {
  return (
    candidate.info.status === 'PREPARED' &&
    (input.expectedProfileVersion !== student.version || input.planRevisionId !== plan.revisionId)
  );
}
