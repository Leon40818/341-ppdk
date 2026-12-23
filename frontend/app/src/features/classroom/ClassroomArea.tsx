import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { api, ApiError } from '../../api/client';
import type { ClassroomDevice, DTO, Student } from '../../api/types';
import { Button } from '../../components/Button';
import { ErrorDetails } from '../../components/ErrorDetails';
import {
  Avatar,
  Dialog,
  FieldValidationCallout,
  Icon,
  Identity,
  Notice,
  Panel,
} from '../../components/ui';
import { navigate } from '../../routes/navigation';
import { localeBadge } from '../shared/ActivityPresentation';
import { AssignTabletsDialog } from './AssignTabletsDialog';
import {
  computeDeviceIdleStatus,
  shouldSurfaceForceRelease,
  useClassroomEvents,
  type IdleThresholdSec,
} from './ClassroomEventContext';
import { ObserverView } from './ObserverView';

const IDLE_CHOICES: readonly { label: string; value: IdleThresholdSec }[] = [
  { label: '60s', value: 60 },
  { label: '90s', value: 90 },
  { label: '120s', value: 120 },
  { label: 'Off', value: null },
];

function safeDecode(segment: string) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function ClassroomArea({ path }: { path: string }) {
  const pathname = path.split('?')[0];
  const observeMatch = pathname.match(/^\/teacher\/classroom\/observe\/([^/]+)$/);
  if (observeMatch) {
    return <ObserverView key={observeMatch[1]} classroomDeviceId={safeDecode(observeMatch[1])} />;
  }
  return <ClassroomMonitorWall />;
}

