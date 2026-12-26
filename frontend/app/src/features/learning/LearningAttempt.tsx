import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { PageFrame } from '../../components/PageFrame';
import { PauseStopGate, type PausePanel } from '../../components/PauseStopGate';
import { Button } from '../../components/Button';
import { Notice } from '../../components/ui';
import type { DTO } from '../../api/types';
import { useQuery } from '../../api/useQuery';
import { allLocal, type LocalContext } from '../../storage/database';
import type { Draft } from './draft';
import { buildPlanActivityStates } from './plan-states';
import { LearningStage, LearningSupports, resolveEffectiveHelpStep } from './LearningStage';
import { learnerCopy, resolveBundleLocale } from './learner-copy';
import { useLearning } from './useLearning';
import { useOnline } from '../../routes/useOnline';
import { SoundToggle } from './useSound';
import type { TelemetrySnapshotInput } from './useKioskTelemetry';

export function shouldFocusRetrySave(
  error: string,
  errorSeq: number,
  lastFocusedSeq: number,
): boolean {
  return Boolean(error) && errorSeq > lastFocusedSeq;
}

export function LearningAttempt({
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
  const learning = useLearning(attemptId, local, onAskTeacher);
  const online = useOnline();
  const [panel, setPanel] = useState<PausePanel>('pause');
  const contextDrafts = useQuery(
    'attempt-plan:' + local.info.contextId + ':' + attemptId,
    async () =>
      (await allLocal<Draft>('draft:')).filter(
        (entry) => entry.envelope.contextId === local.info.contextId,
      ),
  );
  const { draft, item, activity, outcome } = learning;
  const disabled = learning.busy || !!learning.error;
  let focusTarget: 'terminal' | 'demonstrated' | undefined;
  if (draft && !draft.paused) {
    if (learning.terminal) focusTarget = 'terminal';
    else if (outcome?.demonstrated) focusTarget = 'demonstrated';
  }
  const focusKey = focusTarget ? `${draft?.index ?? -1}:${focusTarget}` : undefined;
  const lastFocused = useRef<string | undefined>(undefined);
  const retrySaveRef = useRef<HTMLButtonElement>(null);
  const lastFocusedErrorSeq = useRef(0);
  const saveErrorBodyId = useId();
  useEffect(() => {
    if (learning.error || draft?.paused) return;
    document.querySelector<HTMLElement>('.learner-instruction')?.focus();
  }, [draft?.index, draft?.paused, learning.error]);
  useEffect(() => {
    if (!learning.error) {
      lastFocusedErrorSeq.current = 0;
      return;
    }
    if (
      shouldFocusRetrySave(learning.error, learning.errorSeq, lastFocusedErrorSeq.current) &&
      retrySaveRef.current
    ) {
      retrySaveRef.current.focus();
      lastFocusedErrorSeq.current = learning.errorSeq;
    }
  }, [learning.error, learning.errorSeq]);
  useEffect(() => {
    if (!focusKey) {
      lastFocused.current = undefined;
      return;
    }
    if (disabled || lastFocused.current === focusKey) return;
    const selector =
      focusTarget === 'terminal' ? '.learning-advance button' : 'button[data-example-done]';
    const button = document.querySelector<HTMLButtonElement>(selector);
    if (button && !button.disabled) {
      button.focus();
      lastFocused.current = focusKey;
    }
  }, [focusKey, focusTarget, disabled]);
  const locale = resolveBundleLocale(local.bundle, activity?.locale);
  const copy = learnerCopy(locale);
  const effectiveHelpStep =
    item && draft && outcome
      ? resolveEffectiveHelpStep(item, outcome.hinted, outcome.demonstrated, draft.helpStep)
      : 0;
  useEffect(() => {
    if (!onTelemetry || !draft || !item || !activity || !outcome) return;
    let feedbackKind: DTO['LiveStageMirror']['feedbackKind'] = 'NONE';
    if (learning.terminal) {
      feedbackKind = outcome.demonstrated ? 'DEMO_COMPLETED' : 'CORRECT';
    } else if (outcome.firstSubmitted) {
      feedbackKind = 'TRY_AGAIN';
    }
    let blockReason: DTO['LiveStageMirror']['blockReason'] = 'NONE';
    if (learning.block === 'budget') blockReason = 'BUDGET';
    else if (learning.block === 'resource') blockReason = 'RESOURCE';

    const mergedDrafts = [
      ...(contextDrafts.data ?? []).filter(
        (entry) => entry.envelope.attemptId !== draft.envelope.attemptId,
      ),
      draft,
    ];
    const planActivityStates = buildPlanActivityStates(local.bundle, mergedDrafts);

    onTelemetry({
      screen: draft.paused && !draft.terminal ? 'BREAK' : 'ATTEMPT',
      contextId: local.info.contextId,
      activityId: activity.id,
      activityVersion: activity.version,
      attemptId: draft.envelope.attemptId,
      itemIndex: draft.index,
      itemCount: activity.itemCount,
      displaySeed: `${local.info.contextId}:${activity.id}`,
      stage: {
        selectedChoiceId: draft.selected ?? null,
        orderedChoiceIds: draft.order,
        helpStep: effectiveHelpStep,
        hinted: outcome.hinted,
        demonstrated: outcome.demonstrated,
        terminal: learning.terminal,
        feedbackKind,
        blockReason,
        soundEnabled: Boolean(learning.sound.enabled && learning.sound.ready),
        paused: draft.paused,
      },
      planActivityStates,
      resultSummary: null,
    });
  }, [
    activity,
    contextDrafts.data,
    draft,
    effectiveHelpStep,
    item,
    learning.block,
    learning.sound.enabled,
    learning.sound.ready,
    learning.terminal,
    local.bundle,
    local.info.contextId,
    onTelemetry,
    outcome,
  ]);
  if (!draft || !item || !activity || !outcome)
    return (
      <PageFrame className="learner-main" lang={copy.lang}>
        {topChrome}
        {learning.error ? (
          <section className="centered-task">
            <h1>{copy.attempt.askAdultHeading}</h1>
            <Notice title={copy.attempt.activityUnavailable} tone="warning" live="alert">
              {learning.error}
            </Notice>
          </section>
        ) : (
          <p role="status">{copy.attempt.openingActivity}</p>
        )}
      </PageFrame>
    );
  let saveStatus = learning.saved ? copy.attempt.saved : copy.attempt.notSavedYet;
  if (learning.busy) saveStatus = copy.attempt.saving;
  let feedback = outcome.firstSubmitted ? copy.attempt.tryAgain : '';
  if (learning.terminal)
    feedback = outcome.demonstrated ? copy.attempt.helpShowedOrder : copy.stage.correct;
  const feedbackSeq = draft.envelope.items[draft.index].events.filter(
    (entry) => entry.kind === 'ANSWER',
  ).length;
  const isPauseModalOpen = draft.paused && !draft.terminal;
  const saveErrorNotice = learning.error ? (
    <Notice
      title={copy.attempt.notSavedYet}
      tone="warning"
      live="alert"
      action={
        <Button
          ref={retrySaveRef}
          learner
          data-retry-save
          disabled={learning.busy}
          pending={learning.busy}
          aria-describedby={saveErrorBodyId}
          onClick={learning.retry}
        >
          {copy.attempt.retrySave}
        </Button>
      }
    >
      <span id={saveErrorBodyId}>{copy.attempt.saveErrorBody}</span>
    </Notice>
  ) : null;
  const resourceBlockNotice = learning.block ? (
    <Notice
      title={copy.attempt.adultCanHelp}
      tone="warning"
      live="alert"
      action={
        learning.block === 'resource' ? (
          <Button learner onClick={() => void learning.retryResources()}>
            {copy.attempt.checkPicturesAgain}
          </Button>
        ) : undefined
      }
    >
      {copy.attempt.adultCanHelpBody}
    </Notice>
  ) : null;
  const pauseModalNotice =
    saveErrorNotice || resourceBlockNotice ? (
      <>
        {saveErrorNotice}
        {resourceBlockNotice}
      </>
    ) : null;
  const notices = (
    <>
      {!isPauseModalOpen && saveErrorNotice}
      {learning.audioError && (
        <Notice title={copy.attempt.soundUnavailable} tone="neutral" live="status">
          {learning.audioError}
        </Notice>
      )}
      {learning.teacherError && (
        <Notice title={copy.attempt.askTeacherFailed} tone="warning" live="alert">
          {learning.teacherError} {copy.attempt.askTeacherRetrySuffix}
        </Notice>
      )}
      {!isPauseModalOpen && resourceBlockNotice}
    </>
  );
  return (
    <PageFrame
      className={`learner-main ${item.type === 'ORDER_STEPS' ? 'ordering-attempt' : ''}`}
      lang={copy.lang}
    >
      {topChrome}
      <div className="learner-top">
        <div>
          <p className="learner-activity-title">{activity.title}</p>
          <p aria-live="polite">
            {copy.attempt.questionProgress(draft.index + 1, activity.itemCount)}
          </p>
        </div>
        <SoundToggle
          sound={learning.sound}
          disabled={disabled}
          iconOnly
          label={copy.sound.label}
          onLabel={copy.sound.on}
          offLabel={copy.sound.off}
          mutedNoticeLabel={copy.sound.mutedNotice}
        />
      </div>
      {notices}
      <LearningStage
        key={learning.resourceRevision}
        onResourceFailure={learning.resourceFailure}
        item={item}
        itemIndex={draft.index}
        displaySeed={`${local.info.contextId}:${activity.id}`}
        optionCount={local.bundle.settings.optionCount}
        selected={draft.selected}
        order={draft.order}
        hinted={outcome.hinted}
        demonstrated={outcome.demonstrated}
        helpStep={effectiveHelpStep}
        terminal={learning.terminal}
        locked={disabled || isPauseModalOpen}
        feedback={feedback}
        feedbackSeq={feedbackSeq}
        copy={copy.stage}
        sound={learning.sound.enabled && learning.sound.ready}
        soundBusy={learning.sound.busy}
        isPlaying={learning.sound.isPlaying}
        replayLabel={copy.supports.replay}
        onReplay={() => void learning.replay()}
        onMutedReplay={() => learning.sound.remindMuted()}
        onChoose={learning.choose}
        onUndo={learning.undo}
        onCheck={() =>
          learning.event({
            kind: 'ANSWER',
            answer: { type: 'ORDER_STEPS', orderedCardIds: draft.order },
          })
        }
        onExampleDone={() => learning.event({ kind: 'DEMO_COMPLETED' })}
      />
      <div className="learning-advance">
        {learning.terminal && (
          <Button learner disabled={disabled || isPauseModalOpen} onClick={learning.next}>
            {draft.index === activity.itemCount - 1
              ? copy.attempt.finishActivity
              : copy.attempt.continueLabel}
          </Button>
        )}
      </div>
      <LearningSupports
        helpStep={effectiveHelpStep}
        disabled={disabled || learning.terminal || isPauseModalOpen}
        breakDisabled={disabled || isPauseModalOpen}
        askTeacherDisabled={disabled || !online || isPauseModalOpen}
        skipDisabled={disabled || learning.terminal || isPauseModalOpen}
        askTeacherLabel={copy.supports.askTeacher}
        skipLabel={copy.attempt.skipQuestion}
        copy={copy.supports}
        onHelp={() => void learning.help()}
        onAskTeacher={onAskTeacher ? () => void learning.teacher() : undefined}
        onBreak={() => {
          setPanel('pause');
          learning.pause();
        }}
        onSkip={() => learning.event({ kind: 'SKIP' })}
      />
      {isPauseModalOpen && (
        <PauseStopGate
          modal
          showAskTeacher={false}
          activity={activity}
          panel={panel}
          disabled={disabled}
          continueDisabled={!!learning.block}
          online={online}
          copy={copy.pause}
          notice={pauseModalNotice}
          onPanel={setPanel}
          onContinue={learning.resume}
          onDismiss={learning.resume}
          onStop={learning.stop}
        />
      )}
      <p className="learning-save-status">{saveStatus}</p>
      {!online && <p className="muted">{copy.attempt.offlineNote}</p>}
    </PageFrame>
  );
}
