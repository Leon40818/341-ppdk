import { useCallback, useEffect, useRef } from 'react';
import { api, ApiError } from '../../api/client';
import type { DTO } from '../../api/types';

export type TelemetrySnapshotInput = Omit<DTO['LiveStateUpdateRequest'], 'lastInteractionAt'>;

const THROTTLE_MS = 300;
const HEARTBEAT_MS = 15_000;

function serializeSnapshot(input: TelemetrySnapshotInput): string {
  return JSON.stringify(input);
}

/**
 * Tracks last genuine learner interaction timestamp without resetting it on passive 15s heartbeats,
 * so Teacher A's Idle / Stuck detector reflects real learner inactivity accurately.
 */
export function useInteractionClock(resetKey: string | null) {
  const lastMsRef = useRef(Date.now());

  const touchInteraction = useCallback(() => {
    lastMsRef.current = Date.now();
  }, []);

  useEffect(() => {
    touchInteraction();
  }, [resetKey, touchInteraction]);

  useEffect(() => {
    const onInput = () => {
      lastMsRef.current = Date.now();
    };
    addEventListener('pointerdown', onInput, { passive: true });
    addEventListener('keydown', onInput, { passive: true });
    return () => {
      removeEventListener('pointerdown', onInput);
      removeEventListener('keydown', onInput);
    };
  }, []);

  return { lastMsRef, touchInteraction };
}

/**
 * Throttled (300ms) + 15s heartbeat + visibilitychange wake resync + offline silent pause
 * telemetry emitter for PUT /api/v1/kiosk/live-state (BR-40, MD-15).
 */
export function useKioskTelemetry({
  enabled,
  snapshot,
  lastInteractionMsRef,
  onSyncMismatch,
}: {
  enabled: boolean;
  snapshot: TelemetrySnapshotInput | undefined;
  lastInteractionMsRef: { current: number };
  onSyncMismatch?: (status: number) => void;
}) {
  const latestSnapshotRef = useRef<TelemetrySnapshotInput | undefined>(snapshot);
  latestSnapshotRef.current = snapshot;
  const mismatchRef = useRef(onSyncMismatch);
  mismatchRef.current = onSyncMismatch;

  const lastSentAtRef = useRef(0);
  const lastSentKeyRef = useRef('');
  const inFlightRef = useRef(false);
  const queuedTrailingRef = useRef(false);
  const throttleTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const sendNow = useCallback(
    async (forceHeartbeat = false) => {
      const current = latestSnapshotRef.current;
      if (!enabled || !current || !navigator.onLine) return;
      const serialized = serializeSnapshot(current);
      if (!forceHeartbeat && serialized === lastSentKeyRef.current) return;
      if (inFlightRef.current) {
        queuedTrailingRef.current = true;
        return;
      }

      inFlightRef.current = true;
      lastSentAtRef.current = Date.now();
      const payload: DTO['LiveStateUpdateRequest'] = {
        ...current,
        lastInteractionAt: new Date(lastInteractionMsRef.current || Date.now()).toISOString(),
      };
      try {
        await api.updateKioskLiveState(payload);
        lastSentKeyRef.current = serialized;
      } catch (error) {
        // Offline / rate-limit pauses silently without interrupting the learner.
        if (error instanceof ApiError && (error.status === 401 || error.status === 422)) {
          mismatchRef.current?.(error.status);
        }
      } finally {
        inFlightRef.current = false;
        if (queuedTrailingRef.current && enabled && navigator.onLine) {
          queuedTrailingRef.current = false;
          const wait = Math.max(0, THROTTLE_MS - (Date.now() - lastSentAtRef.current));
          if (throttleTimerRef.current) clearTimeout(throttleTimerRef.current);
          throttleTimerRef.current = setTimeout(() => {
            throttleTimerRef.current = undefined;
            void sendNow(false);
          }, wait);
        }
      }
    },
    [enabled, lastInteractionMsRef],
  );

  const snapshotKey = snapshot ? serializeSnapshot(snapshot) : '';

  useEffect(() => {
    if (!enabled || !snapshotKey || !navigator.onLine) return;
    if (snapshotKey === lastSentKeyRef.current) return;

    const elapsed = Date.now() - lastSentAtRef.current;
    if (throttleTimerRef.current) {
      clearTimeout(throttleTimerRef.current);
      throttleTimerRef.current = undefined;
    }

    if (elapsed >= THROTTLE_MS) {
      void sendNow(false);
    } else {
      throttleTimerRef.current = setTimeout(() => {
        throttleTimerRef.current = undefined;
        void sendNow(false);
      }, THROTTLE_MS - elapsed);
    }
  }, [enabled, snapshotKey, sendNow]);

  useEffect(() => {
    if (!enabled) return;
    const heartbeat = setInterval(() => {
      if (navigator.onLine && !document.hidden) {
        void sendNow(true);
      }
    }, HEARTBEAT_MS);

    const onWakeOrOnline = () => {
      if (navigator.onLine && !document.hidden) {
        lastSentKeyRef.current = '';
        void sendNow(true);
      }
    };

    addEventListener('online', onWakeOrOnline);
    document.addEventListener('visibilitychange', onWakeOrOnline);
    return () => {
      clearInterval(heartbeat);
      if (throttleTimerRef.current) {
        clearTimeout(throttleTimerRef.current);
        throttleTimerRef.current = undefined;
      }
      removeEventListener('online', onWakeOrOnline);
      document.removeEventListener('visibilitychange', onWakeOrOnline);
    };
  }, [enabled, sendNow]);
}
