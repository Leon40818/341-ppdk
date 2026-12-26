import { useEffect, useState, type ReactNode } from 'react';
import type { DTO, Item } from '../../api/types';
import { Button } from '../../components/Button';
import { Notice } from '../../components/ui';
import { orderedDisplayChoices } from './display-order';
import { CachedImage } from '../../media/CachedImage';
import { splitInstructionKeyword } from './instruction-keyword';
import { PromptReplaySvg } from './useSound';

export type StageCopy = {
  correct: string;
  hintBadge: string;
  nextStepBadge: string;
  selectedBadge: string;
  stepLabel: (step: number) => string;
  stepSelected: (label: string, step: number) => string;
  stepAdd: (label: string) => string;
  stepHeading: (step: number) => string;
  chooseCard: string;
  selectedOrderAria: string;
  hintStep1Title: string;
  hintStep1ThreeOptionsBody: string;
  hintStep1TwoOptionsBody: string;
  hintTitle: string;
  hintBody: (label: string) => string;
  orderStep1Title: string;
  orderStep1Body: string;
  orderStep1FullTitle: string;
  orderStep1FullBody: string;
  exampleTitle: string;
  doneWithExample: string;
  undoLastCard: string;
  check: string;
};

export type SupportsCopy = {
  replay: string;
  turnOnAndReplay: string;
  help: string;
  moreHelp: string;
  helpShown: string;
  breakLabel: string;
  askTeacher?: string;
};

export const defaultStageCopy: StageCopy = {
  correct: "That's right",
  hintBadge: 'Hint',
  nextStepBadge: 'Next step',
  selectedBadge: 'Selected',
  stepLabel: (step) => `Step ${step}`,
  stepSelected: (label, step) => `${label}, selected as step ${step}`,
  stepAdd: (label) => `Add ${label} to the next step`,
  stepHeading: (step) => `Step ${step}`,
  chooseCard: 'Choose a card',
  selectedOrderAria: 'Your selected order',
  hintStep1Title: 'Try looking again',
  hintStep1ThreeOptionsBody: 'One extra picture is dimmed. Choose from the remaining pictures.',
  hintStep1TwoOptionsBody: 'Look closely at the highlighted word.',
  hintTitle: 'Here is a little help',
  hintBody: (label) => `Look for ${label}.`,
  orderStep1Title: 'Next step highlighted',
  orderStep1Body: 'Tap the highlighted card to place the next step.',
  orderStep1FullTitle: 'Check your order',
  orderStep1FullBody:
    'Tap Check to test this order, Undo last card to change a step, or More help for an example.',
  exampleTitle: "Let's look at the steps together",
  doneWithExample: 'Done with example',
  undoLastCard: 'Undo last card',
  check: 'Check',
};

export const defaultSupportsCopy: SupportsCopy = {
  replay: 'Replay',
  turnOnAndReplay: 'Turn on & replay',
  help: 'Help',
  moreHelp: 'More help',
  helpShown: 'Help shown',
  breakLabel: 'Break',
  askTeacher: 'Ask teacher',
};

type Props = {
  footerActions?: ReactNode;
  onResourceFailure?: () => void;
  item: Item;
  itemIndex?: number;
  displaySeed?: string;
  optionCount: 2 | 3;
  selected?: string;
  order: string[];
  hinted: boolean;
  demonstrated: boolean;
  helpStep?: 0 | 1 | 2;
  terminal: boolean;
  locked?: boolean;
  observerMode?: boolean;
  feedback?: string;
  feedbackSeq?: number;
  copy?: StageCopy;
  sound?: boolean;
  soundBusy?: boolean;
  isPlaying?: boolean;
  replayLabel?: string;
  turnOnAndReplayLabel?: string;
  onReplay?: () => void;
  onMutedReplay?: () => void;
  onEnableAndReplay?: () => void;
  onChoose: (id: string) => void;
  onUndo: () => void;
  onCheck: () => void;
  onExampleDone: () => void;
};

