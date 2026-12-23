import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { Dialog, FieldValidationCallout, Icon, Notice, PasswordInput } from '../../components/ui';
import { api, ApiError, formatRetryWait } from '../../api/client';
import type { HelpRequest, KioskSession, SessionSink } from '../../api/types';
import { isUnconfirmedQueueEntry, type QueueEntry } from '../../storage/database';
import { kioskQueueRows, retryKioskQueue } from '../../storage/queue-commands';
import { navigate } from '../../routes/navigation';
import type { LearnerLocale } from './learner-copy';

const LONG_PRESS_MS = 3000;

/**
 * Subtle corner tablet badge (`Tablet 1`). Normal child taps do nothing;
 * holding for 3 full seconds opens the guarded adult maintenance & unpair dialog (Journey 6).
 */
export function KioskCornerBadge({
  session,
  online,
  onSession,
  onBeforeUnpair,
}: {
  session: KioskSession;
  online: boolean;
  onSession: SessionSink;
  onBeforeUnpair?: () => Promise<void>;
}) {
  const [pressing, setPressing] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const cancelHold = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
    setPressing(false);
  };

  const startHold = () => {
    if (drawerOpen || timerRef.current) return;
    setPressing(true);
    timerRef.current = setTimeout(() => {
      timerRef.current = undefined;
      setPressing(false);
      setDrawerOpen(true);
    }, LONG_PRESS_MS);
  };

  useEffect(() => () => cancelHold(), []);

  return (
    <>
      <div className="kiosk-corner-bar">
        <button
          type="button"
          className={`kiosk-tablet-badge${pressing ? ' is-holding' : ''}`}
          aria-label={`${session.deviceLabel}${online ? '' : ' (Offline)'}. Adult maintenance: press and hold for 3 seconds`}
          data-testid="kiosk-corner-badge"
          onPointerDown={(event) => {
            if (event.button !== 0 && event.pointerType === 'mouse') return;
            startHold();
          }}
          onPointerUp={cancelHold}
          onPointerLeave={cancelHold}
          onPointerCancel={cancelHold}
          onContextMenu={(event) => {
            if (pressing) event.preventDefault();
          }}
          onKeyDown={(event) => {
            if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) {
              event.preventDefault();
              startHold();
            }
          }}
          onKeyUp={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              cancelHold();
            }
          }}
          onBlur={cancelHold}
        >
          <span
            className={`kiosk-status-dot ${online ? 'is-online' : 'is-offline'}`}
            aria-hidden="true"
          />
          <span>{session.deviceLabel}</span>
          {!online && <span className="kiosk-offline-pill">Offline</span>}
          <span className="kiosk-hold-track" aria-hidden="true">
            <span className="kiosk-hold-fill" />
          </span>
        </button>
      </div>
      {drawerOpen && (
        <KioskAdultMaintenanceDialog
          session={session}
          online={online}
          onClose={() => setDrawerOpen(false)}
          onSession={onSession}
          onBeforeUnpair={onBeforeUnpair}
        />
      )}
    </>
  );
}

