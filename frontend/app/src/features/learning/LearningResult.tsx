import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PageFrame } from '../../components/PageFrame';
import { Button } from '../../components/Button';
import { Icon, Notice } from '../../components/ui';
import type { DTO } from '../../api/types';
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
import { createDraft, type Draft } from './draft';
import { markFreshAttempt } from './useLearning';
import { primeAudioGesture } from '../../media/audio';
import { learnerCopy, resolveBundleLocale } from './learner-copy';
import { useOnline } from '../../routes/useOnline';
import { SoundToggle, useSound } from './useSound';
import type { TelemetrySnapshotInput } from './useKioskTelemetry';

export function LearningResult({
  attemptId,
  local,
  topChrome,
  onAskTeacher,
  onTelemetry,
}: {
  attemptId: string;
  local: LocalContext;
  topChrome?: ReactNode;
  onAskTeacher?: (reason: DTO['CreateHelpRequest']['reason']) => Promise<void>;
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
        {result.data && (
          <SavedResultContent
            data={result.data}
            attemptId={attemptId}
            local={local}
            copy={copy}
            onAskTeacher={onAskTeacher}
            onTelemetry={onTelemetry}
          />
        )}
      </section>
    </PageFrame>
  );
}

function SavedResultContent({
  data,
  attemptId,
  local,
  copy,
  onAskTeacher,
  onTelemetry,
}: {
  data: NonNullable<ReturnType<typeof useSavedResult>['data']>;
  attemptId: string;
  local: LocalContext;
  copy: ReturnType<typeof learnerCopy>;
  onAskTeacher?: (reason: DTO['CreateHelpRequest']['reason']) => Promise<void>;
  onTelemetry?: (snapshot: TelemetrySnapshotInput) => void;
}) {
  const drafts = useQuery('result-plan:' + attemptId, () => allLocal<Draft>('draft:'));
  const plan = orderedPlan(local.bundle, drafts.data ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resting, setResting] = useState(false);
  const writing = useRef(false);
  const candidate = useRef<Draft | undefined>(undefined);
  const sound = useSound(local);
  const online = useOnline();
  const state = data.derived.state;
  const receipt = data.queued.receipt;
  const confirmed =
    receipt?.attemptId === attemptId &&
    receipt.contextId === local.info.contextId &&
    receipt.studentId === local.info.studentId &&
    receipt.state === state &&
    receipt.rewardKind === data.derived.rewardKind;
  const next = state !== 'ended_early' && !plan.active ? plan.next : undefined;
  let title = copy.result.stopped;
  if (state === 'completed') title = copy.result.completed;
  if (state === 'finished_with_skips') title = copy.result.finishedWithSkips;
  useEffect(() => {
    document.querySelector<HTMLElement>('.learning-result h1')?.focus();
  }, [attemptId, resting]);
  useEffect(() => {
    if (!onTelemetry) return;
    onTelemetry({
      screen: resting ? 'BREAK' : 'RESULT',
      contextId: local.info.contextId,
      activityId: data.queued.envelope.activityId,
      activityVersion: data.queued.envelope.activityVersion,
      attemptId,
      itemIndex: null,
      itemCount: data.derived.counts.plannedItems,
      displaySeed: null,
      stage: null,
      planActivityStates: null,
      resultSummary: {
        state,
        rewardKind: data.derived.rewardKind ?? null,
        skippedItems: data.derived.counts.skippedItems,
        resting,
      },
    });
  }, [
    attemptId,
    data.derived.counts.plannedItems,
    data.derived.counts.skippedItems,
    data.derived.rewardKind,
    data.queued.envelope.activityId,
    data.queued.envelope.activityVersion,
    local.info.contextId,
    onTelemetry,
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
        await onAskTeacher(next || plan.active ? 'result' : 'all_ended');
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
      <h1 tabIndex={-1}>{resting ? copy.result.takeBreak : title}</h1>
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
      {resting ? (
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
          <p className="result-subtitle">
            <strong>{data.queued.title}</strong> ·{' '}
            {copy.result.questionCount(data.derived.counts.plannedItems)}
            {data.derived.counts.skippedItems
              ? ` · ${copy.result.skippedCount(data.derived.counts.skippedItems)}`
              : ''}
          </p>
          {state === 'ended_early' && <p>{copy.result.endedEarlyBody}</p>}
          {data.derived.rewardKind && (
            <div
              key={attemptId}
              className="result-artwork"
              data-celebration={local.bundle.settings.celebrationEnabled ? 'on' : 'off'}
            >
              <Artwork
                assetId={data.derived.rewardKind === 'STAR' ? 'reward-star' : 'reward-leaf'}
                size={112}
              />
              <p>{copy.result.rewardText(data.derived.rewardKind, confirmed)}</p>
            </div>
          )}
          {next && <p className="result-next-label">{copy.result.nextLabel(next.title)}</p>}
          {next ? (
            <>
              <Button
                learner
                pending={busy}
                disabled={drafts.loading || !!drafts.error}
                onClick={() => void startNext()}
              >
                {copy.result.nextActivity}
              </Button>
              <div className="result-secondary-actions">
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
            <div className="result-secondary-actions">
              <Button
                learner
                pending={busy}
                disabled={!online || drafts.loading}
                onClick={() => void teacher()}
              >
                {state === 'ended_early' ? copy.result.askTeacher : copy.result.askTeacherToFinish}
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
