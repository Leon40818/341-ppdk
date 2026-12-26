import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PageFrame } from '../../components/PageFrame';
import { Button } from '../../components/Button';
import { Icon, Notice } from '../../components/ui';
import type { DTO, HelpRequest } from '../../api/types';
import {
  allLocal,
  deviceId,
  probeStorage,
  saveDraft,
  type LocalContext,
} from '../../storage/database';
import { useSavedResult } from './useSavedResult';
import { Artwork } from '../../components/Artwork';
import { navigate } from '../../routes/navigation';
import { useQuery } from '../../api/useQuery';
import { orderedPlan } from './plan';
import { buildPlanActivityStates, summarizePlanStates } from './plan-states';
import { createDraft, type Draft } from './draft';
import { markFreshAttempt } from './useLearning';
import { primeAudioGesture } from '../../media/audio';
import { learnerCopy, resolveBundleLocale } from './learner-copy';
import { useOnline } from '../../routes/useOnline';
import { useNavigationGuard } from '../../routes/useNavigationGuard';
import { SoundToggle, useSound } from './useSound';
import type { TelemetrySnapshotInput } from './useKioskTelemetry';

type SavedResultData = NonNullable<ReturnType<typeof useSavedResult>['data']>;

function playLearnerCelebrationChime(): void {
  if (typeof window === 'undefined') return;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return;
  try {
    const ctx = new Ctor();
    const notes: readonly [number, number, number][] = [
      [523.25, 0, 0.14],
      [659.25, 0.11, 0.16],
      [783.99, 0.22, 0.28],
    ];
    const play = () => {
      for (const [freq, offset, dur] of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const start = ctx.currentTime + offset;
        const end = start + dur;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(0.11, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, end);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(end + 0.02);
      }
      setTimeout(() => void ctx.close().catch(() => undefined), 900);
    };
    if (ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(() => {
          if (ctx.state === 'running') play();
          else void ctx.close().catch(() => undefined);
        })
        .catch(() => void ctx.close().catch(() => undefined));
    } else {
      play();
    }
  } catch {
    // Ignore hardware/autoplay restrictions on learner devices.
  }
}