export function ClassroomMonitorWall() {
  const {
    devices,
    maxPairedDevices,
    serverTimeOffsetMs,
    loading,
    error,
    idleThresholdSec,
    setIdleThresholdSec,
    reloadDevices,
    upsertDeviceLocally,
    removeDeviceLocally,
    acknowledgeHelp,
    resolveHelp,
  } = useClassroomEvents();

  const [pairingOpen, setPairingOpen] = useState(false);
  const [renamingDevice, setRenamingDevice] = useState<ClassroomDevice>();
  const [unpairingDevice, setUnpairingDevice] = useState<ClassroomDevice>();
  const [assigningDeviceId, setAssigningDeviceId] = useState<string>();
  const [pickerStudents, setPickerStudents] = useState<Student[]>();
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerError, setPickerError] = useState('');
  const [busyDeviceId, setBusyDeviceId] = useState<string>();
  const [wallNotice, setWallNotice] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const nowServerMs = nowMs + serverTimeOffsetMs;
  const activeCount = devices.filter((d) => d.currentContext !== null).length;
  const standbyCount = devices.length - activeCount;

  async function openAssignForTablet(deviceIdValue?: string) {
    setPickerLoading(true);
    setPickerError('');
    try {
      const page = await api.students({ page: 0, pageSize: 50, includeArchived: false });
      if (page.items.length === 0) {
        setPickerError(
          'Add at least one student and arrange 1–3 activities before assigning a tablet.',
        );
        return;
      }
      setAssigningDeviceId(deviceIdValue);
      setPickerStudents(page.items);
    } catch (e) {
      setPickerError(e instanceof Error ? e.message : 'Students could not be loaded.');
    } finally {
      setPickerLoading(false);
    }
  }

  async function handleReleaseOrCancel(device: ClassroomDevice, force: boolean) {
    if (busyDeviceId) return;
    setBusyDeviceId(device.classroomDeviceId);
    setWallNotice('');
    try {
      const updated =
        device.currentContext?.status === 'PREPARED' && !force
          ? await api.cancelDeviceAssignment(device.classroomDeviceId)
          : await api.releaseClassroomDevice(device.classroomDeviceId, { force });
      upsertDeviceLocally(updated);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        await reloadDevices();
        setWallNotice('Tablet status updated just before that action. Refreshed live state.');
      } else {
        setWallNotice(e instanceof Error ? e.message : 'Tablet release could not be confirmed.');
      }
    } finally {
      setBusyDeviceId(undefined);
    }
  }

  async function handleHelp(device: ClassroomDevice, kind: 'ack' | 'resolve') {
    if (busyDeviceId || !device.openHelpRequest) return;
    setBusyDeviceId(device.classroomDeviceId);
    setWallNotice('');
    try {
      if (kind === 'ack') await acknowledgeHelp(device.openHelpRequest.helpRequestId);
      else await resolveHelp(device.openHelpRequest.helpRequestId);
    } catch (e) {
      setWallNotice(e instanceof Error ? e.message : 'Help status could not be updated.');
    } finally {
      setBusyDeviceId(undefined);
    }
  }

  return (
    <>
      <Identity
        title="Classroom"
        subtitle={`Pair up to ${maxPairedDevices} student tablets, dispatch activities, and observe live progress silently.`}
      >
        <div className="actions">
          {devices.length > 0 && standbyCount > 0 && (
            <Button
              variant="secondary"
              pending={pickerLoading}
              onClick={() => void openAssignForTablet(undefined)}
            >
              Assign to tablets
            </Button>
          )}
          <Button onClick={() => setPairingOpen(true)}>Pair a tablet</Button>
        </div>
      </Identity>

      <div className="classroom-summary-bar panel" role="region" aria-label="Classroom summary">
        <div className="classroom-summary-stats">
          <span>
            <strong>
              {devices.length} of {maxPairedDevices}
            </strong>{' '}
            tablets paired
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong>{activeCount}</strong> learning
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong>{standbyCount}</strong> on Standby
          </span>
        </div>

        <div className="classroom-idle-control" role="group" aria-label="Idle alert threshold">
          <span className="muted">Idle alert:</span>
          {IDLE_CHOICES.map((choice) => (
            <Button
              key={choice.label}
              variant="quiet"
              aria-pressed={idleThresholdSec === choice.value}
              aria-label={`Idle alert ${choice.label}`}
              onClick={() => setIdleThresholdSec(choice.value)}
            >
              {choice.label}
            </Button>
          ))}
        </div>
      </div>

      {wallNotice && (
        <Notice title="Classroom update" tone="warning" live="status">
          {wallNotice}
        </Notice>
      )}
      {pickerError && (
        <Notice title="Cannot assign yet" tone="warning" live="alert">
          {pickerError}
        </Notice>
      )}

      {loading && devices.length === 0 && <p role="status">Loading paired classroom tablets…</p>}

      {error && (
        <Notice
          title="Classroom tablets unavailable"
          tone="danger"
          action={<Button onClick={() => void reloadDevices()}>Retry</Button>}
        >
          <ErrorDetails error={error} />
        </Notice>
      )}

      {!loading && !error && devices.length === 0 && (
        <Panel className="classroom-empty-panel">
          <div className="centered-task">
            <Icon name="device" size={72} />
            <h2>Pair your first student tablet</h2>
            <p className="muted">
              Scan a QR code with a student tablet’s camera or type a 6-character code on{' '}
              <code>/pair</code>. Tablets stay paired for the 12-hour school day across student
              rotations.
            </p>
            <Button onClick={() => setPairingOpen(true)}>Pair a tablet</Button>
          </div>
        </Panel>
      )}

      {devices.length > 0 && (
        <div className="classroom-monitor-grid" data-testid="classroom-monitor-grid">
          {devices.map((device) => (
            <ClassroomDeviceCard
              key={device.classroomDeviceId}
              device={device}
              idleThresholdSec={idleThresholdSec}
              nowServerMs={nowServerMs}
              busy={busyDeviceId === device.classroomDeviceId}
              onObserve={() =>
                navigate(
                  '/teacher/classroom/observe/' + encodeURIComponent(device.classroomDeviceId),
                )
              }
              onAssign={() => void openAssignForTablet(device.classroomDeviceId)}
              onRelease={(force) => void handleReleaseOrCancel(device, force)}
              onHelp={(kind) => void handleHelp(device, kind)}
              onRename={() => setRenamingDevice(device)}
              onUnpair={() => setUnpairingDevice(device)}
            />
          ))}
        </div>
      )}

      {pairingOpen && (
        <PairTabletDialog
          pairedCount={devices.length}
          maxPairedDevices={maxPairedDevices}
          onClose={() => setPairingOpen(false)}
        />
      )}

      {renamingDevice && (
        <RenameDeviceDialog
          device={renamingDevice}
          onClose={() => setRenamingDevice(undefined)}
          onRenamed={(updated) => {
            upsertDeviceLocally(updated);
            setRenamingDevice(undefined);
          }}
        />
      )}

      {unpairingDevice && (
        <UnpairDeviceDialog
          device={unpairingDevice}
          onClose={() => setUnpairingDevice(undefined)}
          onUnpaired={(idValue) => {
            removeDeviceLocally(idValue);
            setUnpairingDevice(undefined);
          }}
        />
      )}

      {pickerStudents && (
        <AssignTabletsDialog
          students={pickerStudents}
          preselectedDeviceId={assigningDeviceId}
          onClose={() => {
            setPickerStudents(undefined);
            setAssigningDeviceId(undefined);
          }}
          onDispatched={() => void reloadDevices()}
        />
      )}
    </>
  );
}

