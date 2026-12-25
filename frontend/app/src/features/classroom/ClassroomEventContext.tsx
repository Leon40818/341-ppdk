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
import type {
  Bundle,
  ClassroomDevice,
  ClassroomEvent,
  HelpRequest,
  SessionSink,
} from '../../api/types';
import { Button } from '../../components/Button';
import { registerContentResources } from '../../media/content-cache';
import { navigate } from '../../routes/navigation';
import {
  computeDeviceIdleStatus,
  formatElapsedDuration,
  sortClassroomAlerts,
  type ClassifiedClassroomAlert,
  type ClassroomStatusIconKind,
  type IdleThresholdSec,
} from './device-state';
import { teacherChime } from './teacher-chime';

export { computeDeviceIdleStatus, type IdleThresholdSec } from './device-state';

const IDLE_STORAGE_KEY = 'ppdk.classroom.idleThresholdSec';
const KEEPALIVE_INTERVAL_MS = 10 * 60 * 1000;
const IDLE_SWEEP_INTERVAL_MS = 5000;
const TITLE_BADGE_PATTERN = /^\(\d+\)\s+/;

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

const ICON_SPEC: Partial<
  Record<ClassroomStatusIconKind, { d: string; fill?: boolean; w?: number }>
> = {
  help: { d: 'M10 3v6M7 4.5v5.5M13 4.5v5.5M15.5 7v4.5a5.5 5.5 0 0 1-11 0V9a1 1 0 0 1 2 0v1.5' },
  stop: {
    d: 'M6.7 4.5h6.6a2.2 2.2 0 0 1 2.2 2.2v6.6a2.2 2.2 0 0 1-2.2 2.2H6.7a2.2 2.2 0 0 1-2.2-2.2V6.7a2.2 2.2 0 0 1 2.2-2.2Z',
    fill: true,
  },
  idle: { d: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM10 6.2V10l2.8 1.8' },
  ack: { d: 'M4.5 10.5 8.2 14.2 15.5 6.5', w: 2.1 },
  resumed: { d: 'M15 9.5A5.2 5.2 0 1 0 13.7 13M15 5.2v4.3h-4.3' },
  done: {
    d: 'M10 2.8 12.1 7.2 17 7.9 13.4 11.3 14.3 16.2 10 13.9 5.7 16.2 6.6 11.3 3 7.9 7.9 7.2 10 2.8Z',
    fill: true,
  },
  break: {
    d: 'M6.1 4.5h1.2a1.1 1.1 0 0 1 1.1 1.1v8.8a1.1 1.1 0 0 1-1.1 1.1H6.1A1.1 1.1 0 0 1 5 14.4V5.6a1.1 1.1 0 0 1 1.1-1.1Zm6.6 0h1.2A1.1 1.1 0 0 1 15 5.6v8.8a1.1 1.1 0 0 1-1.1 1.1h-1.2a1.1 1.1 0 0 1-1.1-1.1V5.6a1.1 1.1 0 0 1 1.1-1.1Z',
    fill: true,
  },
  offline: {
    d: 'M3.5 3.5 16.5 16.5M5.2 9.4a7.3 7.3 0 0 1 8.4-1.3M7.8 12.3a3.8 3.8 0 0 1 4.4.1M10 15.2h.01',
    w: 1.8,
  },
};

/** Distinct non-color shape icons supporting WCAG 1.4.1 across all 5 classroom semantic channels. */
export function ClassroomStatusIcon({
  kind,
  size = 16,
}: {
  kind: ClassroomStatusIconKind;
  size?: number;
}) {
  const spec = ICON_SPEC[kind];
  if (!spec) return null;
  return (
    <svg
      className="classroom-channel-icon"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
    >
      <path
        d={spec.d}
        fill={spec.fill ? 'currentColor' : 'none'}
        stroke={spec.fill ? 'none' : 'currentColor'}
        strokeWidth={spec.w ?? 1.9}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export type ClassroomEventContextValue = {
  devices: ClassroomDevice[];
  maxPairedDevices: number;
  serverTimeOffsetMs: number;
  loading: boolean;
  error?: Error;
  transportMode: RealtimeTransportMode;
  openHelpRequests: HelpRequest[];
  sortedAlerts: ClassifiedClassroomAlert[];
  bundleCache: Readonly<Record<string, Bundle>>;
  cacheBundle: (bundle: Bundle) => void;
  ensureBundleCached: (classroomDeviceId: string, contextId: string) => Promise<Bundle | undefined>;
  idleThresholdSec: IdleThresholdSec;
  setIdleThresholdSec: (next: IdleThresholdSec) => void;
  alertSoundEnabled: boolean;
  setAlertSoundEnabled: (enabled: boolean) => void;
  soundNeedsTap: boolean;
  unlockAlertSound: () => void;
  lastEvent?: ClassroomEvent;
  reloadDevices: () => Promise<void>;
  upsertDeviceLocally: (device: ClassroomDevice) => void;
  removeDeviceLocally: (classroomDeviceId: string) => void;
  acknowledgeHelp: (helpRequestId: string) => Promise<void>;
  resolveHelp: (helpRequestId: string) => Promise<void>;
  acknowledgeAllOpen: () => Promise<void>;
  dismissAllResumed: () => Promise<void>;
  releaseDeviceGracefully: (classroomDeviceId: string, force?: boolean) => Promise<void>;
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
  const [alertSoundEnabled, setAlertSoundEnabledState] = useState(() => teacherChime.isEnabled());
  const [soundNeedsTap, setSoundNeedsTap] = useState(() => teacherChime.isAutoplayBlocked());
  const [bundleCache, setBundleCache] = useState<Record<string, Bundle>>({});
  const [lastEvent, setLastEvent] = useState<ClassroomEvent | undefined>(undefined);

  const reloadInFlightRef = useRef<Promise<void> | undefined>(undefined);
  const bundleCacheRef = useRef<Record<string, Bundle>>({});
  bundleCacheRef.current = bundleCache;
  const bundleInFlightRef = useRef<Map<string, Promise<Bundle | undefined>>>(new Map());
  const chimeHydratedRef = useRef(false);
  const prevIdleByDeviceRef = useRef<Map<string, boolean>>(new Map());
  const aliveRef = useRef(true);
  const onSessionRef = useRef(onSession);
  onSessionRef.current = onSession;

  useEffect(() => {
    return teacherChime.subscribe(() => {
      setAlertSoundEnabledState(teacherChime.isEnabled());
      setSoundNeedsTap(teacherChime.isAutoplayBlocked());
    });
  }, []);

  const setAlertSoundEnabled = useCallback((enabled: boolean) => {
    teacherChime.setEnabled(enabled, enabled);
    setAlertSoundEnabledState(teacherChime.isEnabled());
    setSoundNeedsTap(teacherChime.isAutoplayBlocked());
  }, []);

  const unlockAlertSound = useCallback(() => {
    void teacherChime.unlock(true);
  }, []);

  const setIdleThresholdSec = useCallback((next: IdleThresholdSec) => {
    setIdleThresholdState(next);
    writeStoredIdleThreshold(next);
  }, []);

  const cacheBundle = useCallback((bundle: Bundle) => {
    for (const act of bundle.activities) {
      registerContentResources(act.resources);
    }
    if (!aliveRef.current) return;
    if (!bundleCacheRef.current[bundle.contextId]) {
      bundleCacheRef.current = {
        ...bundleCacheRef.current,
        [bundle.contextId]: bundle,
      };
    }
    setBundleCache((prev) =>
      prev[bundle.contextId] ? prev : { ...prev, [bundle.contextId]: bundle },
    );
  }, []);

  const ensureBundleCached = useCallback(
    async (classroomDeviceId: string, contextId: string): Promise<Bundle | undefined> => {
      const existing = bundleCacheRef.current[contextId];
      if (existing) return existing;
      const pending = bundleInFlightRef.current.get(contextId);
      if (pending) return pending;
      const task = (async () => {
        try {
          const snap = await api.deviceSnapshot(classroomDeviceId);
          if (snap.bundle) {
            cacheBundle(snap.bundle);
          }
          return snap.bundle ?? undefined;
        } catch {
          return undefined;
        } finally {
          bundleInFlightRef.current.delete(contextId);
        }
      })();
      bundleInFlightRef.current.set(contextId, task);
      return task;
    },
    [cacheBundle],
  );

  const patchDevice = useCallback(
    (id: string, fn: (device: ClassroomDevice) => ClassroomDevice): boolean => {
      let hit = false;
      setDevices((prev) =>
        prev.map((d) => {
          if (d.classroomDeviceId !== id) return d;
          hit = true;
          return fn(d);
        }),
      );
      return hit;
    },
    [],
  );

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
        if (!Number.isNaN(parsedServer)) setServerTimeOffsetMs(parsedServer - Date.now());
        setError(undefined);
      } catch (err) {
        if (!aliveRef.current) return;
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
        if (
          !patchDevice(live.classroomDeviceId, (d) => ({
            ...d,
            online: true,
            lastSeenAt: live.updatedAt,
            liveState: live,
          }))
        ) {
          void reloadDevices();
        }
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
        if (
          !patchDevice(hr.classroomDeviceId, (d) => ({
            ...d,
            online: true,
            openHelpRequest: hr.status === 'RESOLVED' ? null : hr,
          }))
        ) {
          void reloadDevices();
        }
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
  }, [patchDevice, reloadDevices, removeDeviceLocally, teacherId, upsertDeviceLocally]);

  // 10-minute active-tab keepalive strictly while /teacher/classroom* is visible (MD-SUP-P12)
  const onClassroomSurface = path.split('?')[0].startsWith('/teacher/classroom');
  useEffect(() => {
    if (!onClassroomSurface) return;
    const timer = setInterval(() => {
      if (!document.hidden && navigator.onLine) void reloadDevices();
    }, KEEPALIVE_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [onClassroomSurface, reloadDevices]);

  const acknowledgeHelp = useCallback(
    async (helpRequestId: string) => {
      const updated = await api.acknowledgeHelpRequest(helpRequestId);
      patchDevice(updated.classroomDeviceId, (d) => {
        if (updated.status === 'RESOLVED') return { ...d, openHelpRequest: null };
        if (d.openHelpRequest?.helpRequestId !== updated.helpRequestId) return d;
        return { ...d, openHelpRequest: updated };
      });
    },
    [patchDevice],
  );

  const resolveHelp = useCallback(
    async (helpRequestId: string) => {
      const updated = await api.resolveHelpRequest(helpRequestId);
      patchDevice(updated.classroomDeviceId, (d) => ({ ...d, openHelpRequest: null }));
    },
    [patchDevice],
  );

  // Populate bundleCache once per ACTIVE contextId across all paired devices (<=10 tablets)
  useEffect(() => {
    if (!navigator.onLine) return;
    for (const device of devices) {
      const ctx = device.currentContext;
      if (
        ctx &&
        ctx.status === 'ACTIVE' &&
        !bundleCacheRef.current[ctx.contextId] &&
        !bundleInFlightRef.current.has(ctx.contextId)
      ) {
        void ensureBundleCached(device.classroomDeviceId, ctx.contextId);
      }
    }
  }, [devices, ensureBundleCached]);

  const sortedAlerts = useMemo(() => {
    const active: HelpRequest[] = [];
    for (const device of devices) {
      if (device.openHelpRequest && device.openHelpRequest.status !== 'RESOLVED') {
        active.push(device.openHelpRequest);
      }
    }
    return sortClassroomAlerts(active);
  }, [devices]);

  const openHelpRequests = useMemo(() => sortedAlerts.map((item) => item.request), [sortedAlerts]);

  // Trigger differentiated WebAudio chimes on newly arriving HELP / STOP alerts (skipping initial hydration)
  useEffect(() => {
    if (loading) return;
    if (!chimeHydratedRef.current) {
      chimeHydratedRef.current = true;
      const seedKeys: string[] = [];
      const nowServerMs = Date.now() + serverTimeOffsetMs;
      for (const item of sortedAlerts) {
        if (item.tier === 1) {
          seedKeys.push(`stop:${item.request.helpRequestId}:${item.request.requestedAt}`);
        } else if (item.tier === 2) {
          seedKeys.push(`help:${item.request.helpRequestId}:${item.request.requestedAt}`);
        } else if (item.tier === 5) {
          seedKeys.push(`done:${item.request.helpRequestId}:${item.request.requestedAt}`);
        }
      }
      for (const device of devices) {
        const idle = computeDeviceIdleStatus(device, idleThresholdSec, nowServerMs);
        prevIdleByDeviceRef.current.set(device.classroomDeviceId, idle.isIdle);
        if (idle.isIdle && device.liveState?.lastInteractionAt) {
          seedKeys.push(`idle:${device.classroomDeviceId}:${device.liveState.lastInteractionAt}`);
        }
      }
      teacherChime.seedSeenKeys(seedKeys);
      return;
    }

    for (const item of sortedAlerts) {
      if (item.tier === 1) {
        teacherChime.notify(
          'STOP',
          `stop:${item.request.helpRequestId}:${item.request.requestedAt}`,
        );
      } else if (item.tier === 2) {
        teacherChime.notify(
          'HELP',
          `help:${item.request.helpRequestId}:${item.request.requestedAt}`,
        );
      } else if (item.tier === 5) {
        teacherChime.notify(
          'DONE',
          `done:${item.request.helpRequestId}:${item.request.requestedAt}`,
        );
      }
    }
  }, [devices, idleThresholdSec, loading, serverTimeOffsetMs, sortedAlerts]);

  // Periodically check for newly idle devices and trigger soft IDLE chime once per idle epoch
  useEffect(() => {
    if (loading || idleThresholdSec === null) return;
    const sweepIdle = () => {
      if (!chimeHydratedRef.current) return;
      const nowServerMs = Date.now() + serverTimeOffsetMs;
      for (const device of devices) {
        const idle = computeDeviceIdleStatus(device, idleThresholdSec, nowServerMs);
        const wasIdle = prevIdleByDeviceRef.current.get(device.classroomDeviceId) ?? false;
        prevIdleByDeviceRef.current.set(device.classroomDeviceId, idle.isIdle);
        const hasHigherAlert =
          device.openHelpRequest &&
          device.openHelpRequest.status !== 'RESOLVED' &&
          !device.openHelpRequest.studentResumedAt;
        if (!wasIdle && idle.isIdle && !hasHigherAlert && device.liveState?.lastInteractionAt) {
          teacherChime.notify(
            'IDLE',
            `idle:${device.classroomDeviceId}:${device.liveState.lastInteractionAt}`,
          );
        }
      }
    };
    sweepIdle();
    const timer = setInterval(sweepIdle, IDLE_SWEEP_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [devices, idleThresholdSec, loading, serverTimeOffsetMs]);

  // Document tab badge prefix `(N) ` for urgent unacknowledged Help + Stop alerts
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const urgentCount = sortedAlerts.filter((item) => item.tier === 1 || item.tier === 2).length;
    const cleanTitle = (document.title ?? '').replace(TITLE_BADGE_PATTERN, '');
    document.title = urgentCount > 0 ? `(${urgentCount}) ${cleanTitle}` : cleanTitle;
    return () => {
      if (typeof document !== 'undefined') {
        document.title = (document.title ?? '').replace(TITLE_BADGE_PATTERN, '');
      }
    };
  }, [sortedAlerts]);

  const acknowledgeAllOpen = useCallback(async () => {
    const targets = sortedAlerts.filter((item) => item.tier === 2);
    const results = await Promise.allSettled(
      targets.map((item) => acknowledgeHelp(item.request.helpRequestId)),
    );
    const failed = results.filter((r) => r.status === 'rejected').length;
    if (failed > 0) {
      throw new Error(
        `${failed} of ${results.length} alerts could not be acknowledged. Retry when online.`,
      );
    }
  }, [acknowledgeHelp, sortedAlerts]);

  const dismissAllResumed = useCallback(async () => {
    const targets = sortedAlerts.filter((item) => item.tier === 4);
    const results = await Promise.allSettled(
      targets.map((item) => resolveHelp(item.request.helpRequestId)),
    );
    const failed = results.filter((r) => r.status === 'rejected').length;
    if (failed > 0) {
      throw new Error(
        `${failed} of ${results.length} resumed alerts could not be dismissed. Retry when online.`,
      );
    }
  }, [resolveHelp, sortedAlerts]);

  const releaseDeviceGracefully = useCallback(
    async (classroomDeviceId: string, force = false) => {
      const updated = await api.releaseClassroomDevice(classroomDeviceId, { force });
      upsertDeviceLocally(updated);
    },
    [upsertDeviceLocally],
  );

  const value = useMemo<ClassroomEventContextValue>(
    () => ({
      devices,
      maxPairedDevices,
      serverTimeOffsetMs,
      loading,
      error,
      transportMode,
      openHelpRequests,
      sortedAlerts,
      bundleCache,
      cacheBundle,
      ensureBundleCached,
      idleThresholdSec,
      setIdleThresholdSec,
      alertSoundEnabled,
      setAlertSoundEnabled,
      soundNeedsTap,
      unlockAlertSound,
      lastEvent,
      reloadDevices,
      upsertDeviceLocally,
      removeDeviceLocally,
      acknowledgeHelp,
      resolveHelp,
      acknowledgeAllOpen,
      dismissAllResumed,
      releaseDeviceGracefully,
    }),
    [
      acknowledgeAllOpen,
      acknowledgeHelp,
      alertSoundEnabled,
      bundleCache,
      cacheBundle,
      devices,
      dismissAllResumed,
      ensureBundleCached,
      error,
      idleThresholdSec,
      lastEvent,
      loading,
      maxPairedDevices,
      openHelpRequests,
      releaseDeviceGracefully,
      reloadDevices,
      removeDeviceLocally,
      resolveHelp,
      serverTimeOffsetMs,
      setAlertSoundEnabled,
      setIdleThresholdSec,
      sortedAlerts,
      soundNeedsTap,
      transportMode,
      unlockAlertSound,
      upsertDeviceLocally,
    ],
  );

  return <ClassroomEventContext.Provider value={value}>{children}</ClassroomEventContext.Provider>;
}

function alertHeadline(item: ClassifiedClassroomAlert): string {
  const name = item.request.studentAlias
    ? `${item.request.deviceLabel} · ${item.request.studentAlias}`
    : item.request.deviceLabel;
  if (item.isStop) return `${name} stopped practice`;
  if (item.isDone) return `${name} finished all activities`;
  if (item.resumed) return `${name} asked for help · Resumed learning`;
  if (item.request.status === 'ACKNOWLEDGED') return `${name} · Teacher on the way`;
  return `${name} asked for help`;
}

function alertShortTarget(item: ClassifiedClassroomAlert): string {
  return item.request.studentAlias
    ? `${item.request.studentAlias} (${item.request.deviceLabel})`
    : item.request.deviceLabel;
}

/**
 * Multi-student concurrent alert queue dock (`UX2-03` & `UX2-08`) displayed across all teacher views.
 * Supports 1–10 concurrent learners with 4-tier urgency sorting (Help > Stop > Coming > Resumed),
 * 5-color WCAG AAA coding, compact quick-action chip strip, expandable 240px drawer, and bulk actions.
 */
export function ClassroomHelpDock({
  requests,
  onAcknowledge,
  onResolve,
  onRelease,
}: {
  requests?: HelpRequest[];
  onAcknowledge?: (helpRequestId: string) => void | Promise<void>;
  onResolve?: (helpRequestId: string) => void | Promise<void>;
  onRelease?: (classroomDeviceId: string) => void | Promise<void>;
}) {
  const ctx = useOptionalClassroomEvents();
  const [busyKey, setBusyKey] = useState<string>();
  const [actionError, setActionError] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const sorted = useMemo(
    () => (requests ? sortClassroomAlerts(requests) : (ctx?.sortedAlerts ?? [])),
    [ctx?.sortedAlerts, requests],
  );

  useEffect(() => {
    if (sorted.length === 0) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [sorted.length]);

  useEffect(() => {
    if (sorted.length <= 1 && expanded) setExpanded(false);
  }, [expanded, sorted.length]);

  if (sorted.length === 0) return null;

  const nowServerMs = nowMs + (ctx?.serverTimeOffsetMs ?? 0);
  const elapsedFor = (item: ClassifiedClassroomAlert) => {
    const refIso = item.resumed
      ? (item.request.studentResumedAt ?? item.request.requestedAt)
      : item.request.requestedAt;
    const sec = Math.max(0, Math.floor((nowServerMs - Date.parse(refIso)) / 1000));
    return formatElapsedDuration(sec);
  };

  async function runAction(key: string, fn: () => Promise<void>, fallbackErr: string) {
    if (busyKey) return;
    setBusyKey(key);
    setActionError('');
    try {
      await fn();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : fallbackErr);
    } finally {
      setBusyKey(undefined);
    }
  }

  const execAck = (id: string) =>
    Promise.resolve(onAcknowledge ? onAcknowledge(id) : ctx?.acknowledgeHelp(id));
  const execResolve = (id: string) =>
    Promise.resolve(onResolve ? onResolve(id) : ctx?.resolveHelp(id));
  const execRelease = (id: string) =>
    Promise.resolve(onRelease ? onRelease(id) : ctx?.releaseDeviceGracefully(id, false));

  const observeDevice = (id: string) =>
    navigate('/teacher/classroom/observe/' + encodeURIComponent(id));

  const renderRowActions = (
    item: ClassifiedClassroomAlert,
    targetName: string,
    disambiguate: boolean,
  ) => {
    const req = item.request;
    const resolveBtn = (label: string, ariaLabel: string) => (
      <Button
        variant="quiet"
        pending={busyKey === `resolve:${req.helpRequestId}`}
        aria-label={disambiguate ? ariaLabel : undefined}
        onClick={() =>
          void runAction(
            `resolve:${req.helpRequestId}`,
            () => execResolve(req.helpRequestId),
            'Alert status could not update.',
          )
        }
      >
        {label}
      </Button>
    );
    if (item.isStop || item.isDone) {
      const releaseLabel = item.isDone ? 'Finish & release' : 'End & release';
      const releaseAria = item.isDone
        ? `Finish & release ${targetName}`
        : `End & release ${targetName}`;
      return (
        <>
          <Button
            variant="secondary"
            aria-label={disambiguate ? `Observe ${targetName}` : undefined}
            onClick={() => observeDevice(req.classroomDeviceId)}
          >
            Observe
          </Button>
          <Button
            variant="primary"
            pending={busyKey === `release:${req.classroomDeviceId}`}
            aria-label={disambiguate ? releaseAria : undefined}
            onClick={() =>
              void runAction(
                `release:${req.classroomDeviceId}`,
                () => execRelease(req.classroomDeviceId),
                'Tablet release could not be confirmed.',
              )
            }
          >
            {releaseLabel}
          </Button>
        </>
      );
    }
    let helpAction = resolveBtn('Mark helped', `Mark helped ${targetName}`);
    if (item.resumed) {
      helpAction = resolveBtn('Dismiss', `Dismiss ${targetName}`);
    } else if (req.status === 'OPEN') {
      helpAction = (
        <Button
          pending={busyKey === `ack:${req.helpRequestId}`}
          aria-label={disambiguate ? `Acknowledge ${targetName}` : undefined}
          onClick={() =>
            void runAction(
              `ack:${req.helpRequestId}`,
              () => execAck(req.helpRequestId),
              'Alert status could not update.',
            )
          }
        >
          Acknowledge
        </Button>
      );
    }
    return (
      <>
        <Button
          variant="secondary"
          aria-label={disambiguate ? `Observe ${targetName}` : undefined}
          onClick={() => observeDevice(req.classroomDeviceId)}
        >
          Observe
        </Button>
        {helpAction}
      </>
    );
  };

  const renderChipQuickAction = (item: ClassifiedClassroomAlert, targetName: string) => {
    const req = item.request;
    if (item.isStop || item.isDone) {
      return (
        <button
          type="button"
          className="classroom-dock-chip-action"
          disabled={Boolean(busyKey)}
          aria-label={`Release ${targetName}`}
          onClick={() =>
            void runAction(
              `release:${req.classroomDeviceId}`,
              () => execRelease(req.classroomDeviceId),
              'Tablet release could not be confirmed.',
            )
          }
        >
          Release
        </button>
      );
    }
    const isAck = !item.resumed && req.status === 'OPEN';
    let label = 'Helped';
    let aria = `Mark helped ${targetName}`;
    if (item.resumed) {
      label = 'Dismiss';
      aria = `Dismiss ${targetName}`;
    } else if (isAck) {
      label = 'Ack';
      aria = `Acknowledge ${targetName}`;
    }
    return (
      <button
        type="button"
        className="classroom-dock-chip-action"
        disabled={Boolean(busyKey)}
        aria-label={aria}
        onClick={() =>
          void runAction(
            `${isAck ? 'ack' : 'resolve'}:${req.helpRequestId}`,
            () => (isAck ? execAck(req.helpRequestId) : execResolve(req.helpRequestId)),
            'Alert status could not update.',
          )
        }
      >
        {label}
      </button>
    );
  };

  if (sorted.length === 1) {
    const item = sorted[0];
    const targetName = alertShortTarget(item);
    return (
      <div
        className={`classroom-help-strip classroom-help-dock is-${item.channel}${item.resumed ? ' is-resumed' : ''}`}
        role="region"
        aria-label="Learner classroom alerts"
        data-testid="classroom-help-alert-strip"
        data-alert-channel={item.channel}
      >
        <div className="classroom-help-strip-inner">
          <div className="classroom-help-strip-text" role="status" aria-live="polite">
            <span className={`classroom-dock-icon is-${item.channel}`}>
              {item.tier <= 2 && <span className="classroom-pulse-dot" aria-hidden="true" />}
              <ClassroomStatusIcon kind={item.icon} size={18} />
            </span>
            <strong>{alertHeadline(item)}</strong>
            <span className="classroom-dock-elapsed">{elapsedFor(item)}</span>
            {item.resumed && <span className="badge classroom-pill--ack">Check in when ready</span>}
            {actionError && <span className="classroom-help-error">{actionError}</span>}
          </div>
          <div className="classroom-help-strip-actions">
            {renderRowActions(item, targetName, false)}
          </div>
        </div>
      </div>
    );
  }

  const [stopCount, helpCount, ackCount, resumedCount, doneCount] = [1, 2, 3, 4, 5].map(
    (t) => sorted.filter((i) => i.tier === t).length,
  );

  return (
    <div
      className={`classroom-help-strip classroom-help-dock classroom-help-dock--multi is-${sorted[0].channel}`}
      role="region"
      aria-label="Learner classroom alerts"
      data-testid="classroom-help-alert-strip"
      data-alert-count={sorted.length}
    >
      <div className="classroom-dock-container">
        <div className="classroom-dock-header">
          <div className="classroom-dock-counts" role="status" aria-live="polite">
            {(
              [
                ['stop', 'stop', stopCount, 'Stopped', true],
                ['help', 'help', helpCount, 'Help', true],
                ['ack', 'ack', ackCount, 'Coming', false],
                ['ack', 'resumed', resumedCount, 'Resumed', false],
                ['done', 'done', doneCount, 'Done', false],
              ] as const
            ).map(
              ([pill, icon, count, label, pulse]) =>
                count > 0 && (
                  <span key={label} className={`badge classroom-pill--${pill}`}>
                    {pulse && <span className="classroom-pulse-dot" aria-hidden="true" />}
                    <ClassroomStatusIcon kind={icon} size={14} />
                    {count} {label}
                  </span>
                ),
            )}
            {actionError && <span className="classroom-help-error">{actionError}</span>}
          </div>

          <div className="classroom-dock-bulk">
            {helpCount > 0 && (
              <Button
                variant="secondary"
                pending={busyKey === 'ack-all'}
                onClick={() =>
                  void runAction(
                    'ack-all',
                    async () => {
                      if (onAcknowledge) {
                        const results = await Promise.allSettled(
                          sorted
                            .filter((i) => i.tier === 2)
                            .map((i) => onAcknowledge(i.request.helpRequestId)),
                        );
                        const failed = results.filter((r) => r.status === 'rejected').length;
                        if (failed > 0) {
                          throw new Error(
                            `${failed} of ${results.length} alerts could not update.`,
                          );
                        }
                      } else {
                        await ctx?.acknowledgeAllOpen();
                      }
                    },
                    'Bulk action could not complete.',
                  )
                }
              >
                Acknowledge all
              </Button>
            )}
            {resumedCount > 0 && (
              <Button
                variant="quiet"
                pending={busyKey === 'dismiss-resumed'}
                onClick={() =>
                  void runAction(
                    'dismiss-resumed',
                    async () => {
                      if (onResolve) {
                        const results = await Promise.allSettled(
                          sorted
                            .filter((i) => i.tier === 4)
                            .map((i) => onResolve(i.request.helpRequestId)),
                        );
                        const failed = results.filter((r) => r.status === 'rejected').length;
                        if (failed > 0) {
                          throw new Error(
                            `${failed} of ${results.length} alerts could not update.`,
                          );
                        }
                      } else {
                        await ctx?.dismissAllResumed();
                      }
                    },
                    'Bulk action could not complete.',
                  )
                }
              >
                Dismiss resumed
              </Button>
            )}
            <Button
              variant="quiet"
              aria-expanded={expanded}
              onClick={() => setExpanded((prev) => !prev)}
            >
              {expanded ? 'Collapse' : `Show all (${sorted.length})`}
            </Button>
          </div>
        </div>

        {!expanded ? (
          <ul className="classroom-dock-chips" aria-label="Active student alerts">
            {sorted.map((item) => {
              const req = item.request;
              const targetName = alertShortTarget(item);
              return (
                <li
                  key={req.helpRequestId}
                  className={`classroom-dock-chip is-${item.channel}${item.resumed ? ' is-resumed' : ''}`}
                >
                  <button
                    type="button"
                    className="classroom-dock-chip-observe"
                    aria-label={`Observe ${targetName}`}
                    onClick={() => observeDevice(req.classroomDeviceId)}
                  >
                    <ClassroomStatusIcon kind={item.icon} size={15} />
                    <span className="classroom-dock-chip-name">
                      {req.studentAlias ?? req.deviceLabel}
                    </span>
                    {req.studentAlias && (
                      <span className="classroom-dock-chip-device">{req.deviceLabel}</span>
                    )}
                    <span className="classroom-dock-elapsed">{elapsedFor(item)}</span>
                  </button>
                  {renderChipQuickAction(item, targetName)}
                </li>
              );
            })}
          </ul>
        ) : (
          <ul
            className="classroom-dock-panel"
            aria-label="Expanded student alert queue"
            data-testid="classroom-dock-drawer"
          >
            {sorted.map((item) => (
              <li
                key={item.request.helpRequestId}
                className={`classroom-dock-row is-${item.channel}${item.resumed ? ' is-resumed' : ''}`}
              >
                <div className="classroom-dock-row-info">
                  <ClassroomStatusIcon kind={item.icon} size={17} />
                  <strong>{alertHeadline(item)}</strong>
                  <span className="classroom-dock-elapsed">{elapsedFor(item)}</span>
                </div>
                <div className="classroom-dock-row-actions">
                  {renderRowActions(item, alertShortTarget(item), true)}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Backward-compatible alias used by TeacherArea and unit tests. */
export const ClassroomHelpAlertStrip = ClassroomHelpDock;
