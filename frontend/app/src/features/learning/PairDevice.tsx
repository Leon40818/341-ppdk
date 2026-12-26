import { useEffect, useId, useRef, useState } from 'react';
import { PageFrame } from '../../components/PageFrame';
import { Button } from '../../components/Button';
import { FieldValidationCallout, Notice, Panel } from '../../components/ui';
import { api, ApiError, formatRetryWait } from '../../api/client';
import type { Session, SessionSink } from '../../api/types';
import { deviceId } from '../../storage/database';
import { retryKioskQueue, unuploadedLocalWorkSummary } from '../../storage/queue-commands';
import { navigate } from '../../routes/navigation';
import { useOnline } from '../../routes/useOnline';
import { isMock } from '../../config/runtime';

function normalizePairingCode(raw: string): string {
  const trimmed = raw.trim();
  // Short codes are 6 alphanumeric characters (with or without hyphen, e.g. K7M-4PX or k7m4px).
  // Long QR tokens (>= 16 chars base64url) preserve their exact case.
  const compact = trimmed.replace(/[\s-]+/g, '');
  if (compact.length <= 8) {
    const upper = compact.toUpperCase();
    if (upper.length === 6) return `${upper.slice(0, 3)}-${upper.slice(3)}`;
    return upper;
  }
  return trimmed;
}

