import type { Bundle, ClassroomDevice, DeviceLiveState, DTO } from '../../api/types';
import { Artwork } from '../../components/Artwork';
import { Icon, Notice } from '../../components/ui';
import { LearningStage } from '../learning/LearningStage';
import { learnerCopy, resolveBundleLocale } from '../learning/learner-copy';
import { ClassroomStatusIcon } from './ClassroomEventContext';
import { formatElapsedDuration, type DerivedClassroomDeviceState } from './device-state';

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

const PLAN_STATUS_LABELS: Record<string, { label: string; tone: string }> = {
  UP_NEXT: { label: 'Up next', tone: 'next' },
  IN_PROGRESS: { label: 'In progress', tone: 'active' },
  FINISHED: { label: 'Finished', tone: 'done' },
  ENDED_EARLY: { label: 'Stopped', tone: 'stop' },
  LATER: { label: 'Later', tone: 'later' },
};

/**
 * Shared read-only classroom screen mirror powering both `MiniLiveCanvas` (`UX2-06`)
 * and full-screen `ObserverView` (`UX2-07`). Strictly reuses SSE `liveState` + `bundleCache`.
 */
export function LiveScreenMirror({
  device,
  liveState,
  bundle,
  fsm,
  mini = false,
  lastSeenSeconds = 0,
}: {
  device: ClassroomDevice;
  liveState: DeviceLiveState | null;
  bundle: Bundle | null;
  fsm: DerivedClassroomDeviceState;
  mini?: boolean;
  lastSeenSeconds?: number;
}) {
  const baseScreen = renderBaseScreen({ device, liveState, bundle, fsm, mini });
  const isStoppedResultScreen =
    liveState?.screen === 'RESULT' && liveState.resultSummary?.state === 'ended_early';
  const showMiniHelpRibbon =
    mini &&
    device.online &&
    (fsm.id === 'HELP_WAITING' || fsm.id === 'HELP_ACK') &&
    !isStoppedResultScreen;

  return (
    <div
      className={[
        'live-mirror-root',
        mini ? 'live-mirror-root--mini' : 'live-mirror-root--full',
        !device.online && mini ? 'is-offline' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="live-mirror-content">{baseScreen}</div>

      {showMiniHelpRibbon && (
        <div className={`live-mirror-status-ribbon is-${fsm.channel}`} data-mirror-overlay={fsm.id}>
          {fsm.id === 'HELP_WAITING' && <span className="classroom-pulse-dot" />}
          <ClassroomStatusIcon kind={fsm.icon} size={18} />
          <span>{fsm.label}</span>
        </div>
      )}

      {!device.online && mini && (
        <div className="live-mirror-offline-veil" data-mirror-overlay="OFFLINE">
          <ClassroomStatusIcon kind="offline" size={28} />
          <strong>Offline</strong>
          <span>Last seen {formatElapsedDuration(lastSeenSeconds)} ago</span>
        </div>
      )}
    </div>
  );
}

function renderBaseScreen({
  device,
  liveState,
  bundle,
  fsm,
  mini,
}: {
  device: ClassroomDevice;
  liveState: DeviceLiveState | null;
  bundle: Bundle | null;
  fsm: DerivedClassroomDeviceState;
  mini: boolean;
}) {
  if (!device.currentContext || liveState?.screen === 'STANDBY') {
    return (
      <div className="centered-task live-mirror-standby">
        <Icon name="sunrise" size={mini ? 72 : 72} />
        <h2>{mini ? device.label : `${device.label} is on Kiosk Standby`}</h2>
        <p className="muted">
          {mini ? 'Ready for student assignment' : 'Ready for your next student assignment.'}
        </p>
      </div>
    );
  }

  if (device.currentContext.status === 'PREPARED' || liveState?.screen === 'PREPARING') {
    return (
      <div className="centered-task live-mirror-preparing">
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
  const matchedActivity = liveState?.activityId
    ? bundle?.activities.find(
        (act) =>
          act.id === liveState.activityId &&
          (liveState.activityVersion === null ||
            liveState.activityVersion === undefined ||
            act.version === liveState.activityVersion),
      )
    : undefined;

  const matchedItem =
    matchedActivity &&
    liveState?.itemIndex !== null &&
    liveState?.itemIndex !== undefined &&
    matchedActivity.items[liveState.itemIndex]
      ? matchedActivity.items[liveState.itemIndex]
      : undefined;

  const isStoppedResult =
    liveState?.screen === 'RESULT' && liveState.resultSummary?.state === 'ended_early';
  const isStoppedOverlay =
    isStoppedResult ||
    (fsm.id === 'SESSION_STOPPED' &&
      liveState?.screen !== 'ATTEMPT' &&
      liveState?.screen !== 'BREAK');

  if (isStoppedOverlay) {
    return (
      <div className="centered-task live-mirror-stopped" lang={copy.lang}>
        <span className="live-mirror-stopped-badge">
          <ClassroomStatusIcon kind="stop" size={20} />
          Session stopped
        </span>
        <Icon name="teacher" size={mini ? 64 : 76} />
        <h2>{copy.result.stoppedHeading}</h2>
        <p>{copy.result.stoppedNotifiedSubtitle}</p>
        <p className="muted">{copy.result.stoppedNotifiedBody}</p>
        {matchedActivity && (
          <p className="muted">
            <strong>{matchedActivity.title}</strong>
          </p>
        )}
      </div>
    );
  }

  if (liveState?.screen === 'RESULT' && liveState.resultSummary) {
    const summary = liveState.resultSummary;
    const isAllDone =
      fsm.progress.total > 0 &&
      fsm.progress.finished === fsm.progress.total &&
      fsm.progress.stopped === 0;
    const heading =
      summary.state === 'completed' ? copy.result.completed : copy.result.finishedWithSkips;

    return (
      <div
        className={`centered-task live-mirror-result${isAllDone ? ' is-all-done' : ''}`}
        lang={copy.lang}
      >
        {fsm.progress.total > 0 && (
          <span className={`badge classroom-pill classroom-pill--${isAllDone ? 'done' : 'active'}`}>
            <ClassroomStatusIcon kind={isAllDone ? 'done' : 'active'} size={14} />
            {isAllDone
              ? copy.result.allActivitiesDone(fsm.progress.total)
              : copy.result.sessionProgress(fsm.progress.finished, fsm.progress.total)}
          </span>
        )}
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
              size={mini ? 84 : 96}
            />
            <p>{copy.result.rewardText(summary.rewardKind, true)}</p>
          </div>
        )}
      </div>
    );
  }

  // Render live LearningStage mirror when on ATTEMPT, frosted BREAK over stage, or ASKING_TEACHER mid-question
  if (
    (liveState?.screen === 'ATTEMPT' ||
      liveState?.screen === 'BREAK' ||
      liveState?.screen === 'ASKING_TEACHER') &&
    bundle &&
    matchedActivity &&
    matchedItem &&
    liveState.stage
  ) {
    const stage = liveState.stage;
    const itemIndex = liveState.itemIndex ?? 0;
    const feedback = mapFeedbackText(stage.feedbackKind, copy);
    const isBreakOverlay = liveState.screen === 'BREAK' || stage.paused;

    return (
      <div
        className={`observer-stage-frame${matchedItem.type === 'ORDER_STEPS' ? ' ordering-attempt' : ''}`}
        lang={copy.lang}
      >
        {stage.blockReason === 'BUDGET' && (
          <Notice
            title="Learner screen paused: practice event limit reached (BUDGET)"
            tone="warning"
            live="none"
          >
            The learner reached the maximum single-attempt interaction budget and needs teacher
            assistance on the tablet.
          </Notice>
        )}
        {stage.blockReason === 'RESOURCE' && (
          <Notice
            title="Learner screen paused: media picture verification failed (RESOURCE)"
            tone="warning"
            live="none"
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

        {isBreakOverlay && (
          <div className="live-mirror-break-veil" data-mirror-overlay="ON_BREAK">
            <div className="live-mirror-break-card">
              <Icon name="pause" size={mini ? 48 : 60} />
              <h2>{device.currentStudent?.alias ?? 'Learner'} is taking a break</h2>
              <p className="muted">
                Paused during {matchedActivity.title} (Question {itemIndex + 1} of{' '}
                {matchedActivity.itemCount}). Voluntary breaks do not trigger Idle alerts.
              </p>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (liveState?.screen === 'BREAK') {
    return (
      <div className="centered-task live-mirror-break-standalone">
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
      <div className="centered-task live-mirror-help-waiting">
        <Icon name="teacher" size={72} />
        <h2>{device.currentStudent?.alias ?? 'Learner'} is waiting for teacher help</h2>
        <p className="muted">
          The calm bilingual waiting card is displayed on {device.label} with a Continue learning
          button.
        </p>
      </div>
    );
  }

  if (bundle) {
    const states = liveState?.planActivityStates ?? {};
    return (
      <div className="observer-plan-mirror">
        <h2>{device.currentStudent?.alias ?? bundle.student.alias}’s activity plan</h2>
        <p className="muted">Viewing the Your activities screen on {device.label}.</p>
        <ol className="learning-plan-list observer-plan-tiles">
          {bundle.activities.map((activity, index) => {
            const rawStatus = states[activity.id] ?? (index === 0 ? 'UP_NEXT' : 'LATER');
            const statusMeta = PLAN_STATUS_LABELS[rawStatus] ?? {
              label: rawStatus,
              tone: 'later',
            };
            return (
              <li key={activity.id} className={`observer-plan-tile is-${statusMeta.tone}`}>
                <span>{activity.title}</span>
                <strong className={`badge observer-plan-badge is-${statusMeta.tone}`}>
                  {statusMeta.label}
                </strong>
              </li>
            );
          })}
        </ol>
      </div>
    );
  }

  return (
    <div className="centered-task live-mirror-syncing">
      <h2>{fsm.label}</h2>
      <p className="muted" role={mini ? undefined : 'status'}>
        {fsm.subtitle ||
          (mini ? 'Syncing tablet preview…' : 'Waiting for live tablet screen snapshot…')}
      </p>
    </div>
  );
}
