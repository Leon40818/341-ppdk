import { PageFrame } from '../../components/PageFrame';
import { ErrorDetails } from '../../components/ErrorDetails';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import { useQuery } from '../../api/useQuery';
import type { DTO } from '../../api/types';
import { Button } from '../../components/Button';
import {
  defaultPauseGateCopy,
  PauseStopGate,
  type PauseGateCopy,
  type PausePanel,
} from '../../components/PauseStopGate';
import { Notice, SegmentedToggle } from '../../components/ui';
import { playAudio, primeAudioGesture, stopAudio } from '../../media/audio';
import { registerContentResources } from '../../media/content-cache';
import { isTerminal, replayItem } from '../learning/evidence';
import { learnerCopy, resolveLearnerLocale } from '../learning/learner-copy';
import {
  LearningStage,
  LearningSupports,
  resolveEffectiveHelpStep,
} from '../learning/LearningStage';
import { SpeakerWaveSvg, useAudioPlaying, useMutedAnnouncement } from '../learning/useSound';
import { localeBadge, localeLabel } from '../shared/ActivityPresentation';
export function Preview({
  activityId,
  version,
  initialLocale,
  returnTo,
}: {
  activityId: string;
  version: number;
  initialLocale?: 'en' | 'ms';
  returnTo?: string;
}) {
  const [previewLocale, setPreviewLocale] = useState<'en' | 'ms' | undefined>(initialLocale);
  const [optionCount, setOptionCount] = useState<2 | 3>(() =>
    typeof location !== 'undefined' && new URLSearchParams(location.search).get('options') === '2'
      ? 2
      : 3,
  );
  const result = useQuery(`preview:${activityId}:${version}:${previewLocale ?? 'default'}`, () =>
    api.activity(activityId, version, previewLocale),
  );
  const [index, setIndex] = useState(0);
  const [events, setEvents] = useState<DTO['EvidenceEvent'][]>([]);
  const [order, setOrder] = useState<string[]>([]);
  const [selected, setSelected] = useState<string>();
  const [helpStep, setHelpStep] = useState<0 | 1 | 2>(0);
  const [sound, setSound] = useState(false);
  const [mutedCueSeq, setMutedCueSeq] = useState(0);
  const isPlaying = useAudioPlaying();
  const [error, setError] = useState('');
  const [paused, setPaused] = useState(false);
  const [pausePanel, setPausePanel] = useState<PausePanel>('pause');
  const [stopped, setStopped] = useState(false);
  const [finished, setFinished] = useState(false);
  const alive = useRef(true);
  const state = useRef({ index, terminal: false, paused });
  const replaying = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stopAudio();
    };
  }, []);
  const activity = result.data;
  useEffect(() => {
    if (activity) registerContentResources(activity.resources);
  }, [activity]);
  const item = activity?.items[index];
  const activeOptionCount: 2 | 3 = activity?.type === 'SELECT_ONE' ? optionCount : 3;
  const outcome = item
    ? replayItem(item, { itemId: item.id, visited: true, activeMs: 0, events }, activeOptionCount)
    : undefined;
  const terminal = outcome ? isTerminal(outcome.outcome) : false;
  state.current = { index, terminal, paused };
  useEffect(() => {
    if (!activity || paused) return;
    if (finished || stopped) {
      document.querySelector<HTMLElement>('.centered-task h1')?.focus();
      return;
    }
    document.querySelector<HTMLElement>('.learner-instruction')?.focus();
  }, [activity, index, paused, finished, stopped]);
  useEffect(() => {
    if (paused || finished || stopped) return;
    if (terminal) {
      document.querySelector<HTMLElement>('.learning-advance button')?.focus();
    } else if (outcome?.demonstrated) {
      document.querySelector<HTMLElement>('button[data-example-done]')?.focus();
    }
  }, [terminal, outcome?.demonstrated, paused, finished, stopped]);
  const copy = learnerCopy(resolveLearnerLocale(activity?.locale));
  const previewPauseCopy: PauseGateCopy = {
    ...defaultPauseGateCopy,
    pauseTitle: 'Preview paused',
    continueLearning: 'Continue preview',
    stopBody: 'You can restart this preview or exit to the activity library.',
  };
  const exitHref =
    returnTo &&
    (/^\/teacher\/students\/[^/?]+(?:\/plan)?$/.test(returnTo) || returnTo === '/teacher/classroom')
      ? returnTo
      : '/teacher/activities';
  const announcedMuted = useMutedAnnouncement(sound, mutedCueSeq, copy.sound.mutedNotice);
  const answerCount = events.filter((e) => e.kind === 'ANSWER').length;
  let feedback = answerCount > 0 ? copy.attempt.tryAgain : '';
  if (terminal) {
    if (outcome?.outcome === 'skipped') feedback = 'Question skipped';
    else if (outcome?.demonstrated) feedback = copy.attempt.helpShowedOrder;
    else feedback = copy.stage.correct;
  }
  function switchLocale(nextLocale: 'en' | 'ms') {
    if (activityId === 'asas-komunikasi-ms' && nextLocale === 'en') return;
    setPreviewLocale(nextLocale);
    const params = new URLSearchParams(location.search);
    params.set('locale', nextLocale);
    history.replaceState(history.state, '', location.pathname + '?' + params.toString());
    reset(index);
  }
  function switchOptionCount(nextCount: 2 | 3) {
    if (activity?.type !== 'SELECT_ONE') return;
    setOptionCount(nextCount);
    const params = new URLSearchParams(location.search);
    params.set('options', String(nextCount));
    history.replaceState(history.state, '', location.pathname + '?' + params.toString());
    reset(index);
  }
  function add(
    event: Omit<DTO['SupportEvent'], 'seq'> | { kind: 'ANSWER'; answer: DTO['Answer'] },
  ) {
    if (state.current.terminal || state.current.paused) return;
    // Cancel pending playback before a possibly terminal input.
    if (event.kind !== 'REPLAY') stopAudio();
    setEvents((current) => [
      ...current,
      { ...event, seq: current.length + 1 } as DTO['EvidenceEvent'],
    ]);
  }
  function reset(next = 0) {
    stopAudio();
    setIndex(next);
    setEvents([]);
    setOrder([]);
    setSelected(undefined);
    setHelpStep(0);
    setMutedCueSeq(0);
    setPaused(false);
    setPausePanel('pause');
    setStopped(false);
    setError('');
    setFinished(false);
  }
  function handlePreviewHelp() {
    if (!item || !outcome || terminal || paused) return;
    const currentStep = resolveEffectiveHelpStep(
      item,
      outcome.hinted,
      outcome.demonstrated,
      helpStep,
    );
    if (item.type === 'SELECT_ONE') {
      if (currentStep === 0) {
        add({ kind: 'HINT_REVEALED' });
        setHelpStep(1);
        if (sound && !replaying.current) {
          void playAudio(item.instructionAudioUrl).catch(() => undefined);
        }
      } else if (currentStep === 1) {
        setHelpStep(2);
      }
      return;
    }
    if (currentStep === 0) {
      setHelpStep(1);
      if (sound) void replay();
    } else if (currentStep === 1) {
      add({ kind: 'DEMO_REVEALED' });
      setHelpStep(2);
    }
  }
  async function replay() {
    if (!item || replaying.current || terminal || paused) return;
    if (!sound) {
      setMutedCueSeq((current) => current + 1);
      return;
    }
    const startedIndex = index;
    replaying.current = true;
    try {
      await playAudio(item.instructionAudioUrl);
      if (
        !alive.current ||
        state.current.index !== startedIndex ||
        state.current.terminal ||
        state.current.paused
      )
        return;
      add({ kind: 'REPLAY' });
    } catch (e) {
      if (!alive.current || (e instanceof DOMException && e.name === 'AbortError')) return;
      setError('Sound could not play. You can continue with pictures and words.');
    } finally {
      replaying.current = false;
    }
  }
  return (
    <PageFrame className={`learner-main ${item?.type === 'ORDER_STEPS' ? 'ordering-attempt' : ''}`}>
      <div className="preview-toolbar" role="toolbar" aria-label="Teacher preview controls">
        {activity && (
          <>
            <div className="preview-display-menu" role="group" aria-label="Student view settings">
              {activityId !== 'asas-komunikasi-ms' && (
                <div className="preview-display-segment">
                  <span className="preview-display-label">Language</span>
                  <SegmentedToggle
                    size="compact"
                    ariaLabel="Preview language"
                    value={activity.locale === 'ms' ? 'ms' : 'en'}
                    options={[
                      { value: 'en', label: 'EN', ariaLabel: 'Preview in English (EN)' },
                      {
                        value: 'ms',
                        label: 'BM',
                        ariaLabel: 'Preview in Bahasa Melayu (BM)',
                      },
                    ]}
                    onChange={switchLocale}
                  />
                </div>
              )}
              {activityId !== 'asas-komunikasi-ms' && (
                <span className="preview-display-divider" aria-hidden="true" />
              )}
              <div className="preview-display-segment">
                <span className="preview-display-label">Choices</span>
                <SegmentedToggle
                  size="compact"
                  ariaLabel="Preview choices"
                  value={String(activeOptionCount) as '2' | '3'}
                  disabled={activity.type !== 'SELECT_ONE'}
                  title={
                    activity.type !== 'SELECT_ONE'
                      ? 'Put-in-order activities always show 3 step cards'
                      : undefined
                  }
                  options={[
                    { value: '2', label: '2', ariaLabel: 'Preview with 2 choices' },
                    { value: '3', label: '3', ariaLabel: 'Preview with 3 choices' },
                  ]}
                  onChange={(value) => switchOptionCount(value === '2' ? 2 : 3)}
                />
              </div>
            </div>
            <div className="actions preview-navigation">
              <Button
                variant="quiet"
                aria-label="Previous question"
                disabled={index === 0}
                onClick={() => reset(index - 1)}
              >
                Previous
              </Button>
              <select
                className="preview-question-select"
                aria-label="Preview question"
                value={index}
                onChange={(e) => reset(Number(e.target.value))}
              >
                {activity.items.map((entry, i) => (
                  <option key={entry.id} value={i}>
                    Question {i + 1} of {activity.itemCount}
                  </option>
                ))}
              </select>
              <Button
                variant="secondary"
                aria-label="Next question"
                disabled={index + 1 >= activity.itemCount}
                onClick={() => reset(index + 1)}
              >
                Next
              </Button>
              <Button variant="quiet" aria-label="Reset this question" onClick={() => reset(index)}>
                Reset
              </Button>
              <Button variant="quiet" aria-label="Restart preview" onClick={() => reset()}>
                Restart
              </Button>
            </div>
          </>
        )}
        <a className="button quiet preview-exit" href={exitHref}>
          Exit preview
        </a>
      </div>
      {result.loading && <p role="status">Loading preview…</p>}
      {result.error && (
        <section className="centered-task">
          <h1>Preview unavailable</h1>
          <Notice
            title="Preview unavailable"
            tone="danger"
            action={<Button onClick={result.reload}>Retry</Button>}
          >
            <ErrorDetails error={result.error} />
          </Notice>
        </section>
      )}
      {activity && item && !finished && !stopped && (
        <>
          <div className="learner-top">
            <div>
              <div className="activity-row-heading">
                <p className="learner-activity-title" lang={copy.lang}>
                  {activity.title}
                </p>
                <span
                  className="badge locale-badge"
                  aria-label={`Language: ${localeLabel(activity.locale)}`}
                >
                  {localeBadge(activity.locale)}
                </span>
              </div>
              <p className="muted">
                Question {index + 1} of {activity.itemCount} · {localeLabel(activity.locale)} ·{' '}
                {activity.type === 'SELECT_ONE' ? `${activeOptionCount} choices` : '3 steps'}
              </p>
            </div>
            <div className="learning-sound">
              <label className="sound-toggle sound-toggle--icon-only">
                <SpeakerWaveSvg
                  active={sound}
                  playing={sound && isPlaying}
                  mutedCueSeq={mutedCueSeq}
                  size={26}
                />
                <input
                  type="checkbox"
                  role="switch"
                  aria-label="Enable preview sound"
                  checked={sound}
                  onChange={(e) => {
                    setMutedCueSeq(0);
                    setSound(e.target.checked);
                    if (e.target.checked) primeAudioGesture();
                    else stopAudio();
                  }}
                />
                <span className="sr-only">Sound: {sound ? 'On' : 'Off'}</span>
              </label>
              <span
                className="sr-only"
                role="status"
                aria-live="polite"
                aria-atomic="true"
                lang={copy.lang}
                data-muted-cue-seq={!sound && mutedCueSeq > 0 ? mutedCueSeq : undefined}
              >
                {announcedMuted}
              </span>
            </div>
          </div>
          <div
            key={`${activity.locale}:${activeOptionCount}`}
            className="preview-stage-frame"
            lang={copy.lang}
          >
            <LearningStage
              item={item}
              itemIndex={index}
              displaySeed={`preview:${activity.id}:${activity.version}`}
              optionCount={activeOptionCount}
              selected={selected}
              order={order}
              hinted={outcome!.hinted}
              demonstrated={outcome!.demonstrated}
              helpStep={resolveEffectiveHelpStep(
                item,
                outcome!.hinted,
                outcome!.demonstrated,
                helpStep,
              )}
              terminal={terminal}
              locked={paused}
              feedback={feedback}
              feedbackSeq={answerCount}
              copy={copy.stage}
              sound={sound}
              isPlaying={sound && isPlaying}
              replayLabel={copy.supports.replay}
              onReplay={() => void replay()}
              onMutedReplay={() => setMutedCueSeq((current) => current + 1)}
              onChoose={(id) => {
                if (item.type === 'SELECT_ONE') {
                  setSelected(id);
                  add({ kind: 'ANSWER', answer: { type: 'SELECT_ONE', selectedChoiceId: id } });
                } else setOrder((current) => [...current, id]);
              }}
              onUndo={() => setOrder((current) => current.slice(0, -1))}
              onCheck={() =>
                add({ kind: 'ANSWER', answer: { type: 'ORDER_STEPS', orderedCardIds: order } })
              }
              onExampleDone={() => add({ kind: 'DEMO_COMPLETED' })}
            />
            {terminal && (
              <div className="learning-advance">
                <Button
                  learner
                  onClick={() => {
                    if (index + 1 < activity.itemCount) reset(index + 1);
                    else {
                      stopAudio();
                      setFinished(true);
                    }
                  }}
                >
                  {index + 1 < activity.itemCount ? 'Continue' : 'Finish preview'}
                </Button>
              </div>
            )}
            <LearningSupports
              helpStep={resolveEffectiveHelpStep(
                item,
                outcome!.hinted,
                outcome!.demonstrated,
                helpStep,
              )}
              disabled={terminal || paused}
              breakDisabled={paused}
              skipDisabled={terminal || paused}
              skipLabel={copy.attempt.skipQuestion}
              copy={copy.supports}
              onHelp={handlePreviewHelp}
              onBreak={() => {
                stopAudio();
                setPausePanel('pause');
                setPaused(true);
              }}
              onSkip={() => {
                add({ kind: 'SKIP' });
                if (index + 1 < activity.itemCount) reset(index + 1);
                else setFinished(true);
              }}
            />
          </div>
          {paused && (
            <PauseStopGate
              modal
              showAskTeacher={false}
              panel={pausePanel}
              disabled={false}
              online
              copy={previewPauseCopy}
              onPanel={setPausePanel}
              onContinue={() => setPaused(false)}
              onDismiss={() => setPaused(false)}
              onStop={() => {
                stopAudio();
                setPaused(false);
                setStopped(true);
              }}
            />
          )}
          {error && (
            <Notice title="Sound unavailable" tone="warning" live="alert">
              {error}
            </Notice>
          )}
        </>
      )}
      {stopped && (
        <div className="centered-task">
          <h1 tabIndex={-1}>Preview stopped</h1>
          <p>You can restart this preview or exit to the activity library.</p>
          <div className="actions">
            <Button onClick={() => reset()}>Restart preview</Button>
            <a className="button quiet" href={exitHref}>
              Exit preview
            </a>
          </div>
        </div>
      )}
      {finished && (
        <div className="centered-task">
          <h1 tabIndex={-1}>Preview finished</h1>
          <p>You have reached the end of this activity preview.</p>
          <Button onClick={() => reset()}>Restart preview</Button>
        </div>
      )}
    </PageFrame>
  );
}