function KioskAdultMaintenanceDialog({
  session,
  online,
  onClose,
  onSession,
  onBeforeUnpair,
}: {
  session: KioskSession;
  online: boolean;
  onClose: () => void;
  onSession: SessionSink;
  onBeforeUnpair?: () => Promise<void>;
}) {
  const [rows, setRows] = useState<QueueEntry[]>([]);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncNote, setSyncNote] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [unpairBusy, setUnpairBusy] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ username?: string; password?: string }>({});
  const usernameId = useId();
  const passwordId = useId();

  const reloadQueue = () => {
    void kioskQueueRows(session.ownerTeacherId, session.deviceId)
      .then(setRows)
      .catch(() => undefined);
  };

  useEffect(() => {
    reloadQueue();
    addEventListener('ppdk-storage', reloadQueue);
    return () => {
      setPassword('');
      setVisible(false);
      removeEventListener('ppdk-storage', reloadQueue);
    };
  }, [session.ownerTeacherId, session.deviceId]);

  const unuploadedCount = rows.filter(isUnconfirmedQueueEntry).length;
  const syncedCount = rows.length - unuploadedCount;
  const busy = syncBusy || unpairBusy;

  async function handleRetrySync() {
    if (busy || !online) return;
    setSyncBusy(true);
    setSyncNote('');
    setError('');
    try {
      await retryKioskQueue(session);
      const updated = await kioskQueueRows(session.ownerTeacherId, session.deviceId);
      setRows(updated);
      const remaining = updated.filter(isUnconfirmedQueueEntry).length;
      setSyncNote(
        remaining === 0
          ? 'All saved practices on this tablet are confirmed.'
          : `${remaining} saved ${remaining === 1 ? 'practice is' : 'practices are'} still waiting to confirm.`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sync could not complete.');
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleUnpairSelf() {
    if (busy || !online) return;
    const nextErrors: { username?: string; password?: string } = {};
    if (!username.trim()) nextErrors.username = 'Enter the owning teacher username.';
    if (!password) nextErrors.password = 'Enter the owning teacher password.';
    if (nextErrors.username || nextErrors.password) {
      setFieldErrors(nextErrors);
      return;
    }

    setUnpairBusy(true);
    setError('');
    setFieldErrors({});
    try {
      if (onBeforeUnpair) await onBeforeUnpair();
      if (unuploadedCount > 0 && navigator.onLine) {
        await retryKioskQueue(session).catch(() => undefined);
      }
      await api.unpairKioskSelf({ username: username.trim(), password });
      setPassword('');
      setVisible(false);
      await onSession({ mode: 'ANONYMOUS' });
      onClose();
      navigate('/pair', true);
    } catch (e) {
      setPassword('');
      setVisible(false);
      if (e instanceof ApiError && e.status === 401) {
        setError(
          'Owning teacher credentials were not accepted. This tablet stays paired in Kiosk mode.',
        );
      } else if (e instanceof ApiError && e.status === 429) {
        setError(
          `Too many verification attempts. Wait ${formatRetryWait(e.retryAfterMs)} before trying again.`,
        );
      } else {
        setError(e instanceof Error ? e.message : 'Unable to exit Kiosk mode right now.');
      }
    } finally {
      setUnpairBusy(false);
    }
  }

  return (
    <Dialog
      title={`Tablet maintenance · ${session.deviceLabel}`}
      surfaceId="S-19"
      busy={busy}
      onClose={onClose}
    >
      <div className="stack">
        <div className="kiosk-maintenance-summary">
          <p>
            <strong>Connection:</strong>{' '}
            {online ? 'Online' : 'Offline — saved learning continues locally'}
          </p>
          <p>
            <strong>Local practice queue:</strong> {unuploadedCount} waiting to upload ·{' '}
            {syncedCount} confirmed
          </p>
          {syncNote && (
            <p className="muted" role="status">
              {syncNote}
            </p>
          )}
          <div className="actions">
            <Button
              type="button"
              variant="secondary"
              pending={syncBusy}
              disabled={busy || !online || unuploadedCount === 0}
              onClick={() => void handleRetrySync()}
            >
              Retry sync now
            </Button>
          </div>
        </div>

        <form
          className="kiosk-unpair-form"
          noValidate
          autoComplete="off"
          data-form-type="other"
          onSubmit={(event) => {
            event.preventDefault();
            void handleUnpairSelf();
          }}
        >
          <h3>Exit Kiosk mode (owning teacher only)</h3>
          <p className="muted">
            Unpairing closes any active session on this tablet and returns it to pairing setup.
            Local saved records are never deleted.
          </p>
          {unuploadedCount > 0 && (
            <Notice title="Unuploaded records on this tablet" tone="warning">
              {unuploadedCount} {unuploadedCount === 1 ? 'record is' : 'records are'} still waiting
              to upload. Retry sync above before unpairing whenever Wi-Fi is available.
            </Notice>
          )}
          <div className="field">
            <label htmlFor={usernameId}>Owning teacher username</label>
            <input
              id={usernameId}
              name="kiosk-unpair-teacher"
              value={username}
              disabled={busy}
              onChange={(event) => {
                setUsername(event.target.value);
                if (fieldErrors.username)
                  setFieldErrors((prev) => ({ ...prev, username: undefined }));
                if (error) setError('');
              }}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              data-1p-ignore="true"
              data-lpignore="true"
              data-bwignore="true"
              data-form-type="other"
              aria-invalid={Boolean(fieldErrors.username)}
            />
            <FieldValidationCallout message={fieldErrors.username} />
          </div>
          <div className="field">
            <label htmlFor={passwordId}>Owning teacher password</label>
            <PasswordInput
              id={passwordId}
              name="kiosk-unpair-secret"
              value={password}
              disabled={busy}
              visible={visible}
              onVisibleChange={setVisible}
              toggleLabel="Show password"
              onChange={(event) => {
                setPassword(event.target.value);
                if (fieldErrors.password)
                  setFieldErrors((prev) => ({ ...prev, password: undefined }));
                if (error) setError('');
              }}
              onPaste={(event) => event.preventDefault()}
              autoComplete="new-password"
              data-1p-ignore="true"
              data-lpignore="true"
              data-bwignore="true"
              data-form-type="other"
              aria-invalid={Boolean(fieldErrors.password)}
            />
            <FieldValidationCallout message={fieldErrors.password} />
          </div>
          {error && (
            <Notice title="Kiosk exit not confirmed" tone="danger" live="alert">
              {error}
            </Notice>
          )}
          <div className="actions between">
            <Button type="button" data-safe variant="secondary" disabled={busy} onClick={onClose}>
              Keep tablet paired
            </Button>
            <Button type="submit" variant="danger" pending={unpairBusy} disabled={busy || !online}>
              Exit Kiosk mode
            </Button>
          </div>
        </form>
      </div>
    </Dialog>
  );
}

/**
 * Calm, zero-distraction Kiosk Standby waiting surface (`<deviceLabel> · Ready for your teacher`).
 */
export function KioskStandby({
  deviceLabel,
  online,
  notice,
}: {
  deviceLabel: string;
  online: boolean;
  notice?: string;
}) {
  return (
    <section className="centered-task kiosk-standby-card panel" aria-live="polite">
      <Icon name="sunrise" size={96} />
      <p className="kiosk-standby-eyebrow">{deviceLabel}</p>
      <h1>{`${deviceLabel} · Ready for your teacher`}</h1>
      <p className="kiosk-standby-body">
        {online
          ? 'Your activities will open here automatically as soon as your teacher sends them.'
          : 'Waiting for classroom Wi-Fi. Stay on this screen and your tablet will reconnect automatically.'}
      </p>
      {notice && (
        <Notice title="Ready for a fresh assignment" tone="info" live="status">
          {notice}
        </Notice>
      )}
    </section>
  );
}

/**
 * Distraction-free bilingual EN/BM Ask Teacher reassurance card (Journey 4, MD-16).
 * Zero password inputs or teacher login prompts on student tablets!
 */
export function KioskAskTeacherCard({
  helpRequest,
  studentAlias,
  locale = 'en',
  busy,
  onContinueLearning,
}: {
  helpRequest: Pick<HelpRequest, 'status'>;
  studentAlias?: string | null;
  locale?: LearnerLocale;
  busy: boolean;
  onContinueLearning: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const acknowledged = helpRequest.status === 'ACKNOWLEDGED';

  useEffect(() => {
    headingRef.current?.focus();
  }, [acknowledged]);

  return (
    <section
      className={`centered-task kiosk-help-card panel${acknowledged ? ' is-acknowledged' : ''}`}
      data-testid="kiosk-ask-teacher-card"
    >
      <Icon name="teacher" size={88} />
      {studentAlias && <p className="kiosk-standby-eyebrow">{studentAlias}</p>}
      <h1 ref={headingRef} tabIndex={-1} role="status" aria-live="polite">
        {acknowledged
          ? 'Your teacher is on the way.'
          : 'Your teacher has been notified. Please wait calmly.'}
      </h1>
      <p className="kiosk-help-bilingual" lang="ms">
        {acknowledged
          ? 'Guru anda sedang datang. Sila tunggu sebentar.'
          : 'Guru anda telah dimaklumkan. Sila tunggu sebentar.'}
      </p>
      <div className="kiosk-help-actions">
        <Button learner pending={busy} onClick={onContinueLearning}>
          {locale === 'ms' ? 'Teruskan belajar · Continue learning' : 'Continue learning'}
        </Button>
      </div>
    </section>
  );
}
