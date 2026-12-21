import { useEffect, useRef, useState } from 'react';
import { PageFrame } from '../../components/PageFrame';
import { PauseStopGate, type PausePanel } from '../../components/PauseStopGate';
import { Button } from '../../components/Button';
import { Notice } from '../../components/ui';
import type { LocalContext } from '../../storage/database';
import { LearningStage, LearningSupports, resolveEffectiveHelpStep } from './LearningStage';
import { learnerCopy, resolveBundleLocale } from './learner-copy';
import { useLearning } from './useLearning';
import { useOnline } from '../../routes/useOnline';
import { SoundToggle } from './useSound';

export function LearningAttempt({ attemptId, local }: { attemptId: string; local: LocalContext }) {
  const learning = useLearning(attemptId, local);
  const online = useOnline();
  const [panel, setPanel] = useState<PausePanel>('pause');
  const { draft, item, activity, outcome } = learning;
  const disabled = learning.busy || !!learning.error;
  let focusTarget: 'terminal' | 'demonstrated' | undefined;
  if (draft && !draft.paused) {
    if (learning.terminal) focusTarget = 'terminal';
    else if (outcome?.demonstrated) focusTarget = 'demonstrated';
  }
  const focusKey = focusTarget ? `${draft?.index ?? -1}:${focusTarget}` : undefined;
  const lastFocused = useRef<string | undefined>(undefined);
  useEffect(() => {
    document
      .querySelector<HTMLElement>(draft?.paused ? '.pause-gate h1' : '.learner-instruction')
      ?.focus();
  }, [draft?.index, draft?.paused]);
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
  if (!draft || !item || !activity || !outcome)
    return (
      <PageFrame className="learner-main" lang={copy.lang}>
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
  const notices = (
    <>
      {learning.error && (
        <Notice
          title={copy.attempt.notSavedYet}
          tone="warning"
          live="alert"
          action={
            <Button learner data-retry-save onClick={learning.retry}>
              {copy.attempt.retrySave}
            </Button>
          }
        >
          {copy.attempt.saveErrorBody}
        </Notice>
      )}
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
      {learning.block && (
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
      )}
    </>
  );
  return (
    <PageFrame
      className={`learner-main ${item.type === 'ORDER_STEPS' ? 'ordering-attempt' : ''}`}
      lang={copy.lang}
    >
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
      {draft.paused && !draft.terminal ? (
        <PauseStopGate
          activity={activity}
          panel={panel}
          disabled={disabled}
          continueDisabled={!!learning.block}
          online={online}
          copy={copy.pause}
          onPanel={setPanel}
          onContinue={learning.resume}
          onStop={learning.stop}
          onTeacher={() => void learning.teacher()}
        />
      ) : (
        <>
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
            locked={disabled}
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
              <Button learner disabled={disabled} onClick={learning.next}>
                {draft.index === activity.itemCount - 1
                  ? copy.attempt.finishActivity
                  : copy.attempt.continueLabel}
              </Button>
            )}
          </div>
          <LearningSupports
            helpStep={effectiveHelpStep}
            disabled={disabled || learning.terminal}
            breakDisabled={disabled}
            skipDisabled={disabled || learning.terminal}
            skipLabel={copy.attempt.skipQuestion}
            copy={copy.supports}
            onHelp={() => void learning.help()}
            onBreak={() => {
              setPanel('pause');
              learning.pause();
            }}
            onSkip={() => learning.event({ kind: 'SKIP' })}
          />
        </>
      )}
      <p className="learning-save-status">{saveStatus}</p>
      {!online && <p className="muted">{copy.attempt.offlineNote}</p>}
    </PageFrame>
  );
}
