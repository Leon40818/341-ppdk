import { api, ApiError } from './client';
import type { ClassroomEvent, Session } from './types';
import { isMock } from '../config/runtime';

export const CLASSROOM_STREAM_EVENT_TYPES: readonly ClassroomEvent['eventType'][] = [
  'connected',
  'device_paired',
  'device_updated',
  'device_unpaired',
  'device_live_state',
  'assignment_ready',
  'assignment_cancelled',
  'release_requested',
  'device_released',
  'help_requested',
  'help_acknowledged',
  'help_updated',
  'help_resolved',
];

export const MOCK_CLASSROOM_CHANNEL = 'ppdk-classroom-mock';
export const MOCK_CLASSROOM_LOCAL_EVENT = 'ppdk-classroom-mock-local';

export type MockClassroomBroadcast = {
  kind: 'classroom-stream-event';
  audience: 'teacher' | 'kiosk';
  ownerTeacherId: string;
  classroomDeviceId?: string;
  event: ClassroomEvent;
};

export type RealtimeTransportMode = 'connecting' | 'sse' | 'polling' | 'offline';

export type SubscribeClassroomStreamOptions = {
  url: '/api/v1/classroom/events' | '/api/v1/kiosk/events';
  expectedMode: 'TEACHER' | 'KIOSK';
  ownerTeacherId: string;
  classroomDeviceId?: string;
  pollIntervalMs?: number;
  forceEventSource?: boolean;
  onEvent: (event: ClassroomEvent) => void;
  onResync: () => void | Promise<void>;
  onAuthRevoked: (session: Session) => void;
  onTransportChange?: (mode: RealtimeTransportMode) => void;
};

function isClassroomEvent(value: unknown): value is ClassroomEvent {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<ClassroomEvent>;
  return (
    typeof candidate.eventType === 'string' &&
    (CLASSROOM_STREAM_EVENT_TYPES as readonly string[]).includes(candidate.eventType) &&
    typeof candidate.occurredAt === 'string'
  );
}

/**
 * Subscribes to real-time Classroom or Kiosk events with:
 * - Native EventSource in Live mode (listening to all named Spring SseEmitter event types).
 * - Single GET /api/v1/auth/session probe when EventSource transitions to CLOSED to separate
 *   401/revocation from reverse-proxy SSE blocking before falling back to 5-second HTTP polling.
 * - BroadcastChannel('ppdk-classroom-mock') multi-tab delivery in Mock mode without tying up SW fetch.
 * - Immediate snapshot resync on visibilitychange wake and online recovery.
 */
