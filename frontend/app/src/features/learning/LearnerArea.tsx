import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageFrame } from '../../components/PageFrame';
import type {
  ClassroomEvent,
  DTO,
  HelpRequest,
  KioskSession,
  Session,
  SessionSink,
} from '../../api/types';
import { api, ApiError } from '../../api/client';
import { ApiResponseError } from '../../api/errors';
import { subscribeClassroomStream } from '../../api/sse';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { Notice } from '../../components/ui';
import {
  allLocal,
  probeStorage,
  readLocal,
  saveLocal,
  type LocalContext,
} from '../../storage/database';
import type { Draft } from './draft';
import { findStoppedSessionDraft } from './plan';
import { acquireLearningLock, releaseLearningLock } from '../../storage/learning-lock';
import { prepareResources } from '../../storage/resources';
import { prepareUiAssets } from '../../storage/ui-assets';
import {
  markResumedAttempt,
  settleContextDrafts,
  settleSupersededKioskContexts,
} from '../../storage/session-handover';
import { syncQueue } from '../../storage/sync';
import { stopAudio } from '../../media/audio';
import { navigate } from '../../routes/navigation';
import { useOnline } from '../../routes/useOnline';
import { resolveBundleLocale } from './learner-copy';
import { LearnerPlan } from './LearnerPlan';
import { LearningAttempt } from './LearningAttempt';
import { LearningResult, SessionStoppedFallbackView } from './LearningResult';
import { PairDevice } from './PairDevice';
import { KioskAskTeacherCard, KioskCornerBadge, KioskStandby } from './KioskChrome';
import {
  useInteractionClock,
  useKioskTelemetry,
  type TelemetrySnapshotInput,
} from './useKioskTelemetry';

const STALE_CLEAR_CODES = new Set([
  'CONTEXT_STALE',
  'STUDENT_ARCHIVED',
  'ACTIVE_CONTEXT_EXISTS',
  'CONTEXT_CLOSED',
  'RESOURCE_NOT_FOUND',
]);

export class ServerSessionStateError extends Error {
  constructor(
    message: string,
    public code?: string,
  ) {
    super(message);
    this.name = 'ServerSessionStateError';
  }
}

function isUnreachableBackendError(error: unknown) {
  if (error instanceof ServerSessionStateError) return false;
  if (error instanceof ApiResponseError) return false;
  if (error instanceof ApiError) return error.status >= 500;
  if (error instanceof Error && /transport|controller/i.test(error.message)) return false;
  return true;
}

function validateBundle(
  stored: LocalContext,
  contextId: string,
  ErrorType: new (message: string) => Error = Error,
) {
  if (
    stored.info.contextId !== contextId ||
    stored.bundle.contextId !== contextId ||
    stored.info.bundleDigest !== stored.bundle.bundleDigest ||
    stored.info.studentId !== stored.bundle.student.id ||
    stored.info.ownerTeacherId !== stored.bundle.student.ownerTeacherId ||
    stored.info.planRevisionId !== stored.bundle.planRevisionId ||
    !Array.isArray(stored.bundle.activities) ||
    stored.bundle.activities.length < 1 ||
    stored.bundle.activities.length > 3
  )
    throw new ErrorType('This learning session is incomplete. Ask your teacher to re-send it.');
}

/**
 * Loads, downloads/verifies media assets, and (if PREPARED) activates a dispatched Kiosk
 * LearningContext in IndexedDB. When offline, reuses the verified cached LocalContext snapshot.
 */
