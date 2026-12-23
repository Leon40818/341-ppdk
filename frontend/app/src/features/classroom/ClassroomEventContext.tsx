import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api, ApiError } from '../../api/client';
import { subscribeClassroomStream, type RealtimeTransportMode } from '../../api/sse';
import type { ClassroomDevice, ClassroomEvent, HelpRequest, SessionSink } from '../../api/types';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { navigate } from '../../routes/navigation';

export type IdleThresholdSec = 60 | 90 | 120 | null;

const IDLE_STORAGE_KEY = 'ppdk.classroom.idleThresholdSec';
const KEEPALIVE_INTERVAL_MS = 10 * 60 * 1000;

export function readStoredIdleThreshold(): IdleThresholdSec {
  try {
    const raw = sessionStorage.getItem(IDLE_STORAGE_KEY);
    if (raw === 'off') return null;
    if (raw === '60') return 60;
    if (raw === '90') return 90;
    if (raw === '120') return 120;
  } catch {
    // Ignore storage access restriction
  }
  return 90;
}

export function writeStoredIdleThreshold(value: IdleThresholdSec) {
  try {
    sessionStorage.setItem(IDLE_STORAGE_KEY, value === null ? 'off' : String(value));
  } catch {
    // Ignore storage access restriction
  }
}

/**
 * Pure helper computing Idle / Stuck alert state for a paired tablet.
 * Explicitly excludes voluntary BREAK, RESULT, STANDBY, PREPARING, ASKING_TEACHER, and offline tablets.
 */
export function computeDeviceIdleStatus(
  device: Pick<ClassroomDevice, 'online' | 'currentContext' | 'liveState'>,
  thresholdSec: IdleThresholdSec,
  nowServerMs: number,
): { isIdle: boolean; idleSeconds: number } {
  const lastInteractionIso = device.liveState?.lastInteractionAt;
  const parsed = lastInteractionIso ? Date.parse(lastInteractionIso) : Number.NaN;
  const idleSeconds = Number.isNaN(parsed)
    ? 0
    : Math.max(0, Math.floor((nowServerMs - parsed) / 1000));

  if (thresholdSec === null || !device.online) {
    return { isIdle: false, idleSeconds };
  }
  if (device.currentContext?.status !== 'ACTIVE' || !device.liveState) {
    return { isIdle: false, idleSeconds };
  }
  const screen = device.liveState.screen;
  if (screen !== 'ATTEMPT' && screen !== 'PLAN') {
    return { isIdle: false, idleSeconds };
  }
  if (device.liveState.stage?.paused) {
    return { isIdle: false, idleSeconds };
  }
  return {
    isIdle: idleSeconds >= thresholdSec,
    idleSeconds,
  };
}

export function shouldSurfaceForceRelease(
  releaseRequestedAt: string | null | undefined,
  online: boolean,
  nowServerMs: number,
): boolean {
  if (!releaseRequestedAt) return false;
  if (!online) return true;
  const requestedMs = Date.parse(releaseRequestedAt);
  if (Number.isNaN(requestedMs)) return true;
  return nowServerMs - requestedMs >= 8000;
}

export type ClassroomEventContextValue = {
  devices: ClassroomDevice[];
  maxPairedDevices: number;
  serverTimeOffsetMs: number;
  loading: boolean;
  error?: Error;
  transportMode: RealtimeTransportMode;
  openHelpRequests: HelpRequest[];
  idleThresholdSec: IdleThresholdSec;
  setIdleThresholdSec: (next: IdleThresholdSec) => void;
  lastEvent?: ClassroomEvent;
  reloadDevices: () => Promise<void>;
  upsertDeviceLocally: (device: ClassroomDevice) => void;
  removeDeviceLocally: (classroomDeviceId: string) => void;
  acknowledgeHelp: (helpRequestId: string) => Promise<void>;
  resolveHelp: (helpRequestId: string) => Promise<void>;
};