export function resolveEffectiveHelpStep(
  item: Item,
  hinted: boolean,
  demonstrated: boolean,
  helpStep?: 0 | 1 | 2,
): 0 | 1 | 2 {
  if (item.type === 'ORDER_STEPS') {
    if (demonstrated) return 2;
    return helpStep === 1 ? 1 : 0;
  }
  if (!hinted) return 0;
  return helpStep === 1 ? 1 : 2;
}

function ChoiceCard({
  choice,
  choiceIndex,
  dimmedChoiceId,
  nextStepChoiceId,
  effectiveHelpStep,
  item,
  selected,
  order,
  demonstrated,
  terminal,
  locked,
  observerMode,
  feedback,
  copy = defaultStageCopy,
  onChoose,
  onResourceFailure,
}: Props & {
  choice: DTO['Choice'];
  choiceIndex: number;
  dimmedChoiceId?: string;
  nextStepChoiceId?: string;
  effectiveHelpStep: 0 | 1 | 2;
}) {
  const isDimmed = !terminal && choice.id === dimmedChoiceId;
  const isNextStep = !terminal && !demonstrated && choice.id === nextStepChoiceId;
  const { isOrder, position, isSelected, resolved, isHint, cardDisabled } = choiceState({
    choice,
    item,
    selected,
    order,
    effectiveHelpStep,
    isDimmed,
    demonstrated,
    terminal,
    locked,
    observerMode,
    feedback,
    copy,
  });
  let accessibleName = choice.label;
  if (isOrder) {
    if (demonstrated) accessibleName = `${copy.stepLabel(choiceIndex + 1)}: ${choice.label}`;
    else if (position >= 0) accessibleName = copy.stepSelected(choice.label, position + 1);
    else accessibleName = copy.stepAdd(choice.label);
  }
  const describedBy =
    [
      isHint && `choice-hint-${choice.id}`,
      isNextStep && `choice-next-${choice.id}`,
      resolved && `choice-resolved-${choice.id}`,
    ]
      .filter(Boolean)
      .join(' ') || undefined;
  return (
    <button
      className={`choice-card ${isSelected ? 'selected' : ''} ${isOrder && position >= 0 ? 'placed' : ''} ${resolved ? 'resolved' : ''} ${isHint ? 'hinted' : ''} ${isDimmed ? 'dimmed' : ''} ${isNextStep ? 'next-step-cue' : ''}`}
      data-help-dimmed={isDimmed ? 'true' : undefined}
      data-help-target={isHint ? 'true' : undefined}
      data-help-next-step={isNextStep ? 'true' : undefined}
      disabled={cardDisabled}
      onClick={() => onChoose(choice.id)}
      aria-label={accessibleName}
      aria-describedby={describedBy}
      aria-pressed={isOrder ? position >= 0 : selected === choice.id}
    >
      {demonstrated && isOrder && <strong className="example-step">{choiceIndex + 1}</strong>}
      <CachedImage url={choice.imageUrl} onFailure={onResourceFailure} />
      <span>{choice.label}</span>
      {isHint && (
        <span id={`choice-hint-${choice.id}`} className="badge hint-badge">
          {copy.hintBadge}
        </span>
      )}
      {isNextStep && (
        <span id={`choice-next-${choice.id}`} className="badge hint-badge next-step-badge">
          {copy.nextStepBadge}
        </span>
      )}
      {position >= 0 && <span className="badge">{copy.selectedBadge}</span>}
      {resolved && <span id={`choice-resolved-${choice.id}`}>{copy.correct}</span>}
    </button>
  );
}
function choiceState({
  choice,
  item,
  selected,
  order,
  effectiveHelpStep,
  isDimmed,
  demonstrated,
  terminal,
  locked,
  observerMode,
  feedback,
  copy = defaultStageCopy,
}: Pick<
  Props,
  | 'item'
  | 'selected'
  | 'order'
  | 'demonstrated'
  | 'terminal'
  | 'locked'
  | 'observerMode'
  | 'feedback'
  | 'copy'
> & { choice: DTO['Choice']; effectiveHelpStep: 0 | 1 | 2; isDimmed: boolean }) {
  const isOrder = item.type === 'ORDER_STEPS';
  const position = demonstrated && isOrder ? -1 : order.indexOf(choice.id);
  const isSelected = selected === choice.id || position >= 0;
  const resolved = isResolved(terminal, feedback, selected, choice.id, copy.correct);
  const isHint = isHintedChoice(effectiveHelpStep, item, choice.id);
  return {
    isOrder,
    position,
    isSelected,
    resolved,
    isHint,
    cardDisabled:
      observerMode || locked || terminal || demonstrated || isDimmed || (isOrder && position >= 0),
  };
}
function isResolved(
  terminal: boolean,
  feedback: string | undefined,
  selected: string | undefined,
  id: string,
  correctText: string,
) {
  return terminal && feedback === correctText && selected === id;
}
function isHintedChoice(effectiveHelpStep: 0 | 1 | 2, item: Item, id: string) {
  return effectiveHelpStep >= 2 && item.type === 'SELECT_ONE' && id === item.correctChoiceId;
}
export function LearningStage(props: Props) {
  const {
    item,
    itemIndex = 0,
    displaySeed,
    optionCount,
    demonstrated,
    observerMode = false,
    feedback,
    feedbackSeq = 0,
    footerActions,
  } = props;
  const visibleFeedback = Boolean(feedback && !(demonstrated && !props.terminal));
  const [announcedFeedback, setAnnouncedFeedback] = useState(
    !observerMode && visibleFeedback ? (feedback ?? '') : '',
  );
  useEffect(() => {
    if (observerMode || !visibleFeedback || !feedback) {
      setAnnouncedFeedback('');
      return;
    }
    setAnnouncedFeedback('');
    const timer = setTimeout(() => {
      setAnnouncedFeedback(feedback);
    }, 20);
    return () => clearTimeout(timer);
  }, [observerMode, visibleFeedback, feedback, feedbackSeq]);
  const choices = orderedDisplayChoices(
    item,
    optionCount,
    displaySeed ?? item.id,
    itemIndex,
    demonstrated,
  );
  const effectiveHelpStep = resolveEffectiveHelpStep(
    item,
    props.hinted,
    demonstrated,
    props.helpStep,
  );
  const dimmedChoiceId =
    item.type === 'SELECT_ONE' && effectiveHelpStep >= 1 && choices.length === 3 && !props.terminal
      ? (
          choices.find(
            (choice) => choice.id !== item.correctChoiceId && choice.id !== props.selected,
          ) ?? choices.find((choice) => choice.id !== item.correctChoiceId)
        )?.id
      : undefined;
  const candidateNextOrderId =
    item.type === 'ORDER_STEPS' ? item.correctOrder[props.order.length] : undefined;
  let nextStepChoiceId: string | undefined;
  if (
    item.type === 'ORDER_STEPS' &&
    effectiveHelpStep === 1 &&
    !demonstrated &&
    !props.terminal &&
    props.order.length < 3
  ) {
    nextStepChoiceId =
      candidateNextOrderId && !props.order.includes(candidateNextOrderId)
        ? candidateNextOrderId
        : item.correctOrder.find((id) => !props.order.includes(id));
  }
  const showKeywordHighlight =
    item.type === 'SELECT_ONE' && choices.length === 2 && effectiveHelpStep >= 1 && !props.terminal;
  const instructionSplit =
    showKeywordHighlight && item.type === 'SELECT_ONE' ? splitInstructionKeyword(item) : undefined;
  const speakerDisabled = Boolean(props.locked || props.terminal || props.soundBusy);
  const speakerAriaLabel = props.replayLabel ?? defaultSupportsCopy.replay;
  const handleReplayClick = props.sound ? props.onReplay : (props.onMutedReplay ?? props.onReplay);
  const InstructionHeading = observerMode ? 'h2' : 'h1';
  const stageBody = (
    <>
      <div className="learner-instruction-row">
        <InstructionHeading
          className="learner-instruction"
          tabIndex={observerMode ? undefined : -1}
        >
          {instructionSplit && instructionSplit.keyword ? (
            <>
              {instructionSplit.before}
              <mark className="instruction-keyword">{instructionSplit.keyword}</mark>
              {instructionSplit.after}
            </>
          ) : (
            item.instruction
          )}
        </InstructionHeading>
        {!observerMode && (props.onReplay || props.onMutedReplay) && (
          <button
            type="button"
            className="instruction-speaker-button"
            aria-label={speakerAriaLabel}
            data-sound-active={props.sound ? 'true' : 'false'}
            disabled={speakerDisabled}
            onClick={handleReplayClick}
          >
            <PromptReplaySvg
              active={Boolean(props.sound)}
              playing={Boolean(props.sound && props.isPlaying)}
              size={28}
            />
          </button>
        )}
      </div>
      <div
        className={`choice-grid ${choices.length === 2 ? 'two' : ''} ${item.type === 'ORDER_STEPS' ? 'order-choices' : ''}`}
      >
        {choices.map((choice, choiceIndex) => (
          <ChoiceCard
            key={choice.id}
            choice={choice}
            choiceIndex={choiceIndex}
            dimmedChoiceId={dimmedChoiceId}
            nextStepChoiceId={nextStepChoiceId}
            effectiveHelpStep={effectiveHelpStep}
            {...props}
          />
        ))}
      </div>
      <StageGuidance {...props} effectiveHelpStep={effectiveHelpStep} />
      {!observerMode && (
        <div
          className="sr-only"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          data-feedback-seq={feedbackSeq}
        >
          {announcedFeedback}
        </div>
      )}
      {visibleFeedback && feedback && (
        <div className="feedback">
          <Notice title={feedback} tone="neutral" live="none" />
        </div>
      )}
      {footerActions && (
        <div className="learning-footer" data-example={demonstrated || undefined}>
          {footerActions}
          <ExampleAction {...props} />
        </div>
      )}
    </>
  );

  if (observerMode) {
    return (
      <div className="learning-stage-observer" inert data-observer-mode="true">
        {stageBody}
      </div>
    );
  }
  return stageBody;
}
function StageGuidance(props: Props & { effectiveHelpStep: 0 | 1 | 2 }) {
  return (
    <>
      <OrderSlots {...props} />
      <HintGuidance {...props} />
      <OrderStepOneGuidance {...props} />
      <ExampleGuidance {...props} />
      <OrderActions {...props} />
    </>
  );
}
function OrderSlots({
  item,
  demonstrated,
  order,
  observerMode = false,
  copy = defaultStageCopy,
  onResourceFailure,
}: Props) {
  return (
    <>
      {item.type === 'ORDER_STEPS' && !demonstrated && (
        <ol className="order-slots" aria-label={copy.selectedOrderAria}>
          {[0, 1, 2].map((index) => {
            const card = item.cards.find((entry) => entry.id === order[index]);
            return (
              <li
                className={`order-slot ${card ? 'filled' : ''}`}
                key={index}
                aria-live={observerMode ? undefined : 'polite'}
              >
                <strong>{copy.stepHeading(index + 1)}</strong>
                {card && <CachedImage url={card.imageUrl} onFailure={onResourceFailure} />}
                <span>{card?.label ?? copy.chooseCard}</span>
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}
function HintGuidance({
  item,
  optionCount,
  terminal,
  observerMode = false,
  effectiveHelpStep,
  copy = defaultStageCopy,
}: Props & { effectiveHelpStep: 0 | 1 | 2 }) {
  if (item.type !== 'SELECT_ONE' || effectiveHelpStep === 0 || terminal) return null;
  const liveProps = observerMode ? {} : ({ role: 'status', 'aria-live': 'polite' } as const);
  if (effectiveHelpStep === 1) {
    return (
      <div className="feedback" data-surface="S-15" {...liveProps}>
        <Notice title={copy.hintStep1Title} tone="neutral" live="none" hideIcon>
          {optionCount === 3 ? copy.hintStep1ThreeOptionsBody : copy.hintStep1TwoOptionsBody}
        </Notice>
      </div>
    );
  }
  const answerLabel =
    item.choices.find((choice) => choice.id === item.correctChoiceId)?.label ?? '';
  return (
    <div className="feedback" data-surface="S-15" {...liveProps}>
      <Notice title={copy.hintTitle} tone="neutral" live="none" hideIcon>
        {copy.hintBody(answerLabel)}
      </Notice>
    </div>
  );
}
function OrderStepOneGuidance({
  item,
  order,
  demonstrated,
  terminal,
  observerMode = false,
  effectiveHelpStep,
  copy = defaultStageCopy,
}: Props & { effectiveHelpStep: 0 | 1 | 2 }) {
  if (item.type !== 'ORDER_STEPS' || effectiveHelpStep !== 1 || demonstrated || terminal)
    return null;
  const allPlaced = order.length >= 3;
  const liveProps = observerMode ? {} : ({ role: 'status', 'aria-live': 'polite' } as const);
  return (
    <div className="feedback" data-surface="S-15" {...liveProps}>
      <Notice
        title={allPlaced ? copy.orderStep1FullTitle : copy.orderStep1Title}
        tone="neutral"
        live="none"
        hideIcon
      >
        {allPlaced ? copy.orderStep1FullBody : copy.orderStep1Body}
      </Notice>
    </div>
  );
}
function ExampleGuidance(props: Props) {
  const {
    item,
    demonstrated,
    observerMode = false,
    footerActions,
    copy = defaultStageCopy,
  } = props;
  const liveProps = observerMode ? {} : ({ role: 'status', 'aria-live': 'polite' } as const);
  return (
    <>
      {demonstrated && item.type === 'ORDER_STEPS' && (
        <div className="feedback" data-surface="S-16" {...liveProps}>
          <Notice title={copy.exampleTitle} tone="neutral" live="none" hideIcon>
            {item.correctOrder.map((id) => item.cards.find((c) => c.id === id)?.label).join(' → ')}
          </Notice>
          {!footerActions && <ExampleAction {...props} />}
        </div>
      )}
    </>
  );
}
function ExampleAction({
  item,
  demonstrated,
  terminal,
  locked,
  copy = defaultStageCopy,
  onExampleDone,
  footerActions,
}: Props) {
  if (item.type !== 'ORDER_STEPS' || !demonstrated || terminal) return null;
  return (
    <div className={footerActions ? 'example-action' : 'actions example-done'}>
      <Button learner data-example-done onClick={onExampleDone} disabled={locked}>
        {copy.doneWithExample}
      </Button>
    </div>
  );
}
function OrderActions({
  item,
  demonstrated,
  terminal,
  order,
  locked,
  copy = defaultStageCopy,
  onUndo,
  onCheck,
}: Props) {
  return (
    <>
      {item.type === 'ORDER_STEPS' && !terminal && !demonstrated && (
        <div className="actions order-actions">
          <Button learner variant="secondary" disabled={!order.length || locked} onClick={onUndo}>
            {copy.undoLastCard}
          </Button>
          <Button learner disabled={order.length !== 3 || locked} onClick={onCheck}>
            {copy.check}
          </Button>
        </div>
      )}
    </>
  );
}
function SupportButtonIcon({ kind }: { kind: 'help' | 'break' | 'teacher' | 'skip' }) {
  return (
    <svg
      className="learner-support-icon"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      {kind === 'help' && (
        <>
          <circle cx="12" cy="12" r="9.25" stroke="currentColor" strokeWidth="1.9" />
          <path
            d="M9.6 9.3a2.5 2.5 0 0 1 4.7 1.1c0 1.5-2.3 1.9-2.3 3.4"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="17.1" r="1" fill="currentColor" />
        </>
      )}
      {kind === 'break' && (
        <>
          <circle cx="12" cy="12" r="9.25" stroke="currentColor" strokeWidth="1.9" />
          <path
            d="M9.8 8.7v6.6M14.2 8.7v6.6"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
        </>
      )}
      {kind === 'teacher' && (
        <>
          <circle cx="12" cy="12" r="9.25" stroke="currentColor" strokeWidth="1.9" />
          <circle cx="12" cy="9.4" r="2.3" stroke="currentColor" strokeWidth="1.8" />
          <path
            d="M7.6 17.2a4.6 4.6 0 0 1 8.8 0"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </>
      )}
      {kind === 'skip' && (
        <path
          d="M7 7.5 11.5 12 7 16.5M13 7.5 17.5 12 13 16.5"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

export function LearningSupports({
  helpUsed,
  helpStep,
  disabled,
  breakDisabled = disabled,
  askTeacherDisabled = breakDisabled,
  skipDisabled = disabled,
  askTeacherLabel,
  skipLabel,
  copy = defaultSupportsCopy,
  onHelp,
  onAskTeacher,
  onBreak,
  onSkip,
}: {
  helpUsed?: boolean;
  helpStep?: 0 | 1 | 2;
  disabled?: boolean;
  breakDisabled?: boolean;
  askTeacherDisabled?: boolean;
  skipDisabled?: boolean;
  askTeacherLabel?: string;
  skipLabel?: string;
  copy?: SupportsCopy;
  onHelp: () => void;
  onAskTeacher?: () => void;
  onBreak: () => void;
  onSkip?: () => void;
}) {
  const resolvedStep = helpStep ?? (helpUsed ? 2 : 0);
  const helpExhausted = resolvedStep >= 2;
  let helpLabel = copy.help;
  if (helpExhausted) helpLabel = copy.helpShown;
  else if (resolvedStep === 1) helpLabel = copy.moreHelp;
  const hasAskTeacher = Boolean(onAskTeacher);
  const hasSkip = Boolean(onSkip);
  let layoutModifier = '';
  if (hasAskTeacher && hasSkip) layoutModifier = ' learner-support--four';
  else if (hasAskTeacher || hasSkip) layoutModifier = ' learner-support--with-skip';
  return (
    <div className={`learner-support${layoutModifier}`}>
      <Button
        learner
        layout="learner-support"
        variant="secondary"
        data-help-step={resolvedStep}
        onClick={onHelp}
        disabled={helpExhausted || disabled}
      >
        <SupportButtonIcon kind="help" />
        {helpLabel}
      </Button>
      <Button
        learner
        layout="learner-support"
        variant="secondary"
        onClick={onBreak}
        disabled={breakDisabled}
      >
        <SupportButtonIcon kind="break" />
        {copy.breakLabel}
      </Button>
      {onAskTeacher && (
        <Button
          learner
          layout="learner-support"
          variant="secondary"
          className="learner-support-teacher"
          onClick={onAskTeacher}
          disabled={askTeacherDisabled}
        >
          <SupportButtonIcon kind="teacher" />
          {askTeacherLabel ?? copy.askTeacher ?? 'Ask teacher'}
        </Button>
      )}
      {onSkip && (
        <Button
          learner
          layout="learner-support"
          variant="quiet"
          className="learner-support-skip"
          onClick={onSkip}
          disabled={skipDisabled}
        >
          <SupportButtonIcon kind="skip" />
          {skipLabel ?? 'Skip this question'}
        </Button>
      )}
    </div>
  );
}
