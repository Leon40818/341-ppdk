import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../../api/client';
import type { Bundle, ClassroomDevice, DeviceLiveState, DTO, HelpRequest } from '../../api/types';
import { Artwork } from '../../components/Artwork';
import { Button } from '../../components/Button';
import { ErrorDetails } from '../../components/ErrorDetails';
import { Avatar, Icon, Notice } from '../../components/ui';
import { registerContentResources } from '../../media/content-cache';
import { navigate } from '../../routes/navigation';
import { LearningStage } from '../learning/LearningStage';
import { learnerCopy, resolveBundleLocale } from '../learning/learner-copy';
import { localeBadge } from '../shared/ActivityPresentation';
import {
  computeDeviceIdleStatus,
  shouldSurfaceForceRelease,
  useClassroomEvents,
} from './ClassroomEventContext';

const noop = () => undefined;

function mapFeedbackText(
  kind: DTO['LiveStageMirror']['feedbackKind'],
  copy: ReturnType<typeof learnerCopy>,
): string {
  switch (kind) {
    case 'TRY_AGAIN':
      return copy.attempt.tryAgain;
    case 'CORRECT':
      return copy.stage.correct;
    case 'DEMO_COMPLETED':
      return copy.attempt.helpShowedOrder;
    default:
      return '';
  }
}