export function subscribeClassroomStream(options: SubscribeClassroomStreamOptions): () => void {
  const {
    url,
    expectedMode,
    ownerTeacherId,
    classroomDeviceId,
    pollIntervalMs = 5000,
    forceEventSource = false,
    onEvent,
    onResync,
    onAuthRevoked,
    onTransportChange,
  } = options;

  let disposed = false;
  let source: EventSource | undefined;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let probing = false;
  let consecutiveConnectErrors = 0;
  let lastEventId = '';

  const setTransport = (mode: RealtimeTransportMode) => {
    if (!disposed) onTransportChange?.(mode);
  };

  const stopPolling = () => {
    if (pollTimer !== undefined) {
      clearInterval(pollTimer);
      pollTimer = undefined;
    }
  };

  const closeSource = () => {
    if (source) {
      source.close();
      source = undefined;
    }
  };

  const startPolling = () => {
    closeSource();
    if (disposed || pollTimer !== undefined) return;
    setTransport('polling');
    void Promise.resolve(onResync()).catch(() => undefined);
    pollTimer = setInterval(() => {
      if (!disposed && navigator.onLine && !document.hidden) {
        void Promise.resolve(onResync()).catch(() => undefined);
      }
    }, pollIntervalMs);
  };

  const probeSessionOnStreamClose = async () => {
    if (disposed || probing) return;
    if (!navigator.onLine) {
      closeSource();
      stopPolling();
      setTransport('offline');
      return;
    }
    probing = true;
    try {
      const current = await api.session();
      if (disposed) return;
      if (current.mode !== expectedMode) {
        closeSource();
        stopPolling();
        onAuthRevoked(current);
        return;
      }
      // Session is still valid (200 OK): proxy or network blocked text/event-stream -> 5s polling fallback.
      startPolling();
    } catch (err) {
      if (disposed) return;
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        closeSource();
        stopPolling();
        onAuthRevoked({ mode: 'ANONYMOUS' });
        return;
      }
      if (!navigator.onLine) {
        setTransport('offline');
      } else {
        startPolling();
      }
    } finally {
      probing = false;
    }
  };

  const handleParsedEvent = (parsed: ClassroomEvent, id?: string) => {
    if (disposed) return;
    if (id && id === lastEventId) return;
    if (id) lastEventId = id;
    consecutiveConnectErrors = 0;
    setTransport('sse');
    onEvent(parsed);
    if (expectedMode === 'KIOSK' && parsed.eventType === 'device_unpaired') {
      closeSource();
      stopPolling();
      void probeSessionOnStreamClose();
    }
  };

  // Mock multi-tab BroadcastChannel mode (unless forceEventSource is set in unit tests)
  if (isMock && !forceEventSource) {
    const audience = expectedMode === 'TEACHER' ? 'teacher' : 'kiosk';
    const acceptBroadcast = (payload: unknown) => {
      if (disposed || !navigator.onLine || !payload || typeof payload !== 'object') return;
      const msg = payload as Partial<MockClassroomBroadcast>;
      if (msg.kind !== 'classroom-stream-event' || msg.audience !== audience) return;
      if (msg.ownerTeacherId !== ownerTeacherId) return;
      if (audience === 'kiosk' && classroomDeviceId && msg.classroomDeviceId !== classroomDeviceId)
        return;
      if (isClassroomEvent(msg.event)) {
        handleParsedEvent(msg.event);
      }
    };

    const channel =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(MOCK_CLASSROOM_CHANNEL)
        : undefined;
    const onChannelMessage = (event: MessageEvent<unknown>) => acceptBroadcast(event.data);
    const onLocalEvent = (event: Event) => acceptBroadcast((event as CustomEvent<unknown>).detail);

    channel?.addEventListener('message', onChannelMessage);
    if (typeof addEventListener === 'function') {
      addEventListener(MOCK_CLASSROOM_LOCAL_EVENT, onLocalEvent);
    }

    // Also keep a lightweight background poll in Mock mode so clock-driven online status & expiries stay fresh
    setTransport(navigator.onLine ? 'sse' : 'offline');
    pollTimer = setInterval(() => {
      if (!disposed && navigator.onLine && (typeof document === 'undefined' || !document.hidden)) {
        void Promise.resolve(onResync()).catch(() => undefined);
      }
    }, pollIntervalMs);

    const onWake = () => {
      if (disposed) return;
      if (!navigator.onLine) {
        setTransport('offline');
        return;
      }
      setTransport('sse');
      if (typeof document === 'undefined' || !document.hidden) {
        void Promise.resolve(onResync()).catch(() => undefined);
      }
    };
    if (typeof addEventListener === 'function') {
      addEventListener('online', onWake);
      addEventListener('offline', onWake);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onWake);
    }

    return () => {
      disposed = true;
      stopPolling();
      channel?.removeEventListener('message', onChannelMessage);
      channel?.close();
      if (typeof removeEventListener === 'function') {
        removeEventListener(MOCK_CLASSROOM_LOCAL_EVENT, onLocalEvent);
        removeEventListener('online', onWake);
        removeEventListener('offline', onWake);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onWake);
      }
    };
  }

  const connectSse = () => {
    if (disposed) return;
    if (!navigator.onLine) {
      closeSource();
      stopPolling();
      setTransport('offline');
      return;
    }
    if (typeof EventSource === 'undefined') {
      startPolling();
      return;
    }
    stopPolling();
    closeSource();
    consecutiveConnectErrors = 0;
    setTransport('connecting');

    const es = new EventSource(url, { withCredentials: true });
    source = es;
    let openedOnce = false;

    const onRawFrame = (raw: Event) => {
      if (disposed || source !== es) return;
      const msg = raw as MessageEvent<unknown>;
      if (typeof msg.data !== 'string' || !msg.data.trim()) return;
      try {
        const parsed: unknown = JSON.parse(msg.data);
        if (isClassroomEvent(parsed)) {
          if (parsed.eventType === 'connected' && openedOnce) {
            void Promise.resolve(onResync()).catch(() => undefined);
          }
          openedOnce = true;
          handleParsedEvent(parsed, msg.lastEventId || undefined);
        }
      } catch {
        // Ignore malformed non-JSON comments or intermediary proxy noise
      }
    };

    es.onopen = () => {
      if (disposed || source !== es) return;
      consecutiveConnectErrors = 0;
      setTransport('sse');
    };

    for (const eventType of CLASSROOM_STREAM_EVENT_TYPES) {
      es.addEventListener(eventType, onRawFrame);
    }
    es.onmessage = onRawFrame;

    es.onerror = () => {
      if (disposed || source !== es) return;
      if (!navigator.onLine) {
        closeSource();
        setTransport('offline');
        return;
      }
      if (es.readyState === EventSource.CLOSED) {
        closeSource();
        void probeSessionOnStreamClose();
        return;
      }
      consecutiveConnectErrors += 1;
      if (consecutiveConnectErrors >= 2) {
        closeSource();
        void probeSessionOnStreamClose();
      }
    };
  };

  connectSse();

  const onOnline = () => {
    if (disposed) return;
    void Promise.resolve(onResync()).catch(() => undefined);
    connectSse();
  };

  const onOffline = () => {
    if (disposed) return;
    closeSource();
    stopPolling();
    setTransport('offline');
  };

  const onVisibilityChange = () => {
    if (disposed || document.hidden || !navigator.onLine) return;
    void Promise.resolve(onResync()).catch(() => undefined);
    if (!source && pollTimer === undefined) {
      connectSse();
    }
  };

  if (typeof addEventListener === 'function') {
    addEventListener('online', onOnline);
    addEventListener('offline', onOffline);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  return () => {
    disposed = true;
    closeSource();
    stopPolling();
    if (typeof removeEventListener === 'function') {
      removeEventListener('online', onOnline);
      removeEventListener('offline', onOffline);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
  };
}