function ClassroomDeviceCard({
  device,
  idleThresholdSec,
  nowServerMs,
  busy,
  onObserve,
  onAssign,
  onRelease,
  onHelp,
  onRename,
  onUnpair,
}: {
  device: ClassroomDevice;
  idleThresholdSec: IdleThresholdSec;
  nowServerMs: number;
  busy: boolean;
  onObserve: () => void;
  onAssign: () => void;
  onRelease: (force: boolean) => void;
  onHelp: (kind: 'ack' | 'resolve') => void;
  onRename: () => void;
  onUnpair: () => void;
}) {
  const { isIdle, idleSeconds } = computeDeviceIdleStatus(device, idleThresholdSec, nowServerMs);
  const canForceRelease = shouldSurfaceForceRelease(
    device.releaseRequestedAt,
    device.online,
    nowServerMs,
  );
  const lastSeenSeconds = Math.max(
    0,
    Math.floor((nowServerMs - Date.parse(device.lastSeenAt)) / 1000),
  );

  const screen = device.liveState?.screen;
  const openHelp = device.openHelpRequest;
  let statusPill = { text: 'Standby', className: 'classroom-pill--neutral' };

  if (!device.online) {
    statusPill = { text: 'Offline', className: 'classroom-pill--offline' };
  } else if (openHelp && openHelp.status === 'OPEN') {
    statusPill = { text: 'Needs help', className: 'classroom-pill--help' };
  } else if (openHelp && openHelp.status === 'ACKNOWLEDGED') {
    statusPill = { text: 'Help acknowledged', className: 'classroom-pill--info' };
  } else if (isIdle) {
    statusPill = { text: `Idle ${idleSeconds}s`, className: 'classroom-pill--idle' };
  } else if (device.currentContext?.status === 'PREPARED' || screen === 'PREPARING') {
    statusPill = { text: 'Preparing…', className: 'classroom-pill--info' };
  } else if (screen === 'BREAK') {
    statusPill = { text: 'On break', className: 'classroom-pill--neutral' };
  } else if (screen === 'RESULT') {
    statusPill = { text: 'Finished activity', className: 'classroom-pill--ok' };
  } else if (screen === 'PLAN' && device.currentContext) {
    statusPill = { text: 'Ready', className: 'classroom-pill--ok' };
  } else if (device.currentContext?.status === 'ACTIVE') {
    statusPill = { text: 'Active', className: 'classroom-pill--ok' };
  }

  let progressLine = 'Ready for student assignment';
  if (device.currentContext) {
    if (device.currentContext.status === 'PREPARED' || screen === 'PREPARING') {
      progressLine = `Downloading ${device.currentContext.plannedActivityCount} planned ${
        device.currentContext.plannedActivityCount === 1 ? 'activity' : 'activities'
      }…`;
    } else if (
      device.liveState?.activityId &&
      device.liveState.itemIndex !== null &&
      device.liveState.itemIndex !== undefined &&
      device.liveState.itemCount !== null &&
      device.liveState.itemCount !== undefined
    ) {
      progressLine = `${device.liveState.activityId} · Question ${
        device.liveState.itemIndex + 1
      } of ${device.liveState.itemCount}`;
    } else if (screen === 'RESULT' && device.liveState?.resultSummary) {
      const rs = device.liveState.resultSummary;
      progressLine = `Result: ${rs.state.replace(/_/g, ' ')}`;
    } else if (screen === 'PLAN') {
      progressLine = `Your activities (${device.currentContext.plannedActivityCount} planned)`;
    } else {
      progressLine = `Session active (${device.currentContext.plannedActivityCount} planned)`;
    }
  }

  return (
    <article
      className={[
        'classroom-device-card panel',
        openHelp && openHelp.status === 'OPEN' && 'has-open-help',
        isIdle && 'is-idle',
        !device.online && 'is-offline',
      ]
        .filter(Boolean)
        .join(' ')}
      data-testid={`classroom-device-card-${device.classroomDeviceId}`}
    >
      <div className="classroom-card-top">
        <div className="classroom-card-label">
          <span
            className={`kiosk-status-dot ${device.online ? 'is-online' : 'is-offline'}`}
            aria-hidden="true"
          />
          <h2>{device.label}</h2>
        </div>
        <span className={`badge ${statusPill.className}`}>{statusPill.text}</span>
      </div>

      {device.currentStudent ? (
        <div className="classroom-card-student">
          <Avatar avatarKey={device.currentStudent.avatarKey} />
          <div>
            <div className="activity-row-heading">
              <strong>{device.currentStudent.alias}</strong>
              <span className="badge locale-badge">
                {localeBadge(device.currentStudent.language)}
              </span>
            </div>
            <p className="muted">{progressLine}</p>
          </div>
        </div>
      ) : (
        <div className="classroom-card-standby">
          <p className="muted">{progressLine}</p>
        </div>
      )}

      <p className="classroom-card-freshness muted">
        {(() => {
          if (!device.online) return `Connection paused · Last seen ${lastSeenSeconds}s ago`;
          if (device.currentContext?.status === 'ACTIVE' && device.liveState) {
            return `Last interaction ${idleSeconds}s ago`;
          }
          return 'Connected · Live';
        })()}
      </p>

      {device.releaseRequestedAt && canForceRelease && (
        <p className="classroom-force-hint">
          Tablet has not confirmed release yet. Force release frees this slot immediately while
          keeping offline attempts uploadable on reconnect.
        </p>
      )}

      <div className="classroom-card-actions">
        <Button variant="secondary" disabled={busy} onClick={onObserve}>
          Observe
        </Button>

        {openHelp && openHelp.status === 'OPEN' && (
          <Button pending={busy} onClick={() => onHelp('ack')}>
            Acknowledge
          </Button>
        )}
        {openHelp && openHelp.status === 'ACKNOWLEDGED' && (
          <Button variant="quiet" pending={busy} onClick={() => onHelp('resolve')}>
            Resolve help
          </Button>
        )}

        {!device.currentContext && (
          <Button disabled={busy} onClick={onAssign}>
            Assign student
          </Button>
        )}

        {device.currentContext?.status === 'PREPARED' && (
          <Button variant="secondary" pending={busy} onClick={() => onRelease(false)}>
            Cancel dispatch
          </Button>
        )}

        {device.currentContext?.status === 'ACTIVE' && !device.releaseRequestedAt && (
          <Button variant="secondary" pending={busy} onClick={() => onRelease(false)}>
            End &amp; release
          </Button>
        )}

        {device.currentContext?.status === 'ACTIVE' &&
          device.releaseRequestedAt &&
          !canForceRelease && <span className="badge">Ending…</span>}

        {device.currentContext?.status === 'ACTIVE' &&
          device.releaseRequestedAt &&
          canForceRelease && (
            <Button variant="danger" pending={busy} onClick={() => onRelease(true)}>
              Force release now
            </Button>
          )}
      </div>

      <div className="classroom-card-secondary">
        <Button
          variant="quiet"
          disabled={busy}
          aria-label={`Rename ${device.label}`}
          onClick={onRename}
        >
          Rename
        </Button>
        <Button
          variant="quiet"
          disabled={busy}
          aria-label={`Unpair ${device.label}`}
          onClick={onUnpair}
        >
          Unpair
        </Button>
      </div>
    </article>
  );
}