export function ObserverView({ classroomDeviceId }: { classroomDeviceId: string }) {
  const {
    devices,
    error: streamError,
    lastEvent,
    idleThresholdSec,
    serverTimeOffsetMs,
    acknowledgeHelp,
    resolveHelp,
    upsertDeviceLocally,
    reloadDevices,
  } = useClassroomEvents();

  const [snapshot, setSnapshot] = useState<DTO['DeviceObservationSnapshot']>();
  const [unpaired, setUnpaired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error>();
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadSnapshot = useCallback(async () => {
    setError(undefined);
    try {
      const data = await api.deviceSnapshot(classroomDeviceId);
      if (data.bundle) {
        for (const act of data.bundle.activities) {
          registerContentResources(act.resources);
        }
      }
      setUnpaired(false);
      setSnapshot(data);
      upsertDeviceLocally(data.device);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        setUnpaired(true);
        setSnapshot(undefined);
      } else {
        setError(e instanceof Error ? e : new Error('Observation snapshot could not be loaded.'));
      }
    } finally {
      setLoading(false);
    }
  }, [classroomDeviceId, upsertDeviceLocally]);

  useEffect(() => {
    setLoading(true);
    setUnpaired(false);
    void loadSnapshot();
  }, [loadSnapshot]);

  // Clear stale snapshot immediately when this tablet is unpaired from another tab or Kiosk unpair-self
  useEffect(() => {
    if (
      lastEvent?.eventType === 'device_unpaired' &&
      lastEvent.classroomDeviceId === classroomDeviceId
    ) {
      setUnpaired(true);
      setSnapshot(undefined);
    }
  }, [classroomDeviceId, lastEvent]);

  // 1-second clock for accurate Idle / Stuck & 8-second Force Release escalation display
  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  const streamDevice: ClassroomDevice | undefined = devices.find(
    (d) => d.classroomDeviceId === classroomDeviceId,
  );
  const device = unpaired ? undefined : (streamDevice ?? snapshot?.device);
  const liveState: DeviceLiveState | null =
    (streamDevice ? streamDevice.liveState : undefined) ?? snapshot?.liveState ?? null;
  const openHelp: HelpRequest | null =
    (streamDevice ? streamDevice.openHelpRequest : undefined) ?? snapshot?.openHelpRequest ?? null;

  // Reload full bundle snapshot whenever contextId rotates to a different assignment
  const snapshotContextId = snapshot?.bundle?.contextId ?? null;
  const activeContextId = device?.currentContext?.contextId ?? null;
  useEffect(() => {
    if (!loading && activeContextId && activeContextId !== snapshotContextId) {
      void loadSnapshot();
    }
  }, [activeContextId, loadSnapshot, loading, snapshotContextId]);

  if (loading && !device) {
    return <p role="status">Opening live read-only observation…</p>;
  }

  if (error && !device) {
    return (
      <Notice
        title="Tablet observation unavailable"
        tone="danger"
        action={<Button onClick={() => void loadSnapshot()}>Retry</Button>}
      >
        <ErrorDetails error={error} />
      </Notice>
    );
  }

  if (!device) {
    return (
      <Notice
        title="Tablet is no longer paired"
        tone="info"
        action={
          <Button variant="secondary" onClick={() => navigate('/teacher/classroom')}>
            Back to Classroom
          </Button>
        }
      >
        This tablet was unpaired from your classroom.
      </Notice>
    );
  }

  const bundle: Bundle | null =
    activeContextId && snapshot?.bundle?.contextId === activeContextId ? snapshot.bundle : null;
  const nowServerMs = nowMs + serverTimeOffsetMs;
  const { isIdle, idleSeconds } = computeDeviceIdleStatus(device, idleThresholdSec, nowServerMs);
  const canForceRelease = shouldSurfaceForceRelease(
    device.releaseRequestedAt,
    device.online,
    nowServerMs,
  );
  const lastSeenSeconds = Math.max(
    0,
    Math.floor((nowServerMs - Date.parse(device.lastSeenAt)) / 1000),
  );

  async function handleRelease(force: boolean) {
    if (actionBusy || !device) return;
    setActionBusy(true);
    setActionError('');
    try {
      const updated =
        device.currentContext?.status === 'PREPARED' && !force
          ? await api.cancelDeviceAssignment(device.classroomDeviceId)
          : await api.releaseClassroomDevice(device.classroomDeviceId, { force });
      upsertDeviceLocally(updated);
      await loadSnapshot();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        await reloadDevices();
        await loadSnapshot();
      } else {
        setActionError(e instanceof Error ? e.message : 'Could not release tablet.');
      }
    } finally {
      setActionBusy(false);
    }
  }

  async function handleHelpAction(kind: 'ack' | 'resolve') {
    if (actionBusy || !openHelp) return;
    setActionBusy(true);
    setActionError('');
    try {
      if (kind === 'ack') await acknowledgeHelp(openHelp.helpRequestId);
      else await resolveHelp(openHelp.helpRequestId);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Help alert could not be updated.');
    } finally {
      setActionBusy(false);
    }
  }

  return (
    <section className="observer-shell" aria-label={`Live observation of ${device.label}`}>
      <div className="observer-toolbar panel">
        <div className="observer-toolbar-left">
          <Button variant="secondary" onClick={() => navigate('/teacher/classroom')}>
            Back to Classroom
          </Button>
          <div className="observer-identity">
            {device.currentStudent && <Avatar avatarKey={device.currentStudent.avatarKey} />}
            <div>
              <div className="activity-row-heading">
                <h1>
                  {device.label}
                  {device.currentStudent ? ` · ${device.currentStudent.alias}` : ''}
                </h1>
                {device.currentStudent && (
                  <span className="badge locale-badge">
                    {localeBadge(device.currentStudent.language)}
                  </span>
                )}
                <span className="badge classroom-pill--readonly">Read-only · Silent</span>
              </div>
              <p className="muted">
                {device.online
                  ? `Connected · Last interaction ${idleSeconds}s ago`
                  : `Connection paused · Last seen ${lastSeenSeconds}s ago`}
              </p>
            </div>
          </div>
        </div>

        <div className="observer-toolbar-right">
          {isIdle && (
            <span className="badge classroom-pill--idle" data-testid="observer-idle-pill">
              Idle {idleSeconds}s
            </span>
          )}
          {openHelp && openHelp.status === 'OPEN' && (
            <Button pending={actionBusy} onClick={() => void handleHelpAction('ack')}>
              Acknowledge help
            </Button>
          )}
          {openHelp && openHelp.status === 'ACKNOWLEDGED' && (
            <Button
              variant="secondary"
              pending={actionBusy}
              onClick={() => void handleHelpAction('resolve')}
            >
              Mark help resolved
            </Button>
          )}
          {device.currentContext?.status === 'PREPARED' && (
            <Button
              variant="secondary"
              pending={actionBusy}
              onClick={() => void handleRelease(false)}
            >
              Cancel dispatch
            </Button>
          )}
          {device.currentContext?.status === 'ACTIVE' && !device.releaseRequestedAt && (
            <Button
              variant="secondary"
              pending={actionBusy}
              onClick={() => void handleRelease(false)}
            >
              End &amp; release
            </Button>
          )}
          {device.currentContext?.status === 'ACTIVE' &&
            device.releaseRequestedAt &&
            !canForceRelease && <span className="badge">Ending session…</span>}
          {device.currentContext?.status === 'ACTIVE' &&
            device.releaseRequestedAt &&
            canForceRelease && (
              <Button
                variant="danger"
                pending={actionBusy}
                onClick={() => void handleRelease(true)}
              >
                Force release now
              </Button>
            )}
        </div>
      </div>

      {streamError && (
        <Notice
          title="Live observation paused"
          tone="danger"
          action={<Button onClick={() => void reloadDevices()}>Retry</Button>}
        >
          <ErrorDetails error={streamError} />
        </Notice>
      )}

      {actionError && (
        <Notice title="Action not confirmed" tone="warning" live="alert">
          {actionError}
        </Notice>
      )}

      {!device.online && (
        <Notice title={`Connection paused · Last seen ${lastSeenSeconds}s ago`} tone="warning">
          Showing the latest screen reported before Wi-Fi paused. The learner can continue
          completing saved activities locally.
        </Notice>
      )}

      {openHelp && (
        <Notice
          title={
            openHelp.status === 'ACKNOWLEDGED'
              ? `${device.currentStudent?.alias ?? device.label} sees "Your teacher is on the way"`
              : `${device.currentStudent?.alias ?? device.label} tapped Ask teacher`
          }
          tone={openHelp.status === 'ACKNOWLEDGED' ? 'info' : 'warning'}
        >
          Reason: {openHelp.reason.replace(/_/g, ' ')}. Walk over to assist directly on the student
          tablet and tap <strong>Continue learning</strong> there when ready.
        </Notice>
      )}

      <div className="observer-viewport panel" data-testid="observer-mirror-surface">
        <ObserverMirrorBody device={device} liveState={liveState} bundle={bundle} />
      </div>
    </section>
  );
}

