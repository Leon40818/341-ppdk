import { useEffect, useRef, useState } from 'react';
import { api, ApiError, formatRetryWait } from '../../api/client';
import { useQuery } from '../../api/useQuery';
import type { Session, SessionSink } from '../../api/types';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { PageFrame } from '../../components/PageFrame';
import {
  Avatar,
  Dialog,
  FieldValidationCallout,
  Notice,
  Panel,
  PasswordInput,
} from '../../components/ui';
import { navigate } from '../../routes/navigation';
import { allLocal, saveLocal, type LocalContext } from '../../storage/database';
import {
  clearAdultHelpState,
  closeLearningContext,
  markResumedAttempt,
  readAdultPauseMeta,
  reconcileClosedContext,
  sanitizeLearnerReturnPath,
  type AdultOriginReason,
} from '../../storage/session-handover';
import type { Draft } from '../learning/draft';
import { replayAttempt } from '../learning/evidence';
import { resolveBundleLocale } from '../learning/learner-copy';
import { localeBadge, localeLabel } from '../shared/ActivityPresentation';

const originLabels: Record<AdultOriginReason, string> = {
  attempt_pause: 'Opened from paused activity',
  plan: 'Opened from activity plan',
  result: 'Opened after activity result',
  all_ended: 'All planned activities have ended',
  recovery: 'Opened from session check',
};

