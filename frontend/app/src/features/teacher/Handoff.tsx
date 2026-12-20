import type { SessionSink } from '../../api/types';
import { Button } from '../../components/Button';
import { Dialog, Identity, Notice } from '../../components/ui';
import { PreparedHandoffStatus } from './PreparedHandoffStatus';
import { HandoffActions } from './HandoffActions';
import { HandoffNotices } from './HandoffNotices';
import { InitialHandoff } from './InitialHandoff';
import { SoundCheckDialog } from './SoundCheckDialog';
import { useHandoffController } from './useHandoffController';

export function Handoff({ studentId, onSession }: { studentId: string; onSession: SessionSink }) {
  const {
    result,
    local,
    checks,
    busy,
    phase,
    error,
    unknown,
    reviewRequired,
    problem,
    conflictPanel,
    setConflictPanel,
    reviewInput,
    sound,
    student,
    ready,
    errorTitle,
    displayError,
    checkFailure,
    prepare,
    activate,
    cancel,
    confirmCancel,
    cancelConfirm,
    setCancelConfirm,
    checkClosure,
    reviewPreparation,
    checkStatus,
    reauthenticate,
    waiting,
  } = useHandoffController(studentId, onSession);
  return (
    <>
      <Identity
        title="Prepare learning"
        alias={student?.alias}
        avatarKey={student?.avatarKey}
        subtitle={student ? `For ${student.alias} on this device` : 'Preparing on this device'}
        loading={result.loading && !student}
      />
      <HandoffNotices
        result={result}
        displayError={displayError}
        checkFailure={checkFailure}
        errorTitle={errorTitle}
        problem={problem}
        reauthenticate={reauthenticate}
        reviewRequired={reviewRequired}
        error={error}
      >
        {!local && <InitialHandoff data={result.data} loading={result.loading} waiting={waiting} />}
      </HandoffNotices>
      <PreparedHandoffStatus
        local={local}
        busy={busy}
        unknown={unknown}
        checks={checks}
        checkFailure={checkFailure}
        sound={sound}
        studentId={studentId}
      />
      {busy && phase === 'activate' && (
        <div className="section-gap" role="status">
          <Notice title="Starting learning" tone="info">
            Please wait while this session is confirmed.
          </Notice>
        </div>
      )}
      <HandoffActions
        busy={busy}
        unknown={unknown}
        checkStatus={checkStatus}
        checkClosure={checkClosure}
        checks={checks}
        sound={sound}
        problem={problem}
        reviewRequired={reviewRequired}
        phase={phase}
        ready={ready}
        activate={activate}
        local={local}
        result={result}
        prepare={prepare}
        cancel={cancel}
        error={error}
        reviewInput={reviewInput}
        reviewPreparation={reviewPreparation}
        studentId={studentId}
      />
      {cancelConfirm && (
        <Dialog
          title="Cancel this preparation?"
          surfaceId="S-21"
          onClose={() => setCancelConfirm(false)}
          busy={busy}
        >
          <p>
            Checks must run again before starting. The current frozen preparation will be closed
            before you leave or edit.
          </p>
          <div className="actions">
            <Button
              data-safe
              variant="secondary"
              disabled={busy}
              onClick={() => setCancelConfirm(false)}
            >
              Keep preparation
            </Button>
            <Button pending={busy} onClick={() => void confirmCancel()}>
              Cancel preparation
            </Button>
          </div>
        </Dialog>
      )}
      {conflictPanel && (
        <Dialog
          title="Another session needs attention"
          surfaceId="S-19"
          onClose={() => setConflictPanel(false)}
        >
          <p>
            A saved arrangement may already be active. Use the original device or review open
            sessions on this device.
          </p>
          <div className="actions">
            <Button variant="secondary" data-safe onClick={() => setConflictPanel(false)}>
              Keep this preparation
            </Button>
            <a className="button secondary" href="/teacher/sync">
              Review known sessions
            </a>
          </div>
        </Dialog>
      )}
      <SoundCheckDialog sound={sound} />
    </>
  );
}