function PairTabletDialog({
  pairedCount,
  maxPairedDevices,
  onClose,
}: {
  pairedCount: number;
  maxPairedDevices: number;
  onClose: () => void;
}) {
  const { lastEvent } = useClassroomEvents();
  const [issued, setIssued] = useState<DTO['PairingTokenIssued']>();
  const [busy, setBusy] = useState(false);
  const [limitReached, setLimitReached] = useState(pairedCount >= maxPairedDevices);
  const [error, setError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pairedEventDetected, setPairedEventDetected] = useState(false);
  const [copyStatus, setCopyStatus] = useState<{ code: string; link: string }>({
    code: '',
    link: '',
  });
  const initialCountRef = useRef(pairedCount);
  const invitationStartedAtRef = useRef(Date.now());
  const activeTokenIdRef = useRef<string | undefined>(undefined);
  const lastCopyRef = useRef('');
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const newlyPairedCount = Math.max(
    pairedEventDetected ? 1 : 0,
    pairedCount - initialCountRef.current,
  );

  const createInvitation = useCallback(async () => {
    setBusy(true);
    setError('');
    setLimitReached(false);
    setPairedEventDetected(false);
    invitationStartedAtRef.current = Date.now();
    const previousId = activeTokenIdRef.current;
    activeTokenIdRef.current = undefined;
    if (previousId) {
      await api.revokePairingToken(previousId).catch(() => undefined);
    }
    try {
      const next = await api.issuePairingToken({});
      activeTokenIdRef.current = next.tokenId;
      setIssued(next);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.problem.code === 'DEVICE_LIMIT_REACHED') {
        setLimitReached(true);
        setIssued(undefined);
      } else {
        setError(e instanceof Error ? e.message : 'Pairing code could not be generated.');
      }
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (pairedCount >= maxPairedDevices) {
      setLimitReached(true);
      return;
    }
    void createInvitation();
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      const unconsumed = activeTokenIdRef.current;
      activeTokenIdRef.current = undefined;
      if (unconsumed) {
        void api.revokePairingToken(unconsumed).catch(() => undefined);
      }
    };
  }, [createInvitation, maxPairedDevices]);

  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  // Detect live device_paired events even on BR-43 same-teacher re-pair where total pairedCount stays flat
  useEffect(() => {
    if (
      lastEvent?.eventType === 'device_paired' &&
      Date.parse(lastEvent.occurredAt) >= invitationStartedAtRef.current - 5000
    ) {
      setPairedEventDetected(true);
    }
  }, [lastEvent]);

  // Clear activeTokenIdRef once redeemed so closing modal doesn't revoke a consumed token
  useEffect(() => {
    if (newlyPairedCount > 0) {
      activeTokenIdRef.current = undefined;
    }
  }, [newlyPairedCount]);

  const fullUrl = useMemo(() => {
    if (!issued) return '';
    const origin = typeof location !== 'undefined' ? location.origin : 'https://localhost:43429';
    return `${origin}${issued.pairUrlPath}`;
  }, [issued]);

  const remainingMs = issued ? Date.parse(issued.expiresAt) - nowMs : 0;
  const expired = Boolean(issued && remainingMs <= 0);

  async function copyValue(text: string, target: 'code' | 'link') {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      ok = false;
    }
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    let message = ok ? 'Copied' : 'Copy failed';
    if (message === lastCopyRef.current) message += '\u00A0';
    lastCopyRef.current = message;
    setCopyStatus({
      code: target === 'code' ? message : '',
      link: target === 'link' ? message : '',
    });
    copyTimerRef.current = setTimeout(() => setCopyStatus({ code: '', link: '' }), 2200);
  }

  return (
    <Dialog
      title="Pair a student tablet"
      size="wide"
      surfaceId="S-22"
      busy={busy}
      onClose={onClose}
    >
      <div className="stack">
        {limitReached && (
          <Notice
            title={`Maximum ${maxPairedDevices} paired tablets reached`}
            tone="warning"
            live="alert"
          >
            Your classroom already has {maxPairedDevices} paired tablets (based on the 1:5 PPDK
            classroom staffing ratio with spare/cover buffer). Unpair an unused tablet on the
            Classroom wall before pairing a new one.
          </Notice>
        )}

        {newlyPairedCount > 0 && (
          <Notice
            title="Tablet paired!"
            tone="success"
            live="status"
            action={
              pairedCount < maxPairedDevices ? (
                <Button
                  variant="secondary"
                  pending={busy}
                  onClick={() => {
                    initialCountRef.current = pairedCount;
                    void createInvitation();
                  }}
                >
                  Pair another tablet
                </Button>
              ) : undefined
            }
          >
            Your new student tablet is now connected on Kiosk Standby. Each QR code is single-use;
            generate another code if you have more tablets to pair.
          </Notice>
        )}

        {busy && !issued && <p role="status">Creating single-use pairing code…</p>}

        {error && (
          <Notice
            title="Pairing invitation unavailable"
            tone="danger"
            action={
              <Button variant="secondary" onClick={() => void createInvitation()}>
                Try again
              </Button>
            }
          >
            {error}
          </Notice>
        )}

        {issued && !limitReached && (
          <div className="classroom-qr-layout">
            <div className="classroom-qr-box">
              <QRCodeSVG
                value={fullUrl}
                size={208}
                level="M"
                marginSize={2}
                role="img"
                aria-label={`Pairing QR code for short code ${issued.shortCode}`}
              />
              <p className="muted">
                {expired
                  ? 'Invitation expired'
                  : `Expires in ${formatCountdown(remainingMs)}${
                      issued.suggestedLabel ? ` · Suggested name: ${issued.suggestedLabel}` : ''
                    }`}
              </p>
            </div>

            <div className="classroom-qr-details stack">
              <div>
                <p className="muted">
                  Option 1 · Point tablet camera at QR code, or type 6-character code on /pair:
                </p>
                <div className="classroom-shortcode-row">
                  <code className="classroom-shortcode" data-testid="pairing-short-code">
                    {issued.shortCode}
                  </code>
                  <span className="copy-feedback-host">
                    <Button
                      type="button"
                      variant="secondary"
                      aria-label="Copy 6-character pairing code"
                      onClick={() => void copyValue(issued.shortCode, 'code')}
                    >
                      Copy code
                    </Button>
                    <span className="copy-status-bubble" role="status">
                      {copyStatus.code}
                    </span>
                  </span>
                </div>
              </div>

              <div>
                <p className="muted">
                  Option 2 · Testing on one computer? Copy link and open in a private / incognito
                  window:
                </p>
                <div className="classroom-link-row">
                  <code className="classroom-pair-url">{fullUrl}</code>
                  <span className="copy-feedback-host">
                    <Button
                      type="button"
                      variant="secondary"
                      aria-label="Copy pairing link"
                      onClick={() => void copyValue(fullUrl, 'link')}
                    >
                      Copy link
                    </Button>
                    <span className="copy-status-bubble" role="status">
                      {copyStatus.link}
                    </span>
                  </span>
                </div>
              </div>

              <div>
                <Button
                  type="button"
                  variant="quiet"
                  pending={busy}
                  onClick={() => void createInvitation()}
                >
                  Generate fresh code
                </Button>
              </div>
            </div>
          </div>
        )}

        <div className="actions between">
          <span className="muted">
            {pairedCount} of {maxPairedDevices} classroom slots used
          </span>
          <Button data-safe onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function RenameDeviceDialog({
  device,
  onClose,
  onRenamed,
}: {
  device: ClassroomDevice;
  onClose: () => void;
  onRenamed: (updated: ClassroomDevice) => void;
}) {
  const { devices, reloadDevices } = useClassroomEvents();
  const liveDevice =
    devices.find((item) => item.classroomDeviceId === device.classroomDeviceId) ?? device;
  const [label, setLabel] = useState(device.label);
  const [busy, setBusy] = useState(false);
  const [fieldError, setFieldError] = useState('');
  const [error, setError] = useState('');
  const inputId = useId();

  async function submitRename() {
    if (busy) return;
    const trimmed = label.trim();
    if (!trimmed) {
      setFieldError('Enter a tablet name (1–40 characters).');
      return;
    }
    if ([...trimmed].length > 40) {
      setFieldError('Tablet name must be 40 characters or fewer.');
      return;
    }
    setBusy(true);
    setFieldError('');
    setError('');
    try {
      const updated = await api.renameClassroomDevice(
        liveDevice.classroomDeviceId,
        { label: trimmed },
        liveDevice.version,
      );
      onRenamed(updated);
    } catch (e) {
      if (e instanceof ApiError && [412, 428].includes(e.status)) {
        await reloadDevices();
        setError(
          'This tablet was updated in another tab. Latest version loaded — submit again to confirm.',
        );
      } else {
        setError(e instanceof Error ? e.message : 'Could not rename tablet.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={`Rename ${device.label}`} surfaceId="S-23" busy={busy} onClose={onClose}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submitRename();
        }}
      >
        <div className="field">
          <label htmlFor={inputId}>Tablet name</label>
          <input
            id={inputId}
            value={label}
            maxLength={40}
            disabled={busy}
            onChange={(event) => {
              setLabel(event.target.value);
              if (fieldError) setFieldError('');
              if (error) setError('');
            }}
            aria-invalid={Boolean(fieldError)}
          />
          <FieldValidationCallout message={fieldError} />
        </div>
        {error && (
          <Notice title="Rename not confirmed" tone="warning" live="alert">
            {error}
          </Notice>
        )}
        <div className="actions between">
          <Button type="button" data-safe variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" pending={busy}>
            Save name
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function UnpairDeviceDialog({
  device,
  onClose,
  onUnpaired,
}: {
  device: ClassroomDevice;
  onClose: () => void;
  onUnpaired: (classroomDeviceId: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function confirmUnpair() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api.unpairClassroomDevice(device.classroomDeviceId);
      onUnpaired(device.classroomDeviceId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Tablet could not be unpaired.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={`Unpair ${device.label}?`} surfaceId="S-24" busy={busy} onClose={onClose}>
      <div className="stack">
        <p>
          <strong>{device.label}</strong> will be immediately signed out of Kiosk mode
          {device.currentStudent
            ? ` and ${device.currentStudent.alias}’s active session will close`
            : ''}
          . You can pair it again at any time with a new QR or 6-character code.
        </p>
        {error && (
          <Notice title="Unpair not confirmed" tone="danger" live="alert">
            {error}
          </Notice>
        )}
        <div className="actions between">
          <Button data-safe variant="secondary" disabled={busy} onClick={onClose}>
            Keep paired
          </Button>
          <Button variant="danger" pending={busy} onClick={() => void confirmUnpair()}>
            Unpair tablet
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