export function AdultHelp({
  local,
  session,
  onSession,
  onClearAdult,
}: {
  local: LocalContext;
  session: Session;
  onSession: SessionSink;
  onClearAdult?: () => void;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ username?: string; password?: string }>({});
  const [unknown, setUnknown] = useState(
    !!local.closeUnknown &&
      session.mode === 'TEACHER' &&
      session.teacherId === local.info.ownerTeacherId,
  );
  const [checkSessionSuggested, setCheckSessionSuggested] = useState(false);
  const [checkingClose, setCheckingClose] = useState(!!local.closeUnknown);
  const [confirm, setConfirm] = useState(false);
  const [phase, setPhase] = useState('');
  const usernameInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const ownerHeading = useRef<HTMLHeadingElement>(null);
  const drafts = useQuery('adult-drafts:' + local.info.contextId, async () =>
    (await allLocal<Draft>('draft:')).filter(
      (draft) => draft.envelope.contextId === local.info.contextId,
    ),
  );
  const pauseMetaQuery = useQuery('adult-pause-meta:' + local.info.contextId, () =>
    readAdultPauseMeta(local.info.contextId),
  );
  const owner = session.mode === 'TEACHER' && session.teacherId === local.info.ownerTeacherId;
  const learner = session.mode === 'LEARNER' && session.contextId === local.info.contextId;
  const ended = local.bundle.activities.filter((activity) =>
    drafts.data?.some(
      (draft) =>
        draft.terminal &&
        draft.envelope.activityId === activity.id &&
        draft.envelope.activityVersion === activity.version,
    ),
  ).length;
  const completedCount = local.bundle.activities.filter((activity) => {
    const terminalDraft = drafts.data?.find(
      (draft) =>
        draft.terminal &&
        draft.envelope.activityId === activity.id &&
        draft.envelope.activityVersion === activity.version,
    );
    if (!terminalDraft || terminalDraft.envelope.endReason !== 'FINISHED') return false;
    try {
      return (
        replayAttempt(activity, terminalDraft.envelope, local.bundle.settings).state === 'completed'
      );
    } catch {
      return false;
    }
  }).length;
  const allEnded = ended === local.bundle.activities.length;
  const [verifyOpen, setVerifyOpen] = useState(!learner || allEnded || Boolean(local.closeUnknown));
  useEffect(() => {
    if (!learner || allEnded || Boolean(error) || unknown || checkSessionSuggested) {
      setVerifyOpen(true);
    }
  }, [learner, allEnded, error, unknown, checkSessionSuggested]);
  const previousOwner = useRef(owner);
  useEffect(() => {
    if (owner && !previousOwner.current) {
      ownerHeading.current?.focus();
    }
    previousOwner.current = owner;
  }, [owner]);
  const identity = useRef(session);
  identity.current = session;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      setPassword('');
      setShowPassword(false);
    };
  }, []);

  const pauseMeta = pauseMetaQuery.data;
  const activeDraft = drafts.data?.find((d) => !d.terminal);
  const activeActivity = activeDraft
    ? local.bundle.activities.find((a) => a.id === activeDraft.envelope.activityId)
    : undefined;
  const currentActivityTitle = pauseMeta?.activityTitle ?? activeActivity?.title;
  const currentItemIndex =
    pauseMeta?.itemIndex ?? (activeDraft ? activeDraft.index + 1 : undefined);
  const currentItemCount = pauseMeta?.itemCount ?? activeActivity?.itemCount;
  const returnPath = sanitizeLearnerReturnPath(
    pauseMeta?.returnPath ??
      (activeDraft ? '/learn/attempt/' + activeDraft.envelope.attemptId : '/learn'),
  );
  let fallbackOrigin: AdultOriginReason = 'plan';
  if (allEnded) fallbackOrigin = 'all_ended';
  else if (activeDraft) fallbackOrigin = 'attempt_pause';
  const originReason: AdultOriginReason = pauseMeta?.originReason ?? fallbackOrigin;
  const bundleLang = resolveBundleLocale(local.bundle);

  async function verify() {
    if (busy) return;
    const nextFieldErrors: { username?: string; password?: string } = {};
    if (!username.trim()) nextFieldErrors.username = "Enter the original teacher's username.";
    if (!password) nextFieldErrors.password = "Enter the teacher's password to verify.";
    if (nextFieldErrors.username || nextFieldErrors.password) {
      setFieldErrors(nextFieldErrors);
      if (nextFieldErrors.username) usernameInput.current?.focus();
      else passwordInput.current?.focus();
      return;
    }
    setBusy(true);
    setError('');
    setFieldErrors({});
    setCheckSessionSuggested(false);
    try {
      const checked = learner
        ? await api.teacherSession(local.info.contextId, { username: username.trim(), password })
        : await api.login({ username: username.trim(), password });
      setPassword('');
      setShowPassword(false);
      await onSession(checked);
      if (checked.mode !== 'TEACHER' || checked.teacherId !== local.info.ownerTeacherId) {
        setUnknown(false);
        setError(
          'This is not the teacher who started this session. Learning is still paused here. Sign in as the original teacher.',
        );
        requestAnimationFrame(() => passwordInput.current?.focus());
        return;
      }
      setUnknown(!!local.closeUnknown);
    } catch (failure) {
      setPassword('');
      setShowPassword(false);
      if (!(failure instanceof ApiError) || failure.status >= 500) {
        setUnknown(true);
        setCheckSessionSuggested(true);
        setError('Verification is unconfirmed. Check the current session.');
      } else if (failure.status === 401 && failure.problem.code === 'AUTH_REQUIRED') {
        setUnknown(false);
        setCheckSessionSuggested(true);
        setError(
          'This learning session is no longer active on the server. Check the current session to continue.',
        );
      } else if (failure.status === 401) {
        setUnknown(false);
        setError('Username or password is incorrect. Re-enter your password and try again.');
        requestAnimationFrame(() => passwordInput.current?.focus());
      } else if (failure.status === 403 && failure.problem.code === 'CONTEXT_CLOSED') {
        setUnknown(false);
        setCheckSessionSuggested(true);
        setError(
          'This learning session has already closed. Check the current session to continue.',
        );
      } else if (failure.status === 403 && failure.problem.code === 'CONTEXT_NOT_ACTIVATED') {
        setUnknown(false);
        setCheckSessionSuggested(true);
        setError(
          'This learning session has not been started yet. Check the current session to review it.',
        );
      } else if (failure.status === 404) {
        setUnknown(false);
        setError(
          'This is not the teacher who started this session. Learning is still paused here.',
        );
      } else if (failure.status === 429) {
        setUnknown(false);
        setError(
          `Too many verification attempts. Wait ${formatRetryWait(failure.retryAfterMs)} before trying again.`,
        );
      } else {
        setUnknown(false);
        setError(
          failure.problem.detail ||
            'Verification was not accepted. Review your details and try again.',
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function checkIdentity() {
    setBusy(true);
    setError('');
    try {
      const checked = await api.session();
      await onSession(checked);
      setCheckSessionSuggested(false);
      setUnknown(
        !!local.closeUnknown &&
          checked.mode === 'TEACHER' &&
          checked.teacherId === local.info.ownerTeacherId,
      );
      if (checked.mode === 'ANONYMOUS')
        setError('Sign in online as the original teacher to continue.');
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : 'The current identity is still unknown.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function returnToLearning() {
    if (busy) return;
    setBusy(true);
    setError('');
    setCheckingClose(false);
    try {
      const checked = owner ? await api.resumeContext(local.info.contextId) : session;
      if (checked.mode !== 'LEARNER' || checked.contextId !== local.info.contextId)
        throw new Error('This learning identity is unconfirmed. Check the current session.');
      await onSession(checked);
      await clearAdultHelpState();
      const attemptMatch = returnPath.match(/^\/learn\/attempt\/([^/?#]+)$/);
      if (attemptMatch) markResumedAttempt(attemptMatch[1]);
      onClearAdult?.();
      navigate(returnPath, true);
    } catch (failure) {
      setUnknown(!(failure instanceof ApiError) || failure.status >= 500);
      setError(failure instanceof Error ? failure.message : 'Resume could not be confirmed.');
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    if (busy || !owner) return;
    setBusy(true);
    setError('');
    setPhase('Saving practices and confirming closure…');
    try {
      await closeLearningContext(local, () => mounted.current && identity.current === session);
      await onSession(session);
      onClearAdult?.();
      navigate(
        '/teacher/students/' +
          encodeURIComponent(local.info.studentId) +
          '/progress?sessionClosed=1',
        true,
      );
    } catch {
      setError(
        'Session ending is unconfirmed. Saved work is kept. Check status before trying again.',
      );
      setPhase('');
      setUnknown(true);
      setCheckingClose(true);
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  }

  async function checkClosure() {
    setBusy(true);
    setError('');
    try {
      const current = await api.context(local.info.contextId);
      const stillCurrent = () => mounted.current && identity.current === session;
      if (!stillCurrent()) return;
      if (
        current.contextId !== local.info.contextId ||
        current.ownerTeacherId !== local.info.ownerTeacherId ||
        current.studentId !== local.info.studentId
      )
        throw new Error('The same saved learning session could not be verified.');
      if (current.status === 'CLOSED') {
        await reconcileClosedContext(local, current, stillCurrent);
        onClearAdult?.();
        navigate(
          '/teacher/students/' +
            encodeURIComponent(local.info.studentId) +
            '/progress?sessionClosed=1',
          true,
        );
      } else {
        if (current.status !== 'ACTIVE')
          throw new Error(
            'This session is not active. Keep the saved records and ask the original teacher.',
          );
        await saveLocal('context:' + local.info.contextId, {
          ...local,
          info: current,
          closeUnknown: false,
        });
        setCheckingClose(false);
        setUnknown(false);
        setPhase('This session is still open. Review your choice, then retry.');
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Closure is still unconfirmed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageFrame className="adult-help-page">
      <Panel className="adult-help-card">
        <section className="adult-pause-summary" aria-label="Paused learning summary">
          <div className="adult-context-strip">
            <Avatar avatarKey={local.bundle.student.avatarKey} large />
            <div className="grow">
              <p className="eyebrow">PAUSED LEARNING SESSION</p>
              <div className="activity-row-heading">
                <h1>{local.bundle.student.alias}</h1>
                <span
                  className="badge locale-badge"
                  aria-label={`Language: ${localeLabel(bundleLang)}`}
                >
                  {localeBadge(bundleLang)}
                </span>
              </div>
              <p className="muted adult-origin-reason">{originLabels[originReason]}</p>
            </div>
          </div>
          <dl className="adult-pause-facts">
            <div>
              <dt>Current place</dt>
              <dd>
                {(() => {
                  if (currentActivityTitle) {
                    if (currentItemIndex !== undefined && currentItemCount !== undefined) {
                      return `${currentActivityTitle} · Question ${currentItemIndex} of ${currentItemCount}`;
                    }
                    return currentActivityTitle;
                  }
                  return allEnded ? 'All planned activities finished' : 'Activity plan board';
                })()}
              </dd>
            </div>
            <div>
              <dt>Session progress</dt>
              <dd>
                {completedCount} completed · {ended} ended of {local.bundle.activities.length}{' '}
                planned
              </dd>
            </div>
          </dl>
          <p className="adult-save-status">
            Learning is paused. Previously saved work stays on this device.
          </p>
          {!owner && learner && !unknown && !allEnded && (
            <div className="adult-direct-return">
              <Button disabled={busy} onClick={() => void returnToLearning()}>
                Back to learning
              </Button>
            </div>
          )}
        </section>

        {error && (
          <Notice id="adult-error" title="Action not confirmed" tone="warning" live="alert">
            {error}
          </Notice>
        )}
        {phase && <p role="status">{phase}</p>}

        {owner ? (
          <>
            <p className="eyebrow">VERIFIED TEACHER</p>
            <h2 ref={ownerHeading} tabIndex={-1}>
              {unknown && checkingClose
                ? 'Session closure not confirmed'
                : 'Continue or finish this session'}
            </h2>
            <p>
              {ended} of {local.bundle.activities.length} activities ended.{' '}
              {allEnded
                ? 'All activities have ended.'
                : 'Continue with the same saved activities and settings.'}
            </p>
            {drafts.loading && <p role="status">Checking saved practices…</p>}
            {drafts.error && (
              <Notice
                title="Saved practices unavailable"
                tone="warning"
                live="alert"
                action={<Button onClick={drafts.reload}>Retry reading</Button>}
              >
                {drafts.error.message}
              </Notice>
            )}
            <div className="adult-actions">
              {!allEnded && !unknown && (
                <Button
                  pending={busy}
                  disabled={drafts.loading || !!drafts.error}
                  onClick={() => void returnToLearning()}
                >
                  Return to learning
                </Button>
              )}
              {!unknown && (
                <Button
                  variant={allEnded ? 'primary' : 'secondary'}
                  disabled={busy || drafts.loading || !!drafts.error}
                  onClick={() => setConfirm(true)}
                >
                  Finish session…
                </Button>
              )}
              {unknown && (
                <Button
                  pending={busy}
                  onClick={() => void (checkingClose ? checkClosure() : checkIdentity())}
                >
                  {checkingClose ? 'Check closure status' : 'Check current session'}
                </Button>
              )}
            </div>
            {!unknown && (
              <p className="muted">
                Finishing closes this session and opens the student’s progress report.
              </p>
            )}
          </>
        ) : (
          <details
            className="disclosure adult-verify-disclosure"
            open={verifyOpen}
            onToggle={(event) => setVerifyOpen(event.currentTarget.open)}
          >
            <summary>Verify as teacher to end session or manage settings</summary>
            <p className="muted">Sign in as the teacher who started this session.</p>
            <form
              method="post"
              noValidate
              autoComplete="off"
              data-form-type="other"
              onSubmit={(event) => {
                event.preventDefault();
                void verify();
              }}
            >
              <div className="field">
                <label htmlFor="adult-username">Username</label>
                <div className="input-with-icon">
                  <span className="input-icon" aria-hidden="true">
                    <Icon name="student" size={24} />
                  </span>
                  <input
                    id="adult-username"
                    name="adult-verify-id"
                    ref={usernameInput}
                    required
                    value={username}
                    disabled={busy || unknown}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    data-1p-ignore="true"
                    data-lpignore="true"
                    data-bwignore="true"
                    data-form-type="other"
                    aria-invalid={Boolean(fieldErrors.username || error)}
                    aria-describedby={
                      [
                        fieldErrors.username ? 'adult-username-error' : '',
                        error ? 'adult-error' : '',
                      ]
                        .filter(Boolean)
                        .join(' ') || undefined
                    }
                    onChange={(event) => {
                      setUsername(event.target.value);
                      if (fieldErrors.username)
                        setFieldErrors((prev) => ({ ...prev, username: undefined }));
                      if (error) setError('');
                    }}
                  />
                </div>
                <FieldValidationCallout id="adult-username-error" message={fieldErrors.username} />
              </div>
              <div className="field">
                <label htmlFor="adult-password">Password</label>
                <span id="adult-password-hint" className="field-hint muted">
                  Type password directly; paste is disabled on shared devices.
                </span>
                <PasswordInput
                  id="adult-password"
                  name="adult-verify-secret"
                  ref={passwordInput}
                  required
                  visible={showPassword}
                  onVisibleChange={setShowPassword}
                  toggleLabel="Show password"
                  value={password}
                  disabled={busy || unknown}
                  autoComplete="new-password"
                  data-1p-ignore="true"
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  onPaste={(event) => event.preventDefault()}
                  onDrop={(event) => event.preventDefault()}
                  aria-invalid={Boolean(fieldErrors.password || error)}
                  aria-describedby={[
                    'adult-password-hint',
                    fieldErrors.password ? 'adult-password-error' : '',
                    error ? 'adult-error' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    if (fieldErrors.password)
                      setFieldErrors((prev) => ({ ...prev, password: undefined }));
                    if (error) setError('');
                  }}
                />
                <FieldValidationCallout id="adult-password-error" message={fieldErrors.password} />
              </div>
              <div className="adult-actions">
                {unknown ? (
                  <Button pending={busy} onClick={() => void checkIdentity()}>
                    Check current session
                  </Button>
                ) : (
                  <>
                    <Button type="submit" pending={busy}>
                      Verify teacher
                    </Button>
                    {checkSessionSuggested && (
                      <Button
                        variant="secondary"
                        pending={busy}
                        onClick={() => void checkIdentity()}
                      >
                        Check current session
                      </Button>
                    )}
                  </>
                )}
                {learner && !unknown && allEnded && (
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void returnToLearning()}
                  >
                    Back to learning
                  </Button>
                )}
              </div>
            </form>
          </details>
        )}
      </Panel>
      {confirm && (
        <Dialog
          title="Finish and close this session?"
          busy={busy}
          onClose={() => setConfirm(false)}
        >
          <p>
            Unfinished activities will be saved as ended early. This learning session cannot be
            resumed after it closes.
          </p>
          <div className="actions">
            <Button variant="secondary" data-safe disabled={busy} onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button variant="danger" pending={busy} onClick={() => void finish()}>
              Finish session
            </Button>
          </div>
        </Dialog>
      )}
    </PageFrame>
  );
}