function SubmissionStatusPill({
  confirmed,
  online,
  copy,
}: {
  confirmed: boolean;
  online: boolean;
  copy: ReturnType<typeof learnerCopy>;
}) {
  let state: 'submitted' | 'submitting' | 'offline' = 'offline';
  let label = copy.result.savedOfflinePill;
  if (confirmed) {
    state = 'submitted';
    label = copy.result.submittedToTeacher;
  } else if (online) {
    state = 'submitting';
    label = copy.result.submittingWork;
  }
  return (
    <p
      className={`result-submission-pill is-${state}`}
      data-testid="result-submission-status"
      data-submission-state={state}
    >
      {confirmed && (
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <path
            d="M4.5 10.5 8.2 14.2 15.5 6.5"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
      <span>{label}</span>
    </p>
  );
}

export function LearningResult({
  attemptId,
  local,
  topChrome,
  activeHelpRequest,
  releaseRequested = false,
  onAskTeacher,
  onNotifySessionStopped,
  onNotifySessionDone,
  onSyncNow,
  onTelemetry,
}: {
  attemptId: string;
  local: LocalContext;
  topChrome?: ReactNode;
  activeHelpRequest?: HelpRequest | null;
  releaseRequested?: boolean;
  onAskTeacher?: (reason: DTO['CreateHelpRequest']['reason']) => Promise<void>;
  onNotifySessionStopped?: () => Promise<HelpRequest | null>;
  onNotifySessionDone?: () => Promise<HelpRequest | null>;
  onSyncNow?: () => void;
  onTelemetry?: (snapshot: TelemetrySnapshotInput) => void;
}) {
  const result = useSavedResult(attemptId, local);
  const activity = result.data
    ? local.bundle.activities.find(
        (entry) =>
          entry.id === result.data!.queued.envelope.activityId &&
          entry.version === result.data!.queued.envelope.activityVersion,
      )
    : undefined;
  const copy = learnerCopy(resolveBundleLocale(local.bundle, activity?.locale));
  return (
    <PageFrame className="learner-main" lang={copy.lang}>
      {topChrome}
      <section className="centered-task learning-result">
        {result.loading && <p role="status">{copy.result.opening}</p>}
        {result.error && (
          <>
            <h1>{copy.result.askAdultHeading}</h1>
            <Notice title={copy.result.askAdultHeading} tone="warning" live="alert">
              {result.error.message}
            </Notice>
          </>
        )}
        {result.data &&
          (result.data.derived.state === 'ended_early' ? (
            <SessionStoppedView
              data={result.data}
              attemptId={attemptId}
              local={local}
              copy={copy}
              activeHelpRequest={activeHelpRequest}
              releaseRequested={releaseRequested}
              onNotifySessionStopped={onNotifySessionStopped}
              onSyncNow={onSyncNow}
              onTelemetry={onTelemetry}
            />
          ) : (
            <ActivityFinishedView
              data={result.data}
              attemptId={attemptId}
              local={local}
              copy={copy}
              activeHelpRequest={activeHelpRequest}
              releaseRequested={releaseRequested}
              onAskTeacher={onAskTeacher}
              onNotifySessionDone={onNotifySessionDone}
              onSyncNow={onSyncNow}
              onTelemetry={onTelemetry}
            />
          ))}
      </section>
    </PageFrame>
  );
}

function mergeResultDrafts(
  local: LocalContext,
  data: SavedResultData,
  storedDrafts: Draft[],
): Draft[] {
  const contextDrafts = storedDrafts.filter(
    (entry) => entry.envelope.contextId === local.info.contextId,
  );
  if (
    contextDrafts.some(
      (entry) => entry.terminal && entry.envelope.activityId === data.queued.envelope.activityId,
    )
  ) {
    return contextDrafts;
  }
  const syntheticTerminal: Draft = {
    envelope: data.queued.envelope,
    ownerTeacherId: local.info.ownerTeacherId,
    index: 0,
    order: [],
    helpStep: 0,
    paused: false,
    terminal: true,
  };
  return [
    ...contextDrafts.filter((entry) => entry.envelope.attemptId !== data.queued.envelope.attemptId),
    syntheticTerminal,
  ];
}

function useResultPlan(local: LocalContext, data: SavedResultData, attemptId: string) {
  const drafts = useQuery('result-plan:' + attemptId, () => allLocal<Draft>('draft:'));
  const mergedDrafts = useMemo(
    () => mergeResultDrafts(local, data, drafts.data ?? []),
    [data, drafts.data, local],
  );
  const planActivityStates = useMemo(
    () => buildPlanActivityStates(local.bundle, mergedDrafts),
    [local.bundle, mergedDrafts],
  );
  const receipt = data.queued.receipt;
  const confirmed =
    receipt?.attemptId === attemptId &&
    receipt.contextId === local.info.contextId &&
    receipt.studentId === local.info.studentId &&
    receipt.state === data.derived.state &&
    (data.derived.state === 'ended_early' || receipt.rewardKind === data.derived.rewardKind);
  return { drafts, mergedDrafts, planActivityStates, confirmed };
}

export function ActivityFinishedView({
  data,
  attemptId,
  local,
  copy,
  activeHelpRequest,
  releaseRequested = false,
  onAskTeacher,
  onNotifySessionDone,
  onSyncNow,
  onTelemetry,
}: {
  data: SavedResultData;
  attemptId: string;
  local: LocalContext;
  copy: ReturnType<typeof learnerCopy>;
  activeHelpRequest?: HelpRequest | null;
  releaseRequested?: boolean;
  onAskTeacher?: (reason: DTO['CreateHelpRequest']['reason']) => Promise<void>;
  onNotifySessionDone?: () => Promise<HelpRequest | null>;
  onSyncNow?: () => void;
  onTelemetry?: (snapshot: TelemetrySnapshotInput) => void;
}) {
  const { drafts, mergedDrafts, planActivityStates, confirmed } = useResultPlan(
    local,
    data,
    attemptId,
  );
  const plan = orderedPlan(local.bundle, mergedDrafts);
  const progress = useMemo(
    () => summarizePlanStates(planActivityStates, local.bundle.activities.length),
    [local.bundle.activities.length, planActivityStates],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resting, setResting] = useState(false);
  const [doneNotifyState, setDoneNotifyState] = useState<'idle' | 'notified'>(
    activeHelpRequest?.reason === 'all_ended' ? 'notified' : 'idle',
  );
  const writing = useRef(false);
  const candidate = useRef<Draft | undefined>(undefined);
  const sentDoneAttemptRef = useRef<string | undefined>(undefined);
  const celebratedAttemptRef = useRef<string | undefined>(undefined);
  const sound = useSound(local);
  const online = useOnline();
  const state = data.derived.state;
  const next = !plan.active ? plan.next : undefined;
  const hasRemaining = progress.remaining > 0 && Boolean(next);
  const title = state === 'completed' ? copy.result.completed : copy.result.finishedWithSkips;
  const otherCopy = learnerCopy(copy.lang === 'ms' ? 'en' : 'ms');
  const doneNotified = activeHelpRequest?.reason === 'all_ended' || doneNotifyState === 'notified';

  // Once all planned activities are finished, keep the learner calmly on this final result screen until teacher release
  useNavigationGuard(
    (intent) => {
      if (hasRemaining || drafts.loading || releaseRequested) return false;
      if (intent?.replace && !intent.resume) return false;
      const nextPath = intent?.path?.split('?')[0] ?? '';
      if (nextPath === '/pair' || nextPath === '/login') return false;
      return nextPath !== '/learn/result/' + attemptId;
    },
    () => {
      document.querySelector<HTMLElement>('.learning-result h1')?.focus();
    },
  );

  useEffect(() => {
    document.querySelector<HTMLElement>('.learning-result h1')?.focus();
  }, [attemptId, resting]);

  // Immediately trigger attempt upload when entering the result screen online
  useEffect(() => {
    if (online && !confirmed && onSyncNow) {
      onSyncNow();
    }
  }, [attemptId, confirmed, onSyncNow, online]);

  // Gentle sensory-friendly celebration chime once per earned reward when sound & celebration are enabled
  useEffect(() => {
    if (
      !data.derived.rewardKind ||
      !local.bundle.settings.celebrationEnabled ||
      !sound.enabled ||
      resting ||
      celebratedAttemptRef.current === attemptId
    )
      return;
    celebratedAttemptRef.current = attemptId;
    playLearnerCelebrationChime();
  }, [
    attemptId,
    data.derived.rewardKind,
    local.bundle.settings.celebrationEnabled,
    resting,
    sound.enabled,
  ]);

  // Automatically notify teacher with distinct `all_ended` completion notice when all planned activities are finished
  useEffect(() => {
    if (hasRemaining || !onNotifySessionDone || drafts.loading) return;
    if (activeHelpRequest?.reason === 'all_ended') {
      sentDoneAttemptRef.current = attemptId;
      setDoneNotifyState('notified');
      return;
    }
    if (!online || sentDoneAttemptRef.current === attemptId) return;
    sentDoneAttemptRef.current = attemptId;
    let active = true;
    void onNotifySessionDone()
      .then(() => {
        if (active) setDoneNotifyState('notified');
      })
      .catch(() => {
        if (active) sentDoneAttemptRef.current = undefined;
      });
    return () => {
      active = false;
    };
  }, [
    activeHelpRequest?.reason,
    attemptId,
    drafts.loading,
    hasRemaining,
    onNotifySessionDone,
    online,
  ]);

  useEffect(() => {
    if (!onTelemetry) return;
    onTelemetry({
      screen: resting && hasRemaining ? 'BREAK' : 'RESULT',
      contextId: local.info.contextId,
      activityId: data.queued.envelope.activityId,
      activityVersion: data.queued.envelope.activityVersion,
      attemptId,
      itemIndex: null,
      itemCount: data.derived.counts.plannedItems,
      displaySeed: null,
      stage: null,
      planActivityStates,
      resultSummary: {
        state,
        rewardKind: data.derived.rewardKind ?? null,
        skippedItems: data.derived.counts.skippedItems,
        resting: resting && hasRemaining,
      },
    });
  }, [
    attemptId,
    data.derived.counts.plannedItems,
    data.derived.counts.skippedItems,
    data.derived.rewardKind,
    data.queued.envelope.activityId,
    data.queued.envelope.activityVersion,
    hasRemaining,
    local.info.contextId,
    onTelemetry,
    planActivityStates,
    resting,
    state,
  ]);

  async function teacher() {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setError('');
    try {
      if (onAskTeacher) {
        await onAskTeacher(hasRemaining || plan.active ? 'result' : 'all_ended');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ask teacher could not send. Try again.');
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function startNext() {
    if (!next || writing.current || drafts.loading || drafts.error) return;
    if (sound.enabled) primeAudioGesture();
    writing.current = true;
    setBusy(true);
    setError('');
    try {
      await probeStorage();
      const resolvedDeviceId = local.deviceId ?? (await deviceId());
      candidate.current ??= createDraft(local.bundle, next, resolvedDeviceId);
      await saveDraft(candidate.current, local);
      markFreshAttempt(candidate.current.envelope.attemptId);
      navigate('/learn/attempt/' + candidate.current.envelope.attemptId);
    } catch {
      setError("The next activity couldn't be saved. Stay here and try Next activity again.");
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <h1 tabIndex={-1}>{resting && hasRemaining ? copy.result.takeBreak : title}</h1>
      {error && (
        <Notice title={copy.result.pleaseTryAgain} tone="warning" live="alert">
          {error}
        </Notice>
      )}
      {drafts.error && (
        <Notice
          title={copy.result.nextUnavailable}
          tone="warning"
          live="alert"
          action={
            <Button learner onClick={drafts.reload}>
              {copy.result.tryAgain}
            </Button>
          }
        >
          {copy.result.nextUnavailableBody}
        </Notice>
      )}
      {resting && hasRemaining ? (
        <>
          <p>{copy.result.takeBreakBody}</p>
          <Button learner disabled={busy} onClick={() => setResting(false)}>
            {copy.result.continueLabel}
          </Button>
          <Button
            learner
            variant="secondary"
            disabled={busy || !online}
            onClick={() => void teacher()}
          >
            {copy.result.askTeacher}
          </Button>
        </>
      ) : (
        <>
          {progress.total > 0 && (
            <p className="result-progress-badge" data-testid="result-session-progress">
              {progress.remaining === 0 && progress.stopped === 0
                ? copy.result.allActivitiesDone(progress.total)
                : copy.result.sessionProgress(progress.finished, progress.total)}
            </p>
          )}
          <p className="result-subtitle">
            <strong>{data.queued.title}</strong> ·{' '}
            {copy.result.questionCount(data.derived.counts.plannedItems)}
            {data.derived.counts.skippedItems
              ? ` · ${copy.result.skippedCount(data.derived.counts.skippedItems)}`
              : ''}
          </p>
          <SubmissionStatusPill confirmed={confirmed} online={online} copy={copy} />
          {data.derived.rewardKind ? (
            <div
              key={attemptId}
              className="panel result-artwork result-reward-card is-earned"
              data-testid="result-reward-card"
              data-celebration={local.bundle.settings.celebrationEnabled ? 'on' : 'off'}
            >
              <Artwork
                assetId={data.derived.rewardKind === 'STAR' ? 'reward-star' : 'reward-leaf'}
                size={116}
              />
              <h2>{copy.result.rewardHeadline(data.derived.rewardKind)}</h2>
              <p className="muted">{copy.result.rewardText(data.derived.rewardKind, confirmed)}</p>
            </div>
          ) : (
            <div
              key={attemptId}
              className="panel result-reward-card is-effort"
              data-testid="result-effort-card"
            >
              <svg width="48" height="48" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="m12 3.2 2.5 5.2 5.7.8-4.1 4 1 5.7L12 16.2l-5.1 2.7 1-5.7-4.1-4 5.7-.8L12 3.2Z"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <h2>{copy.result.effortHeadline}</h2>
              <p>
                {copy.result.effortBody(
                  local.bundle.settings.rewardKind,
                  data.derived.counts.resolvedItems,
                  data.derived.counts.plannedItems,
                  data.derived.counts.skippedItems,
                )}
              </p>
            </div>
          )}
          {hasRemaining && next ? (
            <>
              <p className="result-next-label">{copy.result.nextLabel(next.title)}</p>
              <Button
                learner
                pending={busy}
                disabled={drafts.loading || !!drafts.error}
                onClick={() => void startNext()}
              >
                {copy.result.nextActivity}
              </Button>
              <div className="result-secondary-actions">
                <Button learner variant="quiet" disabled={busy} onClick={() => navigate('/learn')}>
                  {copy.result.backToActivities}
                </Button>
                <Button
                  learner
                  variant="secondary"
                  disabled={busy || !online}
                  onClick={() => void teacher()}
                >
                  {copy.result.askTeacher}
                </Button>
                <Button
                  className="result-rest"
                  learner
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setResting(true)}
                >
                  <Icon name="pause" /> {copy.result.breakLabel}
                </Button>
              </div>
            </>
          ) : (
            <div
              className="panel session-all-done-card"
              data-testid="session-all-done-notice"
              data-done-status={online || doneNotified ? 'notified' : 'offline'}
            >
              <h2>
                {online || doneNotified
                  ? copy.result.allDoneNotifiedTitle
                  : copy.result.allDoneOfflineTitle}
              </h2>
              <p>
                {online || doneNotified
                  ? copy.result.allDoneNotifiedBody
                  : copy.result.allDoneOfflineBody}
              </p>
              <p className="kiosk-help-bilingual" lang={copy.lang === 'ms' ? 'en' : 'ms'}>
                {online || doneNotified
                  ? otherCopy.result.allDoneNotifiedTitle
                  : otherCopy.result.allDoneOfflineTitle}
              </p>
            </div>
          )}
        </>
      )}
      <div className="learner-bottom-sound">
        <SoundToggle
          sound={sound}
          disabled={busy}
          label={copy.sound.label}
          onLabel={copy.sound.on}
          offLabel={copy.sound.off}
        />
      </div>
      <p className="learning-save-status" role="status">
        {confirmed ? copy.result.confirmedWithService : copy.result.savedOnDevice}
      </p>
      {!online && <p className="muted">{copy.result.askTeacherOnlineNote}</p>}
    </>
  );
}

/**
 * Dedicated calm reassurance surface when the learner confirms `Stop practice`.
 * Automatically sends `reason: 'session_stopped'` to the backend, immediately triggers attempt upload,
 * locks the entire session against browser Back / re-entering remaining activities, and renders a
 * clean two-line heading/subtitle hierarchy until the teacher releases the tablet.
 */
export function SessionStoppedView({
  data,
  attemptId,
  local,
  copy,
  activeHelpRequest,
  releaseRequested = false,
  onNotifySessionStopped,
  onSyncNow,
  onTelemetry,
}: {
  data: SavedResultData;
  attemptId: string;
  local: LocalContext;
  copy: ReturnType<typeof learnerCopy>;
  activeHelpRequest?: HelpRequest | null;
  releaseRequested?: boolean;
  onNotifySessionStopped?: () => Promise<HelpRequest | null>;
  onSyncNow?: () => void;
  onTelemetry?: (snapshot: TelemetrySnapshotInput) => void;
}) {
  const { planActivityStates, confirmed } = useResultPlan(local, data, attemptId);
  const online = useOnline();
  const [notifyState, setNotifyState] = useState<'idle' | 'sending' | 'notified' | 'failed'>(
    activeHelpRequest?.reason === 'session_stopped' ? 'notified' : 'idle',
  );
  const sentAttemptRef = useRef<string | undefined>(undefined);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const stopTicket =
    activeHelpRequest &&
    activeHelpRequest.status !== 'RESOLVED' &&
    activeHelpRequest.reason === 'session_stopped'
      ? activeHelpRequest
      : null;
  const notified = Boolean(stopTicket) || notifyState === 'notified';

  // Block browser Back / SPA return to /learn or another activity once the session is stopped
  useNavigationGuard(
    (intent) => {
      if (releaseRequested) return false;
      if (intent?.replace && !intent.resume) return false;
      const nextPath = intent?.path?.split('?')[0] ?? '';
      if (nextPath === '/pair' || nextPath === '/login') return false;
      return nextPath !== '/learn/result/' + attemptId;
    },
    () => {
      headingRef.current?.focus();
    },
  );

  useEffect(() => {
    headingRef.current?.focus();
  }, [attemptId]);

  useEffect(() => {
    if (online && !confirmed && onSyncNow) {
      onSyncNow();
    }
  }, [attemptId, confirmed, onSyncNow, online]);

  useEffect(() => {
    if (!onTelemetry) return;
    onTelemetry({
      screen: 'RESULT',
      contextId: local.info.contextId,
      activityId: data.queued.envelope.activityId,
      activityVersion: data.queued.envelope.activityVersion,
      attemptId,
      itemIndex: null,
      itemCount: data.derived.counts.plannedItems,
      displaySeed: null,
      stage: null,
      planActivityStates,
      resultSummary: {
        state: 'ended_early',
        rewardKind: null,
        skippedItems: data.derived.counts.skippedItems,
        resting: false,
      },
    });
  }, [
    attemptId,
    data.derived.counts.plannedItems,
    data.derived.counts.skippedItems,
    data.queued.envelope.activityId,
    data.queued.envelope.activityVersion,
    local.info.contextId,
    onTelemetry,
    planActivityStates,
  ]);

  // Automatically notify teacher with first-class `session_stopped` when online (and on reconnect)
  useEffect(() => {
    if (!onNotifySessionStopped) return;
    if (stopTicket) {
      sentAttemptRef.current = attemptId;
      setNotifyState('notified');
      return;
    }
    if (!online) return;
    if (sentAttemptRef.current === attemptId) return;
    sentAttemptRef.current = attemptId;
    let active = true;
    setNotifyState('sending');
    void onNotifySessionStopped()
      .then(() => {
        if (active) setNotifyState('notified');
      })
      .catch(() => {
        if (active) {
          sentAttemptRef.current = undefined;
          setNotifyState('failed');
        }
      });
    return () => {
      active = false;
    };
  }, [attemptId, onNotifySessionStopped, online, stopTicket]);

  const otherCopy = learnerCopy(copy.lang === 'ms' ? 'en' : 'ms');
  const isOnlineOrNotified = online || notified;
  const subtitle = isOnlineOrNotified
    ? copy.result.stoppedNotifiedSubtitle
    : copy.result.stoppedOfflineSubtitle;
  const body = isOnlineOrNotified
    ? copy.result.stoppedNotifiedBody
    : copy.result.stoppedOfflineBody;
  const otherSubtitle = isOnlineOrNotified
    ? otherCopy.result.stoppedNotifiedSubtitle
    : otherCopy.result.stoppedOfflineSubtitle;
  const stopStatusAttr: 'notified' | 'offline' = notified ? 'notified' : 'offline';

  return (
    <>
      <div
        className="panel session-stopped-card"
        data-testid="session-stopped-view"
        data-stop-status={stopStatusAttr}
      >
        <Icon name="teacher" size={84} />
        <p className="kiosk-standby-eyebrow">{local.bundle.student.alias}</p>
        <div className="session-stopped-heading-group">
          <h1 ref={headingRef} tabIndex={-1}>
            {copy.result.stoppedHeading}
          </h1>
          <p className="session-stopped-lead">{subtitle}</p>
        </div>
        <p role="status" aria-live="polite">
          {body}
        </p>
        <div className="session-stopped-bilingual" lang={copy.lang === 'ms' ? 'en' : 'ms'}>
          <p className="session-stopped-bilingual-heading">{otherCopy.result.stoppedHeading}</p>
          <p>{otherSubtitle}</p>
        </div>
        <SubmissionStatusPill confirmed={confirmed} online={online} copy={copy} />
        <p className="result-subtitle muted">
          <strong>{data.queued.title}</strong> ·{' '}
          {copy.result.attemptedSummary(
            data.derived.counts.resolvedItems,
            data.derived.counts.plannedItems,
          )}
        </p>
      </div>
      {notifyState === 'failed' && online && !notified && (
        <Notice title={copy.result.stoppedRetryNotice} tone="warning" live="status">
          {copy.result.stoppedOfflineBody}
        </Notice>
      )}
      <p className="learning-save-status" role="status">
        {confirmed ? copy.result.confirmedWithService : copy.result.savedOnDevice}
      </p>
    </>
  );
}

/** Fallback locked screen when server reports an active `session_stopped` lock without a local stopped draft. */
export function SessionStoppedFallbackView({
  local,
  topChrome,
  activeHelpRequest,
  releaseRequested = false,
  onTelemetry,
}: {
  local: LocalContext;
  topChrome?: ReactNode;
  activeHelpRequest?: HelpRequest | null;
  releaseRequested?: boolean;
  onTelemetry?: (snapshot: TelemetrySnapshotInput) => void;
}) {
  const copy = learnerCopy(resolveBundleLocale(local.bundle));
  const otherCopy = learnerCopy(copy.lang === 'ms' ? 'en' : 'ms');
  const online = useOnline();
  const headingRef = useRef<HTMLHeadingElement>(null);

  useNavigationGuard(
    (intent) => {
      if (releaseRequested) return false;
      if (intent?.replace && !intent.resume) return false;
      const nextPath = intent?.path?.split('?')[0] ?? '';
      return nextPath !== '/pair' && nextPath !== '/login';
    },
    () => {
      headingRef.current?.focus();
    },
  );

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!onTelemetry) return;
    onTelemetry({
      screen: 'RESULT',
      contextId: local.info.contextId,
      activityId: null,
      activityVersion: null,
      attemptId: null,
      itemIndex: null,
      itemCount: null,
      displaySeed: null,
      stage: null,
      planActivityStates: null,
      resultSummary: {
        state: 'ended_early',
        rewardKind: null,
        skippedItems: 0,
        resting: false,
      },
    });
  }, [local.info.contextId, onTelemetry]);

  const notified = Boolean(activeHelpRequest?.reason === 'session_stopped');
  return (
    <PageFrame className="learner-main" lang={copy.lang}>
      {topChrome}
      <section className="centered-task learning-result">
        <div
          className="panel session-stopped-card"
          data-testid="session-stopped-view"
          data-stop-status={notified ? 'notified' : 'offline'}
        >
          <Icon name="teacher" size={84} />
          <p className="kiosk-standby-eyebrow">{local.bundle.student.alias}</p>
          <div className="session-stopped-heading-group">
            <h1 ref={headingRef} tabIndex={-1}>
              {copy.result.stoppedHeading}
            </h1>
            <p className="session-stopped-lead">
              {online || notified
                ? copy.result.stoppedNotifiedSubtitle
                : copy.result.stoppedOfflineSubtitle}
            </p>
          </div>
          <p role="status" aria-live="polite">
            {online || notified ? copy.result.stoppedNotifiedBody : copy.result.stoppedOfflineBody}
          </p>
          <div className="session-stopped-bilingual" lang={copy.lang === 'ms' ? 'en' : 'ms'}>
            <p className="session-stopped-bilingual-heading">{otherCopy.result.stoppedHeading}</p>
            <p>
              {online || notified
                ? otherCopy.result.stoppedNotifiedSubtitle
                : otherCopy.result.stoppedOfflineSubtitle}
            </p>
          </div>
        </div>
      </section>
    </PageFrame>
  );
}