export async function loadLearnerContext(
  contextId: string,
  options?: {
    deviceId?: string;
    onProgress?: (done: number, total: number) => void;
  },
): Promise<LocalContext> {
  let stored = await readLocal<LocalContext>('context:' + contextId);
  if (stored && stored.ready && stored.info && stored.bundle && stored.info.status === 'ACTIVE') {
    validateBundle(stored, contextId);
    if (navigator.onLine) {
      try {
        const identity = await api.session();
        if (identity.mode !== 'KIOSK' || identity.contextId !== contextId) {
          throw new ServerSessionStateError(
            'This tablet assignment has changed.',
            identity.mode === 'ANONYMOUS' ? 'UNPAIRED' : 'ASSIGNMENT_CHANGED',
          );
        }
        const info = await api.context(contextId);
        if (info.contextId !== contextId || info.status !== 'ACTIVE') {
          throw new ServerSessionStateError(
            'This learning session is no longer active.',
            'CONTEXT_CLOSED',
          );
        }
        const bundle = await api.bundle(contextId);
        const refreshed: LocalContext = {
          ...stored,
          info,
          bundle,
          deviceId: options?.deviceId ?? stored.deviceId ?? identity.deviceId,
        };
        validateBundle(refreshed, contextId, ServerSessionStateError);
        if (
          info.ownerTeacherId !== stored.info.ownerTeacherId ||
          info.studentId !== stored.info.studentId
        ) {
          throw new ServerSessionStateError(
            'This saved learning session needs an adult to check its identity.',
            'IDENTITY_MISMATCH',
          );
        }
        if (
          info.bundleDigest !== stored.info.bundleDigest ||
          refreshed.deviceId !== stored.deviceId
        ) {
          await saveLocal('context:' + contextId, refreshed);
          stored = refreshed;
        }
      } catch (error) {
        if (!isUnreachableBackendError(error)) throw error;
        console.warn('Continuing with verified local snapshot while server is unreachable:', error);
      }
    }
    await acquireLearningLock(stored.info.contextId, 'learning', {
      lockScope: stored.deviceId ?? options?.deviceId,
    });
    await prepareResources(stored.bundle, options?.onProgress ?? (() => undefined));
    await prepareUiAssets({ essentialOnly: true });
    return stored;
  }

  // Fresh remote dispatch (PREPARED or first load on this tablet) requires online hydration & activation.
  if (!navigator.onLine) {
    throw new Error('Connect to classroom Wi-Fi so this tablet can download your activities.');
  }

  const identity = await api.session();
  if (identity.mode !== 'KIOSK') {
    throw new ServerSessionStateError('This tablet is no longer paired.', 'UNPAIRED');
  }
  if (identity.contextId !== contextId) {
    throw new ServerSessionStateError('This tablet assignment has changed.', 'ASSIGNMENT_CHANGED');
  }

  const [info, bundle] = await Promise.all([api.context(contextId), api.bundle(contextId)]);
  const candidate: LocalContext = {
    info,
    bundle,
    deviceId: options?.deviceId ?? identity.deviceId,
    ready: false,
  };
  validateBundle(candidate, contextId, ServerSessionStateError);

  if (info.status === 'CLOSED') {
    throw new ServerSessionStateError(
      'This learning session has already closed.',
      'CONTEXT_CLOSED',
    );
  }

  await acquireLearningLock(contextId, 'learning', { lockScope: candidate.deviceId });
  try {
    await prepareResources(bundle, options?.onProgress ?? (() => undefined));
    await prepareUiAssets({ essentialOnly: true });
    await probeStorage();

    let activeInfo = info;
    if (info.status === 'PREPARED') {
      try {
        const receipt = await api.activateKioskContext(contextId, bundle.bundleDigest);
        activeInfo = {
          ...info,
          status: 'ACTIVE',
          activatedAt: receipt.activatedAt,
        };
      } catch (err) {
        if (
          err instanceof ApiError &&
          (err.status === 404 || (err.status === 409 && STALE_CLEAR_CODES.has(err.problem.code)))
        ) {
          throw new ServerSessionStateError(err.problem.detail, err.problem.code);
        }
        throw err;
      }
    }

    const activated: LocalContext = {
      info: activeInfo,
      bundle,
      deviceId: options?.deviceId ?? identity.deviceId,
      ready: true,
    };
    await saveLocal('context:' + contextId, activated);
    return activated;
  } catch (error) {
    releaseLearningLock('learning');
    throw error;
  }
}

export default function LearnerArea({
  session,
  path,
  onSession,
}: {
  session: Session;
  path: string;
  onSession: SessionSink;
}) {
  const pathname = path.split('?')[0];
  if (pathname === '/pair' || session.mode !== 'KIOSK') {
    return <PairDevice session={session} onSession={onSession} />;
  }
  return <KioskLearnerWorkspace session={session} path={path} onSession={onSession} />;
}

