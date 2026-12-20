import { Button } from '../../components/Button';
import type { useHandoffController } from './useHandoffController';

type Props = Pick<
  ReturnType<typeof useHandoffController>,
  | 'busy'
  | 'unknown'
  | 'checkStatus'
  | 'checkClosure'
  | 'phase'
  | 'ready'
  | 'activate'
  | 'local'
  | 'result'
  | 'prepare'
  | 'cancel'
  | 'error'
  | 'reviewInput'
  | 'reviewPreparation'
  | 'problem'
  | 'reviewRequired'
  | 'checks'
  | 'sound'
> & { studentId: string };
/** Exactly one primary action describes the current stage; future actions stay hidden. */
export function HandoffActions(props: Props) {
  const {
    busy,
    unknown,
    checkStatus,
    checkClosure,
    phase,
    ready,
    activate,
    local,
    result,
    prepare,
    cancel,
    studentId,
    error,
    reviewInput,
    reviewPreparation,
    problem,
    reviewRequired,
    checks,
    sound,
  } = props;
  const closeUnknown = !!local?.closeUnknown;
  const remoteActiveConflict =
    problem?.code === 'ACTIVE_CONTEXT_EXISTS' && local?.info.status !== 'ACTIVE';
  const active = local?.info.status === 'ACTIVE';
  let label = 'Prepare learning';
  let action: () => void = () => void prepare();
  let disabled = !result.data || !!result.data.student.archived || !result.data.plan.entries.length;
  if (local || error) label = 'Retry checks';
  if (ready) {
    label = active ? 'Resume original learning' : 'Start learning';
    action = () => void activate();
    disabled = false;
  }
  if (
    local?.ready &&
    !ready &&
    !reviewRequired &&
    !error &&
    checks.every((check) => check.state === 'ready') &&
    local.bundle.settings.soundEnabled &&
    !sound.checked
  ) {
    label = 'Check sound';
    action = () => sound.setOpen(true);
    disabled = false;
  }
  if (unknown || closeUnknown) {
    label = 'Check session status';
    action = closeUnknown ? () => void checkClosure() : checkStatus;
    disabled = false;
  }
  if (busy) {
    label = { prepare: 'Preparing…', activate: 'Starting…', close: 'Checking session…' }[phase];
    disabled = true;
  }
  const blocked = busy || unknown || closeUnknown;
  return (
    <>
      <div className="actions between task-action-bar handoff-task-actions">
        <p className="handoff-ready-status" role="status">
          {ready
            ? `Ready for ${local?.bundle.student.alias} on this device.`
            : 'Complete the device checks before starting.'}
        </p>
        <div className="actions">
          {blocked ? (
            <Button variant="secondary" disabled>
              Stay on this page
            </Button>
          ) : (
            <>
              {local?.info.status === 'PREPARED' ? (
                <Button variant="quiet" onClick={cancel}>
                  Cancel preparation
                </Button>
              ) : (
                <a className="button secondary" href={`/teacher/students/${studentId}`}>
                  Back to student
                </a>
              )}
              {local?.info.status === 'PREPARED' && (
                <a className="button secondary" href={`/teacher/students/${studentId}`}>
                  Edit before starting
                </a>
              )}
            </>
          )}
        </div>
        {!remoteActiveConflict && (!reviewRequired || unknown || closeUnknown) && (
          <Button className="handoff-primary" disabled={disabled} pending={busy} onClick={action}>
            {label}
          </Button>
        )}
        {reviewRequired &&
          local?.info.status !== 'PREPARED' &&
          reviewInput &&
          !unknown &&
          !closeUnknown && (
            <Button disabled={busy} onClick={() => void reviewPreparation()}>
              Check original preparation
            </Button>
          )}
      </div>
      {local?.ready &&
        local.bundle.settings.soundEnabled &&
        checks.every((check) => check.state === 'ready') &&
        !ready &&
        !error &&
        !busy && (
          <p className="muted">
            Use Check sound before starting because the saved sound default is on.
          </p>
        )}
    </>
  );
}
