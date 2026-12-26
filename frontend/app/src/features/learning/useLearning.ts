import { useEffect, useRef, useState } from 'react';
import type { Activity, DTO } from '../../api/types';
import { allLocal, readLocal, saveDraft, type LocalContext } from '../../storage/database';
import { findStoppedSessionDraft } from './plan';
import { isTerminal, replayItem } from './evidence';
import {
  advanceDraft,
  appendEvent,
  freezeDraft,
  learningBudgetReached,
  LearningBudgetReached,
  MAX_ACTIVE_MS,
  skipDraft,
  type Draft,
  type EventInput,
} from './draft';
import { playAudio, primeAudioGesture, stopAudio } from '../../media/audio';
import { navigate } from '../../routes/navigation';
import { useNavigationGuard } from '../../routes/useNavigationGuard';
import { acquireLearningLock } from '../../storage/learning-lock';
import { consumeResumedAttempt, markResumedAttempt } from '../../storage/session-handover';
import { useSound } from './useSound';

export function markFreshAttempt(attemptId: string) {
  markResumedAttempt(attemptId);
}
export function useLearning(
  attemptId: string,
  local: LocalContext,
  onAskTeacher?: (reason: DTO['CreateHelpRequest']['reason']) => Promise<void>,
) {
  const sound = useSound(local);
  const [draft, setDraft] = useState<Draft>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [errorSeq, setErrorSeq] = useState(0);
  const [audioError, setAudioError] = useState('');
  const [teacherError, setTeacherError] = useState('');
  const [handoverBusy, setHandoverBusy] = useState(false);
  const [block, setBlock] = useState<'budget' | 'resource'>();
  const [resourceRevision, setResourceRevision] = useState(0);
  const [saved, setSaved] = useState(false);
  const candidate = useRef<Draft | undefined>(undefined);
  const current = useRef<Draft | undefined>(undefined);
  const writing = useRef(false);
  const leaving = useRef(false);
  const pauseRequested = useRef(false);
  const activeStart = useRef(performance.now());
  const alive = useRef(true);
  const replaying = useRef(false);
  const autoPlayedAttempt = useRef<string | undefined>(undefined);
  const reportError = (message: string) => {
    setError(message);
    setErrorSeq((seq) => seq + 1);
  };
  useNavigationGuard(
    () => !leaving.current && (writing.current || !!candidate.current),
    () =>
      reportError('This change is not confirmed locally. Keep this page open and retry saving.'),
  );
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!leaving.current && (writing.current || candidate.current)) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    addEventListener('beforeunload', onBeforeUnload);
    return () => removeEventListener('beforeunload', onBeforeUnload);
  }, []);
  const activity = local.bundle.activities.find((entry) => entry.id === draft?.envelope.activityId);
  const item = activity?.items[draft?.index ?? 0];
  const outcome =
    item && draft
      ? replayItem(item, draft.envelope.items[draft.index], local.bundle.settings.optionCount)
      : undefined;
  const terminal = outcome ? isTerminal(outcome.outcome) : false;
  function adopt(value: Draft) {
    current.current = value;
    if (alive.current) setDraft(value);
  }
  useEffect(() => {
    let active = true;
    alive.current = true;
    leaving.current = false;
    autoPlayedAttempt.current = undefined;
    void (async () => {
      await acquireLearningLock(local.info.contextId, 'learning', { lockScope: local.deviceId });
      if (!active) return;
      const [stored, allDrafts] = await Promise.all([
        readLocal<Draft>('draft:' + attemptId),
        allLocal<Draft>('draft:'),
      ]);
      if (!active) return;
      const stoppedDraft = findStoppedSessionDraft(local.info.contextId, allDrafts);
      if (stoppedDraft) {
        leaving.current = true;
        navigate('/learn/result/' + stoppedDraft.envelope.attemptId, true);
        return;
      }
      if (!stored || stored.envelope.contextId !== local.info.contextId)
        throw new Error('This practice is not available in this learning session.');
      if (stored.terminal) {
        leaving.current = true;
        navigate('/learn/result/' + stored.envelope.attemptId, true);
        return;
      }
      const fresh = consumeResumedAttempt(attemptId);
      const restored = { ...stored, paused: !fresh };
      await saveDraft(restored, local);
      if (active) {
        activeStart.current = performance.now();
        adopt(restored);
        setSaved(true);
        if (learningBudgetReached(restored) && !restored.terminal) setBlock('budget');
      }
    })().catch((e) => {
      if (active) reportError(e instanceof Error ? e.message : 'Practice unavailable.');
    });
    return () => {
      active = false;
      alive.current = false;
      stopAudio();
    };
  }, [attemptId, local.info.contextId]);
  useEffect(() => {
    if (
      !draft ||
      !item ||
      draft.index !== 0 ||
      draft.paused ||
      draft.terminal ||
      terminal ||
      block ||
      !sound.ready
    )
      return;
    if (autoPlayedAttempt.current === attemptId) return;
    autoPlayedAttempt.current = attemptId;
    if (!sound.enabled) return;
    void playAudio(item.instructionAudioUrl).catch(() => undefined);
  }, [attemptId, block, draft, item, sound.enabled, sound.ready, terminal]);
  const hideHandlerRef = useRef<() => void>(() => undefined);
  hideHandlerRef.current = () => {
    if (!document.hidden) return;
    stopAudio();
    pauseRequested.current = true;
    const value = current.current;
    if (!writing.current && !candidate.current && value && !value.paused && !value.terminal)
      void commit(withTime({ ...value, paused: true }));
  };
  useEffect(() => {
    const hide = () => hideHandlerRef.current();
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, []);
  function elapsed() {
    return Math.max(0, Math.round(performance.now() - activeStart.current));
  }
  function activeActivityFor(value: Draft) {
    return local.bundle.activities.find((entry) => entry.id === value.envelope.activityId);
  }
  function isItemTerminal(value: Draft, act?: Activity) {
    const currentActivity = act ?? activeActivityFor(value);
    const currentItem = currentActivity?.items[value.index];
    if (!currentItem) return false;
    return isTerminal(
      replayItem(currentItem, value.envelope.items[value.index], local.bundle.settings.optionCount)
        .outcome,
    );
  }
  function withTime(value: Draft) {
    const next = structuredClone(value);
    const currentValue = current.current;
    const currentActivity = activeActivityFor(value);
    if (!currentValue?.paused && currentActivity && !isItemTerminal(value, currentActivity)) {
      next.envelope.items[next.index].activeMs += Math.min(
        elapsed(),
        Math.max(0, MAX_ACTIVE_MS - next.envelope.activeMs),
      );
      next.envelope.activeMs = next.envelope.items.reduce((sum, row) => sum + row.activeMs, 0);
    }
    activeStart.current = performance.now();
    return next;
  }
  async function commit(value: Draft): Promise<boolean> {
    writing.current = true;
    candidate.current = value;
    setBusy(true);
    setSaved(false);
    setError('');
    let keepLocked = false;
    try {
      await saveDraft(value, local);
      let committed = value;
      if (pauseRequested.current && !value.paused && !value.terminal) {
        committed = { ...value, paused: true };
        candidate.current = committed;
        await saveDraft(committed, local);
      }
      candidate.current = undefined;
      if (!alive.current) return false;
      adopt(committed);
      setError('');
      setSaved(true);
      activeStart.current = performance.now();
      if (committed.terminal) {
        // Keep writing.current locked through unmount while allowing navigation to the saved result.
        keepLocked = true;
        leaving.current = true;
        navigate('/learn/result/' + committed.envelope.attemptId, true);
      }
      return true;
    } catch (e) {
      if (alive.current)
        reportError(e instanceof Error ? e.message : 'Not saved. Keep this page open and retry.');
      return false;
    } finally {
      if (!keepLocked) {
        writing.current = false;
        if (alive.current) setBusy(false);
      }
    }
  }
  function event(input: EventInput) {
    const value = current.current;
    const currentActivity = value ? activeActivityFor(value) : undefined;
    if (
      !value ||
      value.paused ||
      value.terminal ||
      !currentActivity ||
      writing.current ||
      candidate.current ||
      block
    )
      return;
    const start = performance.now();
    if (input.kind === 'SKIP') stopAudio();
    let next: Draft;
    try {
      next =
        input.kind === 'SKIP'
          ? skipDraft(value, currentActivity, local.bundle.settings, value.paused ? 0 : elapsed())
          : appendEvent(
              value,
              currentActivity,
              input,
              value.paused ? 0 : elapsed(),
              local.bundle.settings.optionCount,
            );
      activeStart.current = performance.now();
      if (!next.terminal && learningBudgetReached(next)) {
        next.paused = true;
        stopAudio();
        setBlock('budget');
      }
    } catch (error) {
      if (error instanceof LearningBudgetReached) {
        setBlock('budget');
        pause();
      } else {
        console.error(error);
        reportError(
          error instanceof Error ? error.message : 'That choice could not be recorded. Try again.',
        );
      }
      return;
    }
    // Feedback is immediate; saved status and navigation wait for the transaction.
    if (
      isTerminal(
        replayItem(
          currentActivity.items[next.index],
          next.envelope.items[next.index],
          local.bundle.settings.optionCount,
        ).outcome,
      )
    )
      stopAudio();
    // A Skip destination becomes visible only once its whole transaction succeeds.
    if (input.kind !== 'SKIP') adopt(next);
    requestAnimationFrame(() => {
      const metrics = window as unknown as { __PPDK_FEEDBACK__?: { engine: string; ms: number }[] };
      metrics.__PPDK_FEEDBACK__ ??= [];
      metrics.__PPDK_FEEDBACK__.push({
        engine: currentActivity.type,
        ms: performance.now() - start,
      });
    });
    void commit(next);
  }
  function choose(id: string) {
    const value = current.current;
    const currentActivity = value ? activeActivityFor(value) : undefined;
    const currentItem = currentActivity?.items[value?.index ?? 0];
    if (
      !value ||
      value.paused ||
      value.terminal ||
      !currentItem ||
      writing.current ||
      candidate.current ||
      block
    )
      return;
    if (currentItem.type === 'SELECT_ONE') {
      event({ kind: 'ANSWER', answer: { type: 'SELECT_ONE', selectedChoiceId: id } });
      return;
    }
    if (value.order.includes(id)) return;
    const next = withTime({ ...value, order: [...value.order, id] });
    adopt(next);
    void commit(next);
  }
  function pause() {
    stopAudio();
    pauseRequested.current = true;
    const value = current.current;
    if (value && !value.terminal && !writing.current && !candidate.current)
      void commit(withTime({ ...value, paused: true }));
  }
  function resume() {
    const value = current.current;
    if (!value || value.terminal || writing.current || candidate.current || block) return;
    if (sound.enabled) primeAudioGesture();
    pauseRequested.current = false;
    void commit({ ...value, paused: false });
  }
  function next() {
    stopAudio();
    const value = current.current;
    const currentActivity = value ? activeActivityFor(value) : undefined;
    if (
      value &&
      !value.terminal &&
      currentActivity &&
      !writing.current &&
      !candidate.current &&
      isItemTerminal(value, currentActivity)
    )
      void commit(
        value.index === currentActivity.items.length - 1
          ? freezeDraft(value, currentActivity, local.bundle.settings, 'FINISHED')
          : advanceDraft(value, currentActivity, local.bundle.settings.optionCount),
      );
  }
  function undo() {
    const value = current.current;
    if (value && !value.paused && !value.terminal && !writing.current && !candidate.current)
      void commit(withTime({ ...value, order: value.order.slice(0, -1) }));
  }
  function stop() {
    const value = current.current;
    const currentActivity = value ? activeActivityFor(value) : undefined;
    if (!value || value.terminal || !currentActivity || writing.current || candidate.current)
      return;
    stopAudio();
    const timed = withTime(value);
    const allTerminal = timed.envelope.items.every((entry, index) =>
      isTerminal(
        replayItem(currentActivity.items[index], entry, local.bundle.settings.optionCount).outcome,
      ),
    );
    void commit(
      freezeDraft(
        timed,
        currentActivity,
        local.bundle.settings,
        allTerminal ? 'FINISHED' : 'STOPPED',
      ),
    );
  }
  async function playCueAudio(audioUrl: string, itemIndex: number, emitReplay: boolean) {
    if (!sound.enabled || !sound.ready || replaying.current) return;
    replaying.current = true;
    try {
      await playAudio(audioUrl);
      const latest = current.current;
      if (
        !alive.current ||
        !latest ||
        latest.index !== itemIndex ||
        latest.paused ||
        latest.terminal
      )
        return;
      if (isItemTerminal(latest)) return;
      if (emitReplay) event({ kind: 'REPLAY' });
      setAudioError('');
    } catch (err) {
      if (alive.current && !(err instanceof DOMException && err.name === 'AbortError'))
        setAudioError('Sound could not play. Pictures and words are still available.');
    } finally {
      replaying.current = false;
    }
  }
  async function help() {
    const value = current.current;
    const currentActivity = value ? activeActivityFor(value) : undefined;
    const currentItem = currentActivity?.items[value?.index ?? 0];
    if (
      !value ||
      value.paused ||
      value.terminal ||
      !currentActivity ||
      !currentItem ||
      writing.current ||
      candidate.current ||
      block
    )
      return;
    const currentOutcome = replayItem(
      currentItem,
      value.envelope.items[value.index],
      local.bundle.settings.optionCount,
    );
    if (isTerminal(currentOutcome.outcome)) return;
    if (currentItem.type === 'SELECT_ONE') {
      if (!currentOutcome.hinted) {
        try {
          const hintedDraft = appendEvent(
            value,
            currentActivity,
            { kind: 'HINT_REVEALED' },
            value.paused ? 0 : elapsed(),
            local.bundle.settings.optionCount,
          );
          hintedDraft.helpStep = 1;
          activeStart.current = performance.now();
          adopt(hintedDraft);
          const ok = await commit(hintedDraft);
          if (ok) void playCueAudio(currentItem.instructionAudioUrl, hintedDraft.index, false);
        } catch (err) {
          if (err instanceof LearningBudgetReached) {
            setBlock('budget');
            pause();
          } else {
            reportError(err instanceof Error ? err.message : 'Help could not be recorded.');
          }
        }
        return;
      }
      if ((value.helpStep ?? 2) < 2) {
        const nextDraft = withTime({ ...value, helpStep: 2 });
        adopt(nextDraft);
        void commit(nextDraft);
      }
      return;
    }
    if (currentOutcome.demonstrated) return;
    if ((value.helpStep ?? 0) === 0) {
      const nextDraft = withTime({ ...value, helpStep: 1 });
      adopt(nextDraft);
      const ok = await commit(nextDraft);
      if (ok) void playCueAudio(currentItem.instructionAudioUrl, nextDraft.index, true);
      return;
    }
    try {
      const demoDraft = appendEvent(
        value,
        currentActivity,
        { kind: 'DEMO_REVEALED' },
        value.paused ? 0 : elapsed(),
        local.bundle.settings.optionCount,
      );
      demoDraft.helpStep = 2;
      activeStart.current = performance.now();
      adopt(demoDraft);
      void commit(demoDraft);
    } catch (err) {
      if (err instanceof LearningBudgetReached) {
        setBlock('budget');
        pause();
      } else {
        reportError(err instanceof Error ? err.message : 'Example could not be recorded.');
      }
    }
  }
  async function replay() {
    const value = current.current;
    const currentActivity = value ? activeActivityFor(value) : undefined;
    const currentItem = currentActivity?.items[value?.index ?? 0];
    if (
      !value ||
      !currentItem ||
      isItemTerminal(value, currentActivity) ||
      writing.current ||
      !!candidate.current ||
      value.paused ||
      value.terminal ||
      replaying.current ||
      block
    )
      return;
    if (!sound.enabled) {
      sound.remindMuted();
      return;
    }
    if (!sound.ready) {
      return;
    }
    const index = value.index;
    replaying.current = true;
    try {
      await playAudio(currentItem.instructionAudioUrl);
      const latest = current.current;
      if (!alive.current || !latest || latest.index !== index || latest.paused || latest.terminal)
        return;
      if (isItemTerminal(latest, currentActivity)) return;
      event({ kind: 'REPLAY' });
      setAudioError('');
    } catch (error) {
      if (alive.current && !(error instanceof DOMException && error.name === 'AbortError'))
        setAudioError('Sound could not play. Pictures and words are still available.');
    } finally {
      replaying.current = false;
    }
  }
  return {
    draft,
    activity: activity as Activity | undefined,
    item,
    outcome,
    terminal,
    busy: busy || handoverBusy,
    error,
    errorSeq,
    audioError,
    teacherError,
    saved,
    block,
    resourceRevision,
    resourceFailure: () => {
      setBlock('resource');
      pause();
    },
    retryResources: async () => {
      try {
        const { prepareResources } = await import('../../storage/resources');
        await prepareResources(local.bundle, () => undefined);
        if (alive.current) {
          setResourceRevision((value) => value + 1);
          setBlock(undefined);
        }
      } catch {
        if (alive.current) setBlock('resource');
      }
    },
    choose,
    event,
    help,
    pause,
    resume,
    next,
    undo,
    stop,
    replay,
    sound,
    teacher: async () => {
      const value = current.current;
      if (!value || writing.current || candidate.current) return;
      setHandoverBusy(true);
      setTeacherError('');
      stopAudio();
      pauseRequested.current = true;
      if (await commit(withTime({ ...value, paused: true }))) {
        writing.current = true;
        try {
          if (onAskTeacher) {
            await onAskTeacher('attempt_pause');
          }
        } catch (e) {
          if (alive.current)
            setTeacherError(
              e instanceof Error ? e.message : 'Ask teacher could not send. Try again.',
            );
        } finally {
          writing.current = false;
        }
      }
      if (alive.current) setHandoverBusy(false);
    },
    retry: () => {
      if (candidate.current && !writing.current) void commit(candidate.current);
    },
  };
}