function KioskLearnerWorkspace({
  session,
  path,
  onSession,
}: {
  session: KioskSession;
  path: string;
  onSession: SessionSink;
}) {
  const online = useOnline();
  const [deviceLabel, setDeviceLabel] = useState(session.deviceLabel);
  const [activeContextId, setActiveContextId] = useState<string | null>(session.contextId ?? null);
  const [releaseRequested, setReleaseRequested] = useState(false);
  const [helpRequest, setHelpRequest] = useState<HelpRequest | null>(null);
  const [helpBusy, setHelpBusy] = useState(false);
  const [helpError, setHelpError] = useState('');
  const [standbyNotice, setStandbyNotice] = useState('');
  const [localState, setLocalState] = useState<{
    contextId: string | null;
    loading: boolean;
    progress?: { done: number; total: number };
    data?: LocalContext;
    error?: Error;
  }>({ contextId: session.contextId ?? null, loading: Boolean(session.contextId) });
  const [childTelemetry, setChildTelemetry] = useState<TelemetrySnapshotInput>();
  const [stoppedAttemptId, setStoppedAttemptId] = useState<string | null>(null);

  const sessionRef = useRef(session);
  sessionRef.current = session;
  const localDataRef = useRef<LocalContext | undefined>(undefined);
  localDataRef.current = localState.data;
  const releasingRef = useRef(false);
  const loadGenRef = useRef(0);
  const lastChildTelemetryKeyRef = useRef('');

  const { lastMsRef, touchInteraction } = useInteractionClock(activeContextId);

  useEffect(() => {
    setDeviceLabel(session.deviceLabel);
  }, [session.deviceLabel]);

  const handleUnpaired = useCallback(async () => {
    stopAudio();
    const currentLocal = localDataRef.current;
    if (currentLocal) {
      await settleContextDrafts(currentLocal).catch(() => undefined);
    }
    await settleSupersededKioskContexts(sessionRef.current.ownerTeacherId, null).catch(
      () => undefined,
    );
    releaseLearningLock('learning');
    await onSession({ mode: 'ANONYMOUS' });
    navigate('/pair', true);
  }, [onSession]);

  const applyKioskState = useCallback(
    async (state: DTO['KioskStateResponse']) => {
      setDeviceLabel(state.deviceLabel);
      setActiveContextId(state.contextId ?? null);
      setReleaseRequested(state.releaseRequested);
      setHelpRequest(
        state.activeHelpRequest && state.activeHelpRequest.status !== 'RESOLVED'
          ? state.activeHelpRequest
          : null,
      );

      const currentSession = sessionRef.current;
      if (
        currentSession.contextId !== (state.contextId ?? null) ||
        currentSession.deviceLabel !== state.deviceLabel
      ) {
        await onSession({
          ...currentSession,
          deviceLabel: state.deviceLabel,
          contextId: state.contextId ?? null,
        });
      }
    },
    [onSession],
  );

  const resyncKioskState = useCallback(async () => {
    if (!navigator.onLine) return;
    try {
      const state = await api.kioskState();
      await applyKioskState(state);
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        await handleUnpaired();
      }
    }
  }, [applyKioskState, handleUnpaired]);

  // Initial state hydration & SSE / 5s polling subscription
  useEffect(() => {
    void resyncKioskState();

    const handleStreamEvent = (event: ClassroomEvent) => {
      if (event.eventType === 'device_unpaired') {
        void handleUnpaired();
        return;
      }
      if (event.kioskState) {
        void applyKioskState(event.kioskState);
        return;
      }
      if (
        event.eventType === 'help_requested' ||
        event.eventType === 'help_acknowledged' ||
        event.eventType === 'help_updated'
      ) {
        if (event.helpRequest) {
          setHelpRequest(event.helpRequest.status === 'RESOLVED' ? null : event.helpRequest);
        } else {
          void resyncKioskState();
        }
        return;
      }
      if (event.eventType === 'help_resolved') {
        setHelpRequest(null);
        return;
      }
      if (event.eventType === 'release_requested') {
        setReleaseRequested(true);
        return;
      }
      if (event.eventType === 'assignment_cancelled' || event.eventType === 'device_released') {
        setReleaseRequested(false);
        setHelpRequest(null);
        setActiveContextId(null);
        void resyncKioskState();
        return;
      }
      if (event.eventType === 'assignment_ready' || event.eventType === 'device_updated') {
        void resyncKioskState();
      }
    };

    return subscribeClassroomStream({
      url: '/api/v1/kiosk/events',
      expectedMode: 'KIOSK',
      ownerTeacherId: session.ownerTeacherId,
      classroomDeviceId: session.classroomDeviceId,
      onEvent: handleStreamEvent,
      onResync: resyncKioskState,
      onAuthRevoked: () => {
        void handleUnpaired();
      },
    });
  }, [
    applyKioskState,
    handleUnpaired,
    resyncKioskState,
    session.classroomDeviceId,
    session.ownerTeacherId,
  ]);

  // Two-phase Graceful Release (ADR-0003 D7): freeze/flush drafts -> release-ack -> Standby
  useEffect(() => {
    if (!releaseRequested || releasingRef.current || !online) return;
    releasingRef.current = true;
    void (async () => {
      try {
        stopAudio();
        if (localDataRef.current) {
          await settleContextDrafts(localDataRef.current).catch(() => undefined);
        }
        await settleSupersededKioskContexts(sessionRef.current.ownerTeacherId, null).catch(
          () => undefined,
        );
        await syncQueue(sessionRef.current).catch(() => undefined);
        const ackState = await api.acknowledgeKioskRelease();
        releaseLearningLock('learning');
        lastChildTelemetryKeyRef.current = '';
        setChildTelemetry(undefined);
        setHelpRequest(null);
        setLocalState({ contextId: null, loading: false });
        await applyKioskState(ackState);
        if (location.pathname !== '/learn') {
          navigate('/learn', true);
        }
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          await handleUnpaired();
        } else {
          await resyncKioskState();
        }
      } finally {
        releasingRef.current = false;
      }
    })();
  }, [applyKioskState, handleUnpaired, online, releaseRequested, resyncKioskState]);

  // Context loading, rotation settlement (BR-41), and BR-38 stale auto-clear handling
  const loadActiveContext = useCallback(
    (targetContextId: string | null) => {
      const generation = ++loadGenRef.current;
      if (!targetContextId) {
        stopAudio();
        lastChildTelemetryKeyRef.current = '';
        setChildTelemetry(undefined);
        setHelpRequest(null);
        setLocalState({ contextId: null, loading: false });
        void settleSupersededKioskContexts(sessionRef.current.ownerTeacherId, null)
          .then((settled) => {
            if (settled.length > 0 && navigator.onLine) {
              void syncQueue(sessionRef.current);
            }
          })
          .catch(() => undefined);
        releaseLearningLock('learning');
        if (typeof location !== 'undefined' && location.pathname !== '/learn') {
          navigate('/learn', true);
        }
        return;
      }

      setStandbyNotice('');
      setLocalState({ contextId: targetContextId, loading: true });

      void (async () => {
        const settled = await settleSupersededKioskContexts(
          sessionRef.current.ownerTeacherId,
          targetContextId,
        );
        if (settled.length > 0 && navigator.onLine) {
          void syncQueue(sessionRef.current).catch(() => undefined);
        }
        releaseLearningLock('learning');

        const loaded = await loadLearnerContext(targetContextId, {
          deviceId: sessionRef.current.deviceId,
          onProgress: (done, total) => {
            if (loadGenRef.current === generation) {
              setLocalState((prev) => ({
                ...prev,
                progress: { done, total },
              }));
            }
          },
        });
        if (loadGenRef.current !== generation) return;
        setLocalState({
          contextId: targetContextId,
          loading: false,
          data: loaded,
        });
      })().catch((err) => {
        if (loadGenRef.current !== generation) return;
        if (err instanceof ApiError && err.status === 401) {
          void handleUnpaired();
          return;
        }
        if (err instanceof ServerSessionStateError) {
          if (err.code === 'UNPAIRED') {
            void handleUnpaired();
            return;
          }
          if (err.code && (STALE_CLEAR_CODES.has(err.code) || err.code === 'ASSIGNMENT_CHANGED')) {
            releaseLearningLock('learning');
            setStandbyNotice(
              'The previous activity dispatch was updated by your teacher. Waiting for the latest activities.',
            );
            setActiveContextId(null);
            setLocalState({ contextId: null, loading: false });
            if (typeof location !== 'undefined' && location.pathname !== '/learn') {
              navigate('/learn', true);
            }
            void resyncKioskState();
            return;
          }
        }
        setLocalState({
          contextId: targetContextId,
          loading: false,
          error: err instanceof Error ? err : new Error('Activities could not be prepared.'),
        });
      });
    },
    [handleUnpaired, resyncKioskState],
  );

  useEffect(() => {
    loadActiveContext(activeContextId);
  }, [activeContextId, loadActiveContext]);

  // Hard session-stop lock: track any terminal STOPPED draft in the active context across storage commits & back/refresh
  useEffect(() => {
    if (!activeContextId) {
      setStoppedAttemptId(null);
      return;
    }
    let alive = true;
    const scanStopped = () => {
      void allLocal<Draft>('draft:')
        .then((drafts) => {
          if (!alive) return;
          const stopped = findStoppedSessionDraft(activeContextId, drafts);
          setStoppedAttemptId(stopped ? stopped.envelope.attemptId : null);
        })
        .catch(() => undefined);
    };
    scanStopped();
    const onStorage = (event: Event) => {
      const keys = (event as CustomEvent<unknown>).detail;
      if (
        Array.isArray(keys) &&
        keys.some((k) => typeof k === 'string' && k.startsWith('draft:'))
      ) {
        scanStopped();
      }
    };
    addEventListener('ppdk-storage', onStorage);
    return () => {
      alive = false;
      removeEventListener('ppdk-storage', onStorage);
    };
  }, [activeContextId]);

  useEffect(
    () => () => {
      releaseLearningLock('learning');
    },
    [],
  );

  const handleChildTelemetry = useCallback(
    (next: TelemetrySnapshotInput) => {
      const serialized = JSON.stringify(next);
      if (serialized === lastChildTelemetryKeyRef.current) return;
      lastChildTelemetryKeyRef.current = serialized;
      touchInteraction();
      setChildTelemetry(next);
    },
    [touchInteraction],
  );

  const askTeacher = useCallback(
    async (reason: DTO['CreateHelpRequest']['reason'] = 'learner_button') => {
      if (helpBusy) return;
      touchInteraction();
      stopAudio();
      setHelpBusy(true);
      setHelpError('');
      try {
        const created = await api.requestKioskHelp({ reason });
        setHelpRequest(created);
      } catch (e) {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
          await handleUnpaired();
          return;
        }
        const message =
          e instanceof Error ? e.message : 'Your teacher could not be notified yet. Try again.';
        setHelpError(message);
        throw e instanceof Error ? e : new Error(message);
      } finally {
        setHelpBusy(false);
      }
    },
    [handleUnpaired, helpBusy, touchInteraction],
  );

  const notifySessionStopped = useCallback(async (): Promise<HelpRequest | null> => {
    touchInteraction();
    try {
      const created = await api.requestKioskHelp({ reason: 'session_stopped' });
      setHelpRequest(created);
      return created;
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        await handleUnpaired();
        return null;
      }
      throw e;
    }
  }, [handleUnpaired, touchInteraction]);

  const notifySessionAllDone = useCallback(async (): Promise<HelpRequest | null> => {
    touchInteraction();
    try {
      const created = await api.requestKioskHelp({ reason: 'all_ended' });
      setHelpRequest(created);
      return created;
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        await handleUnpaired();
        return null;
      }
      throw e;
    }
  }, [handleUnpaired, touchInteraction]);

  const triggerSyncNow = useCallback(() => {
    if (!navigator.onLine) return;
    void syncQueue(sessionRef.current).catch(() => undefined);
  }, []);

  const cancelAskTeacher = useCallback(async () => {
    if (helpBusy) return;
    touchInteraction();
    setHelpBusy(true);
    setHelpError('');
    const currentAttemptMatch = path.match(/^\/learn\/attempt\/([^/?]+)/);
    const resumedStamp = new Date().toISOString();
    try {
      if (navigator.onLine) {
        await api.cancelKioskHelp();
      }
      if (currentAttemptMatch) {
        markResumedAttempt(currentAttemptMatch[1]);
      }
      setHelpRequest((prev) =>
        prev ? { ...prev, studentResumedAt: prev.studentResumedAt ?? resumedStamp } : null,
      );
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        await handleUnpaired();
        return;
      }
      // Never trap a child on the waiting card if Wi-Fi blips while tapping Continue learning.
      if (currentAttemptMatch) {
        markResumedAttempt(currentAttemptMatch[1]);
      }
      setHelpRequest((prev) =>
        prev ? { ...prev, studentResumedAt: prev.studentResumedAt ?? resumedStamp } : null,
      );
    } finally {
      setHelpBusy(false);
    }
  }, [handleUnpaired, helpBusy, path, touchInteraction]);

  const isAskTeacherOverlayOpen = Boolean(
    helpRequest &&
    helpRequest.status !== 'RESOLVED' &&
    !helpRequest.studentResumedAt &&
    helpRequest.reason !== 'session_stopped' &&
    helpRequest.reason !== 'all_ended',
  );

  const isServerSessionStopped = Boolean(
    activeContextId &&
    helpRequest &&
    helpRequest.status !== 'RESOLVED' &&
    helpRequest.reason === 'session_stopped' &&
    (!helpRequest.contextId || helpRequest.contextId === activeContextId),
  );
  const isSessionStopped = Boolean(stoppedAttemptId) || isServerSessionStopped;

  // Normalize URL back to the stopped result if browser history or manual navigation tries to re-enter /learn or /learn/attempt/*
  useEffect(() => {
    if (!localState.data || releaseRequested || !stoppedAttemptId) return;
    const expectedPath = '/learn/result/' + stoppedAttemptId;
    if (path.split('?')[0] !== expectedPath) {
      navigate(expectedPath, true);
    }
  }, [localState.data, path, releaseRequested, stoppedAttemptId]);

  const effectiveTelemetry = useMemo<TelemetrySnapshotInput>(() => {
    if (!activeContextId) {
      return {
        screen: isAskTeacherOverlayOpen ? 'ASKING_TEACHER' : 'STANDBY',
        contextId: null,
        activityId: null,
        activityVersion: null,
        attemptId: null,
        itemIndex: null,
        itemCount: null,
        displaySeed: null,
        stage: null,
        planActivityStates: null,
        resultSummary: null,
      };
    }
    if (localState.loading || !localState.data) {
      return {
        screen: isAskTeacherOverlayOpen ? 'ASKING_TEACHER' : 'PREPARING',
        contextId: activeContextId,
        activityId: null,
        activityVersion: null,
        attemptId: null,
        itemIndex: null,
        itemCount: null,
        displaySeed: null,
        stage: null,
        planActivityStates: null,
        resultSummary: null,
      };
    }
    const base: TelemetrySnapshotInput =
      childTelemetry && childTelemetry.contextId === activeContextId
        ? childTelemetry
        : {
            screen: 'PLAN',
            contextId: activeContextId,
            activityId: null,
            activityVersion: null,
            attemptId: null,
            itemIndex: null,
            itemCount: null,
            displaySeed: null,
            stage: null,
            planActivityStates: null,
            resultSummary: null,
          };
    if (isAskTeacherOverlayOpen) {
      return {
        ...base,
        screen: 'ASKING_TEACHER',
      };
    }
    return base;
  }, [
    activeContextId,
    childTelemetry,
    isAskTeacherOverlayOpen,
    localState.data,
    localState.loading,
  ]);

  useKioskTelemetry({
    enabled: true,
    snapshot: effectiveTelemetry,
    lastInteractionMsRef: lastMsRef,
    onSyncMismatch: (status) => {
      if (status === 401) void handleUnpaired();
      else void resyncKioskState();
    },
  });

  const cornerChrome = (
    <KioskCornerBadge
      session={{ ...session, deviceLabel, contextId: activeContextId }}
      online={online}
      onSession={onSession}
      onBeforeUnpair={async () => {
        if (localDataRef.current) {
          await settleContextDrafts(localDataRef.current).catch(() => undefined);
        }
        await settleSupersededKioskContexts(session.ownerTeacherId, null).catch(() => undefined);
      }}
    />
  );

  const activeLocale = resolveBundleLocale(localState.data?.bundle);

  if (isAskTeacherOverlayOpen && helpRequest) {
    return (
      <PageFrame className="learner-main" lang={activeLocale === 'ms' ? 'ms' : undefined}>
        {cornerChrome}
        <KioskAskTeacherCard
          helpRequest={helpRequest}
          studentAlias={localState.data?.bundle.student.alias ?? helpRequest.studentAlias}
          locale={activeLocale}
          busy={helpBusy}
          onContinueLearning={() => void cancelAskTeacher()}
        />
      </PageFrame>
    );
  }

  if (!activeContextId) {
    return (
      <PageFrame className="learner-main">
        {cornerChrome}
        <KioskStandby deviceLabel={deviceLabel} online={online} notice={standbyNotice} />
      </PageFrame>
    );
  }

  if (localState.loading) {
    const progressText =
      localState.progress && localState.progress.total > 0
        ? ` (${localState.progress.done} of ${localState.progress.total} ready)`
        : '';
    return (
      <PageFrame className="learner-main">
        {cornerChrome}
        <section className="centered-task kiosk-standby-card panel">
          <Icon name="sync" size={72} />
          <h1>Downloading activities…</h1>
          <p role="status">
            Getting pictures and sound ready on {deviceLabel}
            {progressText}…
          </p>
        </section>
      </PageFrame>
    );
  }

  if (localState.error || !localState.data) {
    return (
      <PageFrame className="learner-main">
        {cornerChrome}
        <section className="centered-task learner-recovery panel">
          <Icon name="device" size={64} />
          <h1>Ask your teacher for help</h1>
          <p role="alert">{localState.error?.message ?? 'Activities could not open yet.'}</p>
          <Button learner onClick={() => loadActiveContext(activeContextId)}>
            Check again
          </Button>
          <Button
            learner
            variant="secondary"
            disabled={helpBusy || !online}
            onClick={() => void askTeacher('recovery').catch(() => undefined)}
          >
            Ask teacher
          </Button>
          {helpError && (
            <Notice title="Could not notify teacher" tone="warning" live="alert">
              {helpError}
            </Notice>
          )}
        </section>
      </PageFrame>
    );
  }

  if (isSessionStopped && !releaseRequested) {
    if (stoppedAttemptId) {
      return (
        <LearningResult
          key={stoppedAttemptId}
          attemptId={stoppedAttemptId}
          local={localState.data}
          topChrome={cornerChrome}
          activeHelpRequest={helpRequest}
          releaseRequested={releaseRequested}
          onAskTeacher={askTeacher}
          onNotifySessionStopped={notifySessionStopped}
          onNotifySessionDone={notifySessionAllDone}
          onSyncNow={triggerSyncNow}
          onTelemetry={handleChildTelemetry}
        />
      );
    }
    return (
      <SessionStoppedFallbackView
        local={localState.data}
        topChrome={cornerChrome}
        activeHelpRequest={helpRequest}
        releaseRequested={releaseRequested}
        onTelemetry={handleChildTelemetry}
      />
    );
  }

  const attemptMatch = path.match(/^\/learn\/attempt\/([^/?]+)/);
  const resultMatch = path.match(/^\/learn\/result\/([^/?]+)/);

  if (attemptMatch) {
    return (
      <LearningAttempt
        key={attemptMatch[1]}
        attemptId={attemptMatch[1]}
        local={localState.data}
        topChrome={cornerChrome}
        onAskTeacher={askTeacher}
        onTelemetry={handleChildTelemetry}
      />
    );
  }
  if (resultMatch) {
    return (
      <LearningResult
        key={resultMatch[1]}
        attemptId={resultMatch[1]}
        local={localState.data}
        topChrome={cornerChrome}
        activeHelpRequest={helpRequest}
        releaseRequested={releaseRequested}
        onAskTeacher={askTeacher}
        onNotifySessionStopped={notifySessionStopped}
        onNotifySessionDone={notifySessionAllDone}
        onSyncNow={triggerSyncNow}
        onTelemetry={handleChildTelemetry}
      />
    );
  }
  return (
    <LearnerPlan
      local={localState.data}
      topChrome={cornerChrome}
      activeHelpRequest={helpRequest}
      onAskTeacher={askTeacher}
      onNotifySessionDone={notifySessionAllDone}
      onTelemetry={handleChildTelemetry}
    />
  );
}