const ClassroomEventContext = createContext<ClassroomEventContextValue | undefined>(undefined);

export function useClassroomEvents(): ClassroomEventContextValue {
  const ctx = useContext(ClassroomEventContext);
  if (!ctx) {
    throw new Error('useClassroomEvents must be used within ClassroomEventProvider');
  }
  return ctx;
}

export function useOptionalClassroomEvents(): ClassroomEventContextValue | undefined {
  return useContext(ClassroomEventContext);
}

export function ClassroomEventProvider({
  teacherId,
  path,
  onSession,
  children,
}: {
  teacherId: string;
  path: string;
  onSession: SessionSink;
  children: ReactNode;
}) {
  const [devices, setDevices] = useState<ClassroomDevice[]>([]);
  const [maxPairedDevices, setMaxPairedDevices] = useState(10);
  const [serverTimeOffsetMs, setServerTimeOffsetMs] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | undefined>(undefined);
  const [transportMode, setTransportMode] = useState<RealtimeTransportMode>('connecting');
  const [idleThresholdSec, setIdleThresholdState] = useState<IdleThresholdSec>(() =>
    readStoredIdleThreshold(),
  );
  const [lastEvent, setLastEvent] = useState<ClassroomEvent | undefined>(undefined);

  const reloadInFlightRef = useRef<Promise<void> | undefined>(undefined);
  const aliveRef = useRef(true);
  const onSessionRef = useRef(onSession);
  onSessionRef.current = onSession;

  const setIdleThresholdSec = useCallback((next: IdleThresholdSec) => {
    setIdleThresholdState(next);
    writeStoredIdleThreshold(next);
  }, []);

  const upsertDeviceLocally = useCallback((updated: ClassroomDevice) => {
    setDevices((prev) => {
      if (updated.status === 'UNPAIRED') {
        return prev.filter((item) => item.classroomDeviceId !== updated.classroomDeviceId);
      }
      const idx = prev.findIndex((item) => item.classroomDeviceId === updated.classroomDeviceId);
      if (idx === -1) return [...prev, updated];
      const next = [...prev];
      next[idx] = updated;
      return next;
    });
  }, []);

  const removeDeviceLocally = useCallback((classroomDeviceId: string) => {
    setDevices((prev) => prev.filter((item) => item.classroomDeviceId !== classroomDeviceId));
  }, []);

  const reloadDevices = useCallback(async () => {
    if (!navigator.onLine) return;
    if (reloadInFlightRef.current) return reloadInFlightRef.current;
    const task = (async () => {
      try {
        const res = await api.classroomDevices();
        if (!aliveRef.current) return;
        setDevices(res.devices);
        setMaxPairedDevices(res.maxPairedDevices);
        const parsedServer = Date.parse(res.serverTime);
        if (!Number.isNaN(parsedServer)) {
          setServerTimeOffsetMs(parsedServer - Date.now());
        }
        setError(undefined);
      } catch (err) {
        if (!aliveRef.current) return;
        if (err instanceof ApiError && err.status === 401) {
          setError(err);
          return;
        }
        setError(err instanceof Error ? err : new Error('Classroom tablets could not be loaded.'));
      } finally {
        if (aliveRef.current) setLoading(false);
        reloadInFlightRef.current = undefined;
      }
    })();
    reloadInFlightRef.current = task;
    return task;
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    void reloadDevices();

    const handleStreamEvent = (event: ClassroomEvent) => {
      setLastEvent(event);
      if (event.eventType === 'connected') return;
      if (event.eventType === 'device_unpaired' && event.classroomDeviceId) {
        removeDeviceLocally(event.classroomDeviceId);
        return;
      }
      if (event.device) {
        upsertDeviceLocally(event.device);
        return;
      }
      if (event.eventType === 'device_live_state' && event.liveState) {
        const live = event.liveState;
        let matched = false;
        setDevices((prev) =>
          prev.map((device) => {
            if (device.classroomDeviceId !== live.classroomDeviceId) return device;
            matched = true;
            return {
              ...device,
              online: true,
              lastSeenAt: live.updatedAt,
              liveState: live,
            };
          }),
        );
        if (!matched) void reloadDevices();
        return;
      }
      if (
        (event.eventType === 'help_requested' ||
          event.eventType === 'help_acknowledged' ||
          event.eventType === 'help_updated' ||
          event.eventType === 'help_resolved') &&
        event.helpRequest
      ) {
        const hr = event.helpRequest;
        let matched = false;
        setDevices((prev) =>
          prev.map((device) => {
            if (device.classroomDeviceId !== hr.classroomDeviceId) return device;
            matched = true;
            return {
              ...device,
              online: true,
              openHelpRequest: hr.status === 'RESOLVED' ? null : hr,
            };
          }),
        );
        if (!matched) void reloadDevices();
        return;
      }
      void reloadDevices();
    };

    const unsubscribe = subscribeClassroomStream({
      url: '/api/v1/classroom/events',
      expectedMode: 'TEACHER',
      ownerTeacherId: teacherId,
      onEvent: handleStreamEvent,
      onResync: reloadDevices,
      onTransportChange: setTransportMode,
      onAuthRevoked: (nextSession) => {
        if (nextSession.mode !== 'ANONYMOUS') {
          void onSessionRef.current(nextSession);
          return;
        }
        setError(
          new ApiError(401, {
            type: 'about:blank',
            title: 'Session expired',
            status: 401,
            code: 'AUTH_REQUIRED',
            detail:
              'Your teacher session expired. Sign in again to reconnect live Classroom updates.',
            requestId: '',
          }),
        );
      },
    });

    return () => {
      aliveRef.current = false;
      unsubscribe();
    };
  }, [reloadDevices, removeDeviceLocally, teacherId, upsertDeviceLocally]);

  // 10-minute active-tab keepalive strictly while /teacher/classroom* is visible (MD-SUP-P12)
  const pathname = path.split('?')[0];
  const onClassroomSurface = pathname.startsWith('/teacher/classroom');
  useEffect(() => {
    if (!onClassroomSurface) return;
    const timer = setInterval(() => {
      if (!document.hidden && navigator.onLine) {
        void reloadDevices();
      }
    }, KEEPALIVE_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [onClassroomSurface, reloadDevices]);

  const acknowledgeHelp = useCallback(async (helpRequestId: string) => {
    const updated = await api.acknowledgeHelpRequest(helpRequestId);
    setDevices((prev) =>
      prev.map((device) => {
        if (device.classroomDeviceId !== updated.classroomDeviceId) return device;
        if (updated.status === 'RESOLVED') return { ...device, openHelpRequest: null };
        if (
          device.openHelpRequest === null ||
          device.openHelpRequest.helpRequestId !== updated.helpRequestId
        ) {
          return device;
        }
        return { ...device, openHelpRequest: updated };
      }),
    );
  }, []);

  const resolveHelp = useCallback(async (helpRequestId: string) => {
    const updated = await api.resolveHelpRequest(helpRequestId);
    setDevices((prev) =>
      prev.map((device) =>
        device.classroomDeviceId === updated.classroomDeviceId
          ? { ...device, openHelpRequest: null }
          : device,
      ),
    );
  }, []);

  const openHelpRequests = useMemo(() => {
    const list: HelpRequest[] = [];
    for (const device of devices) {
      if (device.openHelpRequest && device.openHelpRequest.status !== 'RESOLVED') {
        list.push(device.openHelpRequest);
      }
    }
    return list.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'OPEN' ? -1 : 1;
      return Date.parse(a.requestedAt) - Date.parse(b.requestedAt);
    });
  }, [devices]);

  const value = useMemo<ClassroomEventContextValue>(
    () => ({
      devices,
      maxPairedDevices,
      serverTimeOffsetMs,
      loading,
      error,
      transportMode,
      openHelpRequests,
      idleThresholdSec,
      setIdleThresholdSec,
      lastEvent,
      reloadDevices,
      upsertDeviceLocally,
      removeDeviceLocally,
      acknowledgeHelp,
      resolveHelp,
    }),
    [
      acknowledgeHelp,
      devices,
      error,
      idleThresholdSec,
      lastEvent,
      loading,
      maxPairedDevices,
      openHelpRequests,
      reloadDevices,
      removeDeviceLocally,
      resolveHelp,
      serverTimeOffsetMs,
      setIdleThresholdSec,
      transportMode,
      upsertDeviceLocally,
    ],
  );

  return <ClassroomEventContext.Provider value={value}>{children}</ClassroomEventContext.Provider>;
}

