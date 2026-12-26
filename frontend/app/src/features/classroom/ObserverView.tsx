import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../../api/client';
import type { Bundle, ClassroomDevice, DeviceLiveState, DTO, HelpRequest } from '../../api/types';
import { Button } from '../../components/Button';
import { ErrorDetails } from '../../components/ErrorDetails';
import { Avatar, Icon, Notice } from '../../components/ui';
import { registerContentResources } from '../../media/content-cache';
import { navigate } from '../../routes/navigation';
import { localeBadge } from '../shared/ActivityPresentation';
import {
  ClassroomStatusIcon,
  shouldSurfaceForceRelease,
  useClassroomEvents,
} from './ClassroomEventContext';
import { deriveClassroomDeviceState } from './device-state';
import { LiveScreenMirror } from './LiveScreenMirror';
import {
  ObserverSwitcherBar,
  resolveAdjacentObserverDeviceId,
  shouldIgnoreObserverShortcut,
  sortDevicesForObserverSwitcher,
} from './ObserverSwitcherBar';

function FullscreenGlyph({ active }: { active: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      {active ? (
        <path
          d="M7.5 3.5v4h-4M12.5 3.5v4h4M7.5 16.5v-4h-4M12.5 16.5v-4h4"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <path
          d="M3.5 7.5v-4h4M16.5 7.5v-4h-4M3.5 12.5v4h4M16.5 12.5v4h-4"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

/**
 * Full-viewport `100dvh` Silent Theater Observer (`UX2-07`) with `ObserverSwitcherBar`,
 * `<50ms` `bundleCache`-backed switching, `[`/`]`/`Esc` shortcuts, inline actions, and Fullscreen API.
 */
export function ObserverView({ classroomDeviceId }: { classroomDeviceId: string }) {
  const {
    devices,
    loading: devicesLoading,
    error: streamError,
    lastEvent,
    bundleCache,
    cacheBundle,
    ensureBundleCached,
    idleThresholdSec,
    serverTimeOffsetMs,
    alertSoundEnabled,
    setAlertSoundEnabled,
    soundNeedsTap,
    unlockAlertSound,
    acknowledgeHelp,
    resolveHelp,
    upsertDeviceLocally,
    reloadDevices,
  } = useClassroomEvents();

  const theaterRef = useRef<HTMLDivElement>(null);
  const snapshotSeqRef = useRef(0);
  const attemptedSnapshotIdRef = useRef<string | null>(null);
  const [snapshot, setSnapshot] = useState<DTO['DeviceObservationSnapshot']>();
  const [unpaired, setUnpaired] = useState(false);
  const [snapshotLoading, setSnapshotLoading] = useState(false);
  const [error, setError] = useState<Error>();
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const streamDevice: ClassroomDevice | undefined = devices.find(
    (d) => d.classroomDeviceId === classroomDeviceId,
  );
  const matchingSnapshot =
    snapshot && snapshot.device.classroomDeviceId === classroomDeviceId ? snapshot : undefined;

  const loadSnapshot = useCallback(
    async (targetDeviceId: string) => {
      const seq = ++snapshotSeqRef.current;
      attemptedSnapshotIdRef.current = targetDeviceId;
      setError(undefined);
      setSnapshotLoading(true);
      try {
        const data = await api.deviceSnapshot(targetDeviceId);
        if (seq !== snapshotSeqRef.current) return;
        if (data.bundle) {
          for (const act of data.bundle.activities) {
            registerContentResources(act.resources);
          }
          cacheBundle(data.bundle);
        }
        setUnpaired(false);
        setSnapshot(data);
        upsertDeviceLocally(data.device);
      } catch (e) {
        if (seq !== snapshotSeqRef.current) return;
        if (e instanceof ApiError && e.status === 404) {
          setUnpaired(true);
          setSnapshot(undefined);
        } else {
          setError(e instanceof Error ? e : new Error('Observation snapshot could not be loaded.'));
        }
      } finally {
        if (seq === snapshotSeqRef.current) {
          setSnapshotLoading(false);
        }
      }
    },
    [cacheBundle, upsertDeviceLocally],
  );

  // Reset per-device transient UI state on instant tablet switch (never flash loading when cached!)
  useEffect(() => {
    snapshotSeqRef.current += 1;
    attemptedSnapshotIdRef.current = null;
    setUnpaired(false);
    setError(undefined);
    setActionError('');
    setSnapshotLoading(false);
  }, [classroomDeviceId]);

  const activeContextId = streamDevice?.currentContext?.contextId ?? null;
  const cachedBundle = activeContextId ? bundleCache[activeContextId] : undefined;

  // Instant <50ms switching: reuse bundleCache when present; fetch at most once on direct deep-link miss
  useEffect(() => {
    if (unpaired) return;
    if (!streamDevice) {
      if (
        !devicesLoading &&
        !matchingSnapshot &&
        !snapshotLoading &&
        !error &&
        attemptedSnapshotIdRef.current !== classroomDeviceId
      ) {
        void loadSnapshot(classroomDeviceId);
      }
      return;
    }
    if (activeContextId && !cachedBundle) {
      void ensureBundleCached(classroomDeviceId, activeContextId);
    }
  }, [
    activeContextId,
    cachedBundle,
    classroomDeviceId,
    devicesLoading,
    ensureBundleCached,
    error,
    loadSnapshot,
    matchingSnapshot,
    snapshotLoading,
    streamDevice,
    unpaired,
  ]);

  // Clear immediately when this tablet is unpaired from another tab or Kiosk unpair-self
  useEffect(() => {
    if (
      lastEvent?.eventType === 'device_unpaired' &&
      lastEvent.classroomDeviceId === classroomDeviceId
    ) {
      setUnpaired(true);
      setSnapshot(undefined);
    }
  }, [classroomDeviceId, lastEvent]);

  // 1-second clock for accurate Idle / Stuck & 8-second Force Release escalation display
  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  // Track browser native Fullscreen state
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const nowServerMs = nowMs + serverTimeOffsetMs;
  const switcherEntries = useMemo(
    () =>
      sortDevicesForObserverSwitcher(devices, {
        idleThresholdSec,
        nowServerMs,
        bundleCache,
      }),
    [bundleCache, devices, idleThresholdSec, nowServerMs],
  );
  const orderedDeviceIds = useMemo(
    () => switcherEntries.map((entry) => entry.device.classroomDeviceId),
    [switcherEntries],
  );

  const selectTablet = useCallback((nextId: string) => {
    navigate('/teacher/classroom/observe/' + encodeURIComponent(nextId));
  }, []);

  // Keyboard shortcuts: `[` prev tablet, `]` next tablet, `Esc` back to Classroom (when not exiting fullscreen/dialog)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (shouldIgnoreObserverShortcut(event.target)) return;
      if (typeof document !== 'undefined' && document.querySelector('dialog[open]')) return;
      if (event.key === '[') {
        const prevId = resolveAdjacentObserverDeviceId(orderedDeviceIds, classroomDeviceId, 'prev');
        if (prevId) {
          event.preventDefault();
          selectTablet(prevId);
        }
      } else if (event.key === ']') {
        const nextId = resolveAdjacentObserverDeviceId(orderedDeviceIds, classroomDeviceId, 'next');
        if (nextId) {
          event.preventDefault();
          selectTablet(nextId);
        }
      } else if (event.key === 'Escape') {
        if (typeof document !== 'undefined' && document.fullscreenElement) return;
        event.preventDefault();
        navigate('/teacher/classroom');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [classroomDeviceId, orderedDeviceIds, selectTablet]);

  const fullscreenSupported =
    typeof document !== 'undefined' && Boolean(document.fullscreenEnabled);

  async function toggleFullscreen() {
    if (!fullscreenSupported) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        const host = theaterRef.current?.closest('.observer-theater-root') ?? theaterRef.current;
        if (host && 'requestFullscreen' in host) {
          await (host as HTMLElement).requestFullscreen();
        }
      }
    } catch {
      // Ignore fullscreen rejection if user gesture policy declines
    }
  }

  const device = unpaired ? undefined : (streamDevice ?? matchingSnapshot?.device);
  const liveState: DeviceLiveState | null = streamDevice
    ? streamDevice.liveState
    : (matchingSnapshot?.liveState ?? null);
  const openHelp: HelpRequest | null = streamDevice
    ? streamDevice.openHelpRequest
    : (matchingSnapshot?.openHelpRequest ?? null);

  if ((devicesLoading || snapshotLoading) && !device) {
    return (
      <main className="observer-theater-main">
        <h1>Live tablet observation</h1>
        <p role="status">Opening live read-only observation…</p>
      </main>
    );
  }

  if (error && !device) {
    return (
      <main className="observer-theater-main">
        <h1>Tablet observation unavailable</h1>
        <Notice
          title="Tablet observation unavailable"
          tone="danger"
          action={<Button onClick={() => void loadSnapshot(classroomDeviceId)}>Retry</Button>}
        >
          <ErrorDetails error={error} />
        </Notice>
      </main>
    );
  }

  if (!device) {
    return (
      <main className="observer-theater-main">
        <h1>Tablet is no longer paired</h1>
        <Notice
          title="Tablet is no longer paired"
          tone="info"
          action={
            <Button variant="secondary" onClick={() => navigate('/teacher/classroom')}>
              Back to Classroom
            </Button>
          }
        >
          This tablet was unpaired from your classroom.
        </Notice>
      </main>
    );
  }

  const bundle: Bundle | null =
    cachedBundle ??
    (device.currentContext?.contextId &&
    matchingSnapshot?.bundle?.contextId === device.currentContext.contextId
      ? matchingSnapshot.bundle
      : null);

  const fsm = deriveClassroomDeviceState(device, { idleThresholdSec, nowServerMs, bundle });
  const activeOpenHelp = openHelp && openHelp.status !== 'RESOLVED' ? openHelp : null;
  const midActivityHelp =
    activeOpenHelp &&
    activeOpenHelp.reason !== 'session_stopped' &&
    activeOpenHelp.reason !== 'all_ended'
      ? activeOpenHelp
      : null;
  const canForceRelease = shouldSurfaceForceRelease(
    device.releaseRequestedAt,
    device.online,
    nowServerMs,
  );
  const lastSeenSeconds = Math.max(
    0,
    Math.floor((nowServerMs - Date.parse(device.lastSeenAt)) / 1000),
  );

  async function handleRelease(force: boolean) {
    if (actionBusy || !device) return;
    setActionBusy(true);
    setActionError('');
    try {
      const updated =
        device.currentContext?.status === 'PREPARED' && !force
          ? await api.cancelDeviceAssignment(device.classroomDeviceId)
          : await api.releaseClassroomDevice(device.classroomDeviceId, { force });
      upsertDeviceLocally(updated);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        await reloadDevices();
      } else {
        setActionError(e instanceof Error ? e.message : 'Could not release tablet.');
      }
    } finally {
      setActionBusy(false);
    }
  }

  async function handleHelpAction(kind: 'ack' | 'resolve') {
    if (actionBusy || !activeOpenHelp) return;
    setActionBusy(true);
    setActionError('');
    try {
      if (kind === 'ack') await acknowledgeHelp(activeOpenHelp.helpRequestId);
      else await resolveHelp(activeOpenHelp.helpRequestId);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Help alert could not be updated.');
    } finally {
      setActionBusy(false);
    }
  }

  return (
    <div
      ref={theaterRef}
      className="observer-shell observer-theater-shell"
      data-testid="observer-theater-shell"
      data-fsm-state={fsm.id}
      data-fsm-channel={fsm.channel}
    >
      <header className="observer-theater-header">
        <div className="observer-toolbar">
          <div className="observer-toolbar-left">
            <Button variant="secondary" onClick={() => navigate('/teacher/classroom')}>
              Back to Classroom
            </Button>
            <div className="observer-identity">
              {device.currentStudent && <Avatar avatarKey={device.currentStudent.avatarKey} />}
              <div>
                <div className="activity-row-heading">
                  <h1>
                    {device.label}
                    {device.currentStudent ? ` · ${device.currentStudent.alias}` : ''}
                  </h1>
                  {device.currentStudent && (
                    <span className="badge locale-badge">
                      {localeBadge(device.currentStudent.language)}
                    </span>
                  )}
                  <span
                    className={`badge classroom-pill classroom-pill--${fsm.channel}`}
                    data-testid={fsm.isIdle ? 'observer-idle-pill' : 'observer-fsm-pill'}
                  >
                    {(fsm.id === 'SESSION_STOPPED' || fsm.id === 'HELP_WAITING') && (
                      <span className="classroom-pulse-dot" aria-hidden="true" />
                    )}
                    <ClassroomStatusIcon kind={fsm.icon} size={14} />
                    {fsm.label}
                  </span>
                  {fsm.resumedHelp && (
                    <span className="badge classroom-pill classroom-pill--ack classroom-pill--resumed">
                      <ClassroomStatusIcon kind="resumed" size={13} />
                      Asked help · Resumed
                    </span>
                  )}
                  <span className="badge classroom-pill--readonly">Read-only · Silent</span>
                </div>
                <p className="muted">
                  {device.online
                    ? `${fsm.subtitle} · Last interaction ${fsm.idleSeconds}s ago`
                    : `Connection paused · Last seen ${lastSeenSeconds}s ago`}
                </p>
              </div>
            </div>
          </div>

          <div className="observer-toolbar-right">
            {fsm.resumedHelp ? (
              <Button
                variant="quiet"
                pending={actionBusy}
                onClick={() => void handleHelpAction('resolve')}
              >
                Dismiss
              </Button>
            ) : (
              <>
                {midActivityHelp && midActivityHelp.status === 'OPEN' && (
                  <Button pending={actionBusy} onClick={() => void handleHelpAction('ack')}>
                    Acknowledge
                  </Button>
                )}
                {midActivityHelp && midActivityHelp.status === 'ACKNOWLEDGED' && (
                  <Button
                    variant="secondary"
                    pending={actionBusy}
                    onClick={() => void handleHelpAction('resolve')}
                  >
                    Mark helped
                  </Button>
                )}
              </>
            )}

            {device.currentContext?.status === 'PREPARED' && (
              <Button
                variant="secondary"
                pending={actionBusy}
                onClick={() => void handleRelease(false)}
              >
                Cancel dispatch
              </Button>
            )}
            {device.currentContext?.status === 'ACTIVE' && !device.releaseRequestedAt && (
              <Button
                variant={
                  fsm.id === 'SESSION_STOPPED' || fsm.id === 'SESSION_ALL_DONE'
                    ? 'primary'
                    : 'secondary'
                }
                pending={actionBusy}
                onClick={() => void handleRelease(false)}
              >
                {fsm.id === 'SESSION_ALL_DONE' ? 'Finish & release' : 'End & release'}
              </Button>
            )}
            {device.currentContext?.status === 'ACTIVE' &&
              device.releaseRequestedAt &&
              !canForceRelease && <span className="badge">Ending session…</span>}
            {device.currentContext?.status === 'ACTIVE' &&
              device.releaseRequestedAt &&
              canForceRelease && (
                <Button
                  variant="danger"
                  pending={actionBusy}
                  onClick={() => void handleRelease(true)}
                >
                  Force release now
                </Button>
              )}

            <Button
              variant="quiet"
              aria-pressed={alertSoundEnabled}
              aria-label={`Alert sound ${alertSoundEnabled ? 'on' : 'off'}`}
              onClick={() => setAlertSoundEnabled(!alertSoundEnabled)}
            >
              <Icon name={alertSoundEnabled ? 'sound' : 'sound-off'} size={16} />
              {alertSoundEnabled ? 'Sound' : 'Muted'}
            </Button>
            {soundNeedsTap && (
              <Button
                variant="secondary"
                className="classroom-sound-unlock"
                onClick={unlockAlertSound}
              >
                Tap to enable sound
              </Button>
            )}
            {fullscreenSupported && (
              <Button
                variant="quiet"
                aria-pressed={isFullscreen}
                onClick={() => void toggleFullscreen()}
              >
                <FullscreenGlyph active={isFullscreen} />
                {isFullscreen ? 'Exit full screen' : 'Full screen'}
              </Button>
            )}
          </div>
        </div>

        <ObserverSwitcherBar
          entries={switcherEntries}
          activeDeviceId={device.classroomDeviceId}
          onSelect={selectTablet}
        />
      </header>

      <main className="observer-theater-main" aria-label={`Live observation of ${device.label}`}>
        {streamError && (
          <Notice
            title="Live observation paused"
            tone="danger"
            action={<Button onClick={() => void reloadDevices()}>Retry</Button>}
          >
            <ErrorDetails error={streamError} />
          </Notice>
        )}

        {actionError && (
          <Notice title="Action not confirmed" tone="warning" live="alert">
            {actionError}
          </Notice>
        )}

        {!device.online && (
          <Notice title={`Connection paused · Last seen ${lastSeenSeconds}s ago`} tone="warning">
            Showing the latest screen reported before Wi-Fi paused. The learner can continue
            completing saved activities locally.
          </Notice>
        )}

        {activeOpenHelp && (
          <Notice
            title={(() => {
              const target = device.currentStudent?.alias ?? device.label;
              if (activeOpenHelp.reason === 'session_stopped') {
                return `${target} stopped practice and is waiting for you`;
              }
              if (activeOpenHelp.reason === 'all_ended') {
                return `${target} finished all planned activities`;
              }
              if (activeOpenHelp.studentResumedAt) {
                return `${target} asked for help earlier and resumed learning`;
              }
              return activeOpenHelp.status === 'ACKNOWLEDGED'
                ? `${target} sees "Your teacher is on the way"`
                : `${target} tapped Ask teacher`;
            })()}
            tone={
              activeOpenHelp.reason === 'all_ended' ||
              activeOpenHelp.studentResumedAt ||
              activeOpenHelp.status === 'ACKNOWLEDGED'
                ? 'info'
                : 'warning'
            }
          >
            {(() => {
              if (activeOpenHelp.reason === 'session_stopped') {
                return 'Completed responses are submitted and remaining activities are locked. Tap End & release to return this tablet to Standby.';
              }
              if (activeOpenHelp.reason === 'all_ended') {
                return 'All completed activities are submitted. Tap Finish & release to return this tablet to Standby.';
              }
              if (activeOpenHelp.studentResumedAt) {
                return 'The learner returned to their activity on their own. Check in when ready, then tap Dismiss.';
              }
              return `Reason: ${activeOpenHelp.reason.replace(/_/g, ' ')}. Use Acknowledge to reassure the learner while walking over, then Mark helped once finished.`;
            })()}
          </Notice>
        )}

        <div className="observer-viewport panel" data-testid="observer-mirror-surface">
          <LiveScreenMirror
            device={device}
            liveState={liveState}
            bundle={bundle}
            fsm={fsm}
            lastSeenSeconds={lastSeenSeconds}
          />
        </div>
      </main>
    </div>
  );
}