function ObserverMirrorBody({
  device,
  liveState,
  bundle,
}: {
  device: ClassroomDevice;
  liveState: DeviceLiveState | null;
  bundle: Bundle | null;
}) {
  if (!device.currentContext || liveState?.screen === 'STANDBY') {
    return (
      <div className="centered-task">
        <Icon name="sunrise" size={72} />
        <h2>{device.label} is on Kiosk Standby</h2>
        <p className="muted">Ready for your next student assignment.</p>
      </div>
    );
  }

  if (device.currentContext.status === 'PREPARED' || liveState?.screen === 'PREPARING') {
    return (
      <div className="centered-task">
        <Icon name="sync" size={72} />
        <h2>Preparing activities on {device.label}…</h2>
        <p className="muted">
          The tablet is downloading and verifying frozen images and audio before opening the
          student’s plan.
        </p>
      </div>
    );
  }

  const locale = resolveBundleLocale(bundle ?? undefined, device.currentStudent?.language);
  const copy = learnerCopy(locale);
  const matchedActivity =
    bundle?.activities.find(
      (act) =>
        act.id === liveState?.activityId &&
        (liveState?.activityVersion === null ||
          liveState?.activityVersion === undefined ||
          act.version === liveState.activityVersion),
    ) ?? bundle?.activities[0];

  const matchedItem =
    matchedActivity &&
    liveState?.itemIndex !== null &&
    liveState?.itemIndex !== undefined &&
    matchedActivity.items[liveState.itemIndex]
      ? matchedActivity.items[liveState.itemIndex]
      : undefined;

  // Render live LearningStage mirror when on ATTEMPT (or when ASKING_TEACHER was triggered mid-question!)
  if (
    (liveState?.screen === 'ATTEMPT' ||
      (liveState?.screen === 'ASKING_TEACHER' && liveState.stage)) &&
    bundle &&
    matchedActivity &&
    matchedItem &&
    liveState.stage
  ) {
    const stage = liveState.stage;
    const itemIndex = liveState.itemIndex ?? 0;
    const feedback = mapFeedbackText(stage.feedbackKind, copy);

    return (
      <div className="observer-stage-frame" lang={copy.lang}>
        {stage.blockReason === 'BUDGET' && (
          <Notice
            title="Learner screen paused: practice event limit reached (BUDGET)"
            tone="warning"
          >
            The learner reached the maximum single-attempt interaction budget and needs teacher
            assistance on the tablet.
          </Notice>
        )}
        {stage.blockReason === 'RESOURCE' && (
          <Notice
            title="Learner screen paused: media picture verification failed (RESOURCE)"
            tone="warning"
          >
            A required picture could not be read from local cache on the tablet. Tap Check pictures
            again on the student tablet.
          </Notice>
        )}
        <div className="learner-top">
          <div>
            <p className="learner-activity-title">{matchedActivity.title}</p>
            <p className="muted">
              {copy.attempt.questionProgress(itemIndex + 1, matchedActivity.itemCount)} · Sound{' '}
              {stage.soundEnabled ? 'On' : 'Muted'}
            </p>
          </div>
          <span className="badge">
            {(() => {
              if (stage.terminal) return 'Item resolved';
              return stage.helpStep > 0 ? `Help step ${stage.helpStep}` : 'Working';
            })()}
          </span>
        </div>
        <LearningStage
          observerMode
          item={matchedItem}
          itemIndex={itemIndex}
          displaySeed={liveState.displaySeed ?? `${bundle.contextId}:${matchedActivity.id}`}
          optionCount={bundle.settings.optionCount}
          selected={stage.selectedChoiceId ?? undefined}
          order={stage.orderedChoiceIds}
          hinted={stage.hinted}
          demonstrated={stage.demonstrated}
          helpStep={(stage.helpStep as 0 | 1 | 2) ?? 0}
          terminal={stage.terminal}
          locked
          feedback={feedback}
          copy={copy.stage}
          sound={false}
          onChoose={noop}
          onUndo={noop}
          onCheck={noop}
          onExampleDone={noop}
        />
      </div>
    );
  }

  if (liveState?.screen === 'BREAK') {
    return (
      <div className="centered-task">
        <Icon name="pause" size={72} />
        <h2>{device.currentStudent?.alias ?? 'Learner'} is taking a break</h2>
        <p className="muted">
          {matchedActivity
            ? `Paused during ${matchedActivity.title}${
                liveState.itemIndex !== null && liveState.itemIndex !== undefined
                  ? ` (Question ${liveState.itemIndex + 1} of ${matchedActivity.itemCount})`
                  : ''
              }. Voluntary breaks do not trigger Idle alerts.`
            : 'Voluntary break screen is open on the tablet.'}
        </p>
      </div>
    );
  }

  if (liveState?.screen === 'ASKING_TEACHER') {
    return (
      <div className="centered-task">
        <Icon name="teacher" size={72} />
        <h2>{device.currentStudent?.alias ?? 'Learner'} is waiting for teacher help</h2>
        <p className="muted">
          The calm bilingual waiting card is displayed on {device.label} with a Continue learning
          button.
        </p>
      </div>
    );
  }

  if (liveState?.screen === 'RESULT' && liveState.resultSummary) {
    const summary = liveState.resultSummary;
    let heading = copy.result.stopped;
    if (summary.state === 'completed') heading = copy.result.completed;
    else if (summary.state === 'finished_with_skips') heading = copy.result.finishedWithSkips;

    return (
      <div className="centered-task" lang={copy.lang}>
        <h2>{heading}</h2>
        {matchedActivity && (
          <p className="muted">
            <strong>{matchedActivity.title}</strong>
            {summary.skippedItems > 0 ? ` · ${summary.skippedItems} skipped` : ''}
          </p>
        )}
        {summary.rewardKind && (
          <div className="result-artwork">
            <Artwork
              assetId={summary.rewardKind === 'STAR' ? 'reward-star' : 'reward-leaf'}
              size={96}
            />
            <p>{copy.result.rewardText(summary.rewardKind, true)}</p>
          </div>
        )}
      </div>
    );
  }

  // PLAN mirror (or active context before first telemetry frame arrives)
  if (bundle) {
    const states = liveState?.planActivityStates ?? {};
    const statusLabels: Record<string, string> = {
      UP_NEXT: 'Up next',
      IN_PROGRESS: 'In progress',
      FINISHED: 'Finished',
      ENDED_EARLY: 'Ended early',
      LATER: 'Later',
    };
    return (
      <div className="observer-plan-mirror">
        <h2>{device.currentStudent?.alias ?? bundle.student.alias}’s activity plan</h2>
        <p className="muted">Viewing the Your activities screen on {device.label}.</p>
        <ol className="learning-plan-list">
          {bundle.activities.map((activity, index) => {
            const rawStatus = states[activity.id] ?? (index === 0 ? 'UP_NEXT' : 'LATER');
            return (
              <li key={activity.id}>
                <span>{activity.title}</span>
                <strong>{statusLabels[rawStatus] ?? rawStatus}</strong>
              </li>
            );
          })}
        </ol>
      </div>
    );
  }

  return (
    <div className="centered-task">
      <p role="status">Waiting for live tablet screen snapshot…</p>
    </div>
  );
}