/**
 * Persistent non-blocking top alert bar displayed across all teacher workspace tabs
 * whenever one or more paired student tablets have an active Ask Teacher request (MD-17).
 */
export function ClassroomHelpAlertStrip({
  requests,
  onAcknowledge,
  onResolve,
}: {
  requests?: HelpRequest[];
  onAcknowledge?: (helpRequestId: string) => void | Promise<void>;
  onResolve?: (helpRequestId: string) => void | Promise<void>;
}) {
  const ctx = useOptionalClassroomEvents();
  const [busyId, setBusyId] = useState<string>();
  const [actionError, setActionError] = useState('');

  const openRequests = requests ?? ctx?.openHelpRequests ?? [];
  if (openRequests.length === 0) return null;

  const primary = openRequests[0];
  const extraCount = openRequests.length - 1;
  const who = primary.studentAlias
    ? `${primary.deviceLabel} · ${primary.studentAlias} asked for help`
    : `${primary.deviceLabel} asked for help`;

  async function runAction(helpRequestId: string, kind: 'ack' | 'resolve') {
    if (busyId) return;
    setBusyId(helpRequestId);
    setActionError('');
    try {
      if (kind === 'ack') {
        if (onAcknowledge) await onAcknowledge(helpRequestId);
        else await ctx?.acknowledgeHelp(helpRequestId);
      } else if (onResolve) {
        await onResolve(helpRequestId);
      } else {
        await ctx?.resolveHelp(helpRequestId);
      }
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Help status could not update.');
    } finally {
      setBusyId(undefined);
    }
  }

  return (
    <div
      className={`classroom-help-strip${primary.status === 'ACKNOWLEDGED' ? ' is-acknowledged' : ''}`}
      role="region"
      aria-label="Learner help alerts"
      data-testid="classroom-help-alert-strip"
    >
      <div className="classroom-help-strip-inner">
        <div className="classroom-help-strip-text" role="status" aria-live="polite">
          <Icon name="help" size={22} />
          <strong>{who}</strong>
          {primary.status === 'ACKNOWLEDGED' && (
            <span className="badge classroom-pill--ok">Acknowledged · On the way</span>
          )}
          {extraCount > 0 && (
            <a className="classroom-help-more" href="/teacher/classroom">
              +{extraCount} more in Classroom
            </a>
          )}
          {actionError && <span className="classroom-help-error">{actionError}</span>}
        </div>
        <div className="classroom-help-strip-actions">
          <Button
            variant="secondary"
            onClick={() =>
              navigate(
                '/teacher/classroom/observe/' + encodeURIComponent(primary.classroomDeviceId),
              )
            }
          >
            Observe
          </Button>
          {primary.status === 'OPEN' ? (
            <Button
              pending={busyId === primary.helpRequestId}
              onClick={() => void runAction(primary.helpRequestId, 'ack')}
            >
              Acknowledge
            </Button>
          ) : (
            <Button
              variant="quiet"
              pending={busyId === primary.helpRequestId}
              onClick={() => void runAction(primary.helpRequestId, 'resolve')}
            >
              Mark resolved
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