export function PairDevice({ session, onSession }: { session: Session; onSession: SessionSink }) {
  const online = useOnline();
  const initialCode =
    typeof location !== 'undefined' ? (new URLSearchParams(location.search).get('code') ?? '') : '';
  const [code, setCode] = useState(() => initialCode.trim());
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploadingFirst, setUploadingFirst] = useState(false);
  const [error, setError] = useState('');
  const [codeError, setCodeError] = useState('');
  const [labelError, setLabelError] = useState('');
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [confirmError, setConfirmError] = useState('');
  const [copyAnnouncement, setCopyAnnouncement] = useState('');
  const [localWork, setLocalWork] = useState<{
    unconfirmedQueueCount: number;
    activeDraftCount: number;
  }>({ unconfirmedQueueCount: 0, activeDraftCount: 0 });

  const codeInputRef = useRef<HTMLInputElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastCopyMsgRef = useRef('');
  const codeId = useId();
  const labelId = useId();

  useEffect(() => {
    let active = true;
    const checkLocalWork = () => {
      void unuploadedLocalWorkSummary()
        .then((summary) => {
          if (active) setLocalWork(summary);
        })
        .catch(() => undefined);
    };
    checkLocalWork();
    addEventListener('ppdk-storage', checkLocalWork);
    return () => {
      active = false;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      removeEventListener('ppdk-storage', checkLocalWork);
    };
  }, []);

  if (session.mode === 'TEACHER') {
    const shareUrl = typeof location !== 'undefined' ? location.href : '/pair';
    const copyLink = async () => {
      let ok = false;
      try {
        await navigator.clipboard.writeText(shareUrl);
        ok = true;
      } catch {
        ok = false;
      }
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      let msg = ok ? 'Copied pairing link' : 'Copy failed';
      if (msg === lastCopyMsgRef.current) msg += '\u00A0';
      lastCopyMsgRef.current = msg;
      setCopyAnnouncement(msg);
      copyTimerRef.current = setTimeout(() => setCopyAnnouncement(''), 2200);
    };

    return (
      <PageFrame className="login-page">
        <div className="login-layout">
          <div className="login-intro">
            <a className="brand" href="/login">
              PPDK Learning
            </a>
          </div>
          <Panel className="login-form kiosk-pair-panel">
            <h1>This window is signed in as a teacher</h1>
            <p className="muted">
              Pairing converts a browser into a student tablet.{' '}
              {isMock ? (
                <>
                  In Mock mode, open this pairing link in a <strong>new browser tab</strong> of this
                  window (each tab holds its own session while sharing the simulated classroom), or
                  convert this tab into a student tablet below.
                </>
              ) : (
                <>
                  To test a student tablet on the same computer without signing out of your teacher
                  workspace, open this pairing link in a <strong>private / incognito window</strong>{' '}
                  or a second browser profile.
                </>
              )}
            </p>
            <div className="actions kiosk-pair-teacher-actions">
              <a className="button primary" href="/teacher/classroom">
                Back to Classroom
              </a>
              {isMock && (
                <Button
                  type="button"
                  variant="secondary"
                  pending={busy}
                  onClick={() => {
                    setBusy(true);
                    void api
                      .logout()
                      .then(() => onSession({ mode: 'ANONYMOUS' }))
                      .finally(() => setBusy(false));
                  }}
                >
                  Use this tab as a Mock student tablet
                </Button>
              )}
              <span className="copy-feedback-host">
                <Button type="button" variant="secondary" onClick={() => void copyLink()}>
                  Copy pairing link
                </Button>
                <span className="copy-status-bubble" role="status">
                  {copyAnnouncement}
                </span>
              </span>
            </div>
          </Panel>
        </div>
      </PageFrame>
    );
  }

  const hasPendingLocalWork = localWork.unconfirmedQueueCount > 0 || localWork.activeDraftCount > 0;
  const requiresReplaceConfirmation = session.mode === 'KIOSK' || hasPendingLocalWork;

  async function uploadPendingFirst() {
    if (session.mode !== 'KIOSK' || uploadingFirst || !online) return;
    setUploadingFirst(true);
    setError('');
    try {
      await retryKioskQueue(session);
      const updated = await unuploadedLocalWorkSummary();
      setLocalWork(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload could not complete yet.');
    } finally {
      setUploadingFirst(false);
    }
  }

  async function handlePair() {
    if (busy || !online) return;
    const normalized = normalizePairingCode(code);
    const trimmedLabel = label.trim();
    let hasValidationIssue = false;

    if (normalized.replace(/-/g, '').length < 6) {
      setCodeError(
        'Enter the 6-character classroom code (for example K7M-4PX) or scan the QR code.',
      );
      hasValidationIssue = true;
    } else {
      setCodeError('');
    }

    if ([...trimmedLabel].length > 40) {
      setLabelError('Tablet name must be 40 characters or fewer.');
      hasValidationIssue = true;
    } else {
      setLabelError('');
    }

    if (requiresReplaceConfirmation && !confirmReplace) {
      setConfirmError(
        hasPendingLocalWork
          ? 'Confirm that you want to re-pair this tablet while local records are saved on this browser.'
          : 'Confirm that you want to replace the current classroom pairing on this tablet.',
      );
      hasValidationIssue = true;
    } else {
      setConfirmError('');
    }

    if (hasValidationIssue) {
      if (normalized.replace(/-/g, '').length < 6) codeInputRef.current?.focus();
      return;
    }

    setBusy(true);
    setError('');
    try {
      const browserDeviceId = await deviceId();
      const nextSession = await api.pairKioskDevice({
        code: normalized,
        deviceId: browserDeviceId,
        ...(trimmedLabel ? { label: trimmedLabel } : {}),
      });
      await onSession(nextSession);
      navigate('/learn', true);
    } catch (e) {
      let message = 'Pairing could not be confirmed. Check your connection and try again.';
      if (e instanceof ApiError) {
        if (e.status === 401 || e.problem.code === 'PAIRING_TOKEN_INVALID') {
          message =
            'This pairing code is invalid, expired, or has already been used. Create a new code in Classroom and try again.';
        } else if (e.status === 409 && e.problem.code === 'DEVICE_LIMIT_REACHED') {
          message =
            'This teacher already has 10 paired tablets (the classroom maximum). Unpair an unused tablet in Classroom first.';
        } else if (e.status === 429) {
          message = `Too many pairing attempts. Wait ${formatRetryWait(e.retryAfterMs)} before trying again.`;
        } else if (e.problem.detail) {
          message = e.problem.detail;
        }
      }
      setError(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageFrame className="login-page">
      <div className="login-layout">
        <div className="login-intro">
          <a className="brand" href="/login">
            PPDK Learning
          </a>
        </div>
        <Panel className="login-form kiosk-pair-panel">
          <h1>Pair student tablet</h1>
          <p className="muted">
            Enter the 6-character code from Classroom, or open a pairing QR link.
          </p>

          {!online && (
            <div className="kiosk-pair-notice">
              <Notice title="Connect to Wi-Fi to pair" tone="warning" live="status">
                Pairing a tablet requires an online connection to the classroom server.
              </Notice>
            </div>
          )}

          {requiresReplaceConfirmation && (
            <div className="kiosk-pair-notice">
              <Notice
                title={
                  hasPendingLocalWork
                    ? 'Saved practice records are still on this tablet'
                    : `Already paired as ${session.mode === 'KIOSK' ? session.deviceLabel : 'a classroom tablet'}`
                }
                tone="warning"
                live="alert"
                action={
                  session.mode === 'KIOSK' && localWork.unconfirmedQueueCount > 0 && online ? (
                    <Button
                      type="button"
                      variant="secondary"
                      pending={uploadingFirst}
                      onClick={() => void uploadPendingFirst()}
                    >
                      Upload saved practices first
                    </Button>
                  ) : undefined
                }
              >
                <p>
                  {hasPendingLocalWork ? (
                    <>
                      This browser currently holds{' '}
                      <strong>
                        {localWork.unconfirmedQueueCount} unuploaded{' '}
                        {localWork.unconfirmedQueueCount === 1 ? 'practice' : 'practices'}
                      </strong>
                      {localWork.activeDraftCount > 0
                        ? ` and ${localWork.activeDraftCount} open draft`
                        : ''}
                      . Re-pairing switches this tablet to the new classroom invitation without
                      deleting local records, but any records belonging to a previous teacher will
                      wait until that teacher signs in.
                    </>
                  ) : (
                    <>
                      This tablet is currently paired as{' '}
                      <strong>
                        {session.mode === 'KIOSK' ? session.deviceLabel : 'this device'}
                      </strong>
                      . Pairing again immediately releases the previous classroom slot.
                    </>
                  )}
                </p>
              </Notice>
            </div>
          )}

          <form
            noValidate
            autoComplete="off"
            onSubmit={(event) => {
              event.preventDefault();
              void handlePair();
            }}
          >
            <div className="field">
              <label htmlFor={codeId}>Pairing code</label>
              <input
                id={codeId}
                ref={codeInputRef}
                className="kiosk-pair-code-input"
                value={code}
                onChange={(event) => {
                  setCode(event.target.value);
                  if (codeError) setCodeError('');
                  if (error) setError('');
                }}
                placeholder="e.g. K7M-4PX"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="characters"
                spellCheck={false}
                aria-invalid={Boolean(codeError || error)}
                aria-describedby={codeError ? 'pair-code-error' : undefined}
                required
              />
              <FieldValidationCallout id="pair-code-error" message={codeError} />
            </div>

            <div className="field">
              <label htmlFor={labelId}>Tablet name (optional)</label>
              <input
                id={labelId}
                value={label}
                maxLength={40}
                onChange={(event) => {
                  setLabel(event.target.value);
                  if (labelError) setLabelError('');
                }}
                placeholder="e.g. Tablet 1 (auto-numbered if left blank)"
                autoComplete="off"
                aria-invalid={Boolean(labelError)}
                aria-describedby={labelError ? 'pair-label-error' : undefined}
              />
              <FieldValidationCallout id="pair-label-error" message={labelError} />
            </div>

            {requiresReplaceConfirmation && (
              <div className="field">
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={confirmReplace}
                    onChange={(event) => {
                      setConfirmReplace(event.target.checked);
                      if (confirmError) setConfirmError('');
                    }}
                  />
                  I want to pair this tablet to the new classroom code
                </label>
                <FieldValidationCallout id="pair-confirm-error" message={confirmError} />
              </div>
            )}

            <div className="login-status" aria-live="polite">
              {error && (
                <Notice title="Unable to pair tablet" tone="danger" live="alert">
                  {error}
                </Notice>
              )}
            </div>

            <div className="actions">
              <Button type="submit" pending={busy} disabled={!online || uploadingFirst}>
                {busy ? 'Pairing tablet…' : 'Pair this tablet'}
              </Button>
              {session.mode === 'KIOSK' && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => navigate('/learn')}
                >
                  Return to Kiosk
                </Button>
              )}
            </div>
          </form>

          {session.mode === 'ANONYMOUS' && (
            <div className="auth-switch-group">
              <p className="login-switch">
                Teacher workspace? <a href="/login">Teacher sign in</a>
              </p>
            </div>
          )}
        </Panel>
      </div>
    </PageFrame>
  );
}
