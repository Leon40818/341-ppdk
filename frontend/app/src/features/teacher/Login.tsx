import { isMock } from '../../config/runtime';
import { PageFrame } from '../../components/PageFrame';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError, formatRetryWait } from '../../api/client';
import type { SessionSink } from '../../api/types';
import { navigate } from '../../routes/navigation';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { FieldValidationCallout, Notice, Panel, PasswordInput } from '../../components/ui';
export function Login({
  onSession,
  initializing = false,
}: {
  onSession: SessionSink;
  initializing?: boolean;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ username?: string; password?: string }>({});
  const usernameInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  useEffect(
    () => () => {
      setPassword('');
      setVisible(false);
    },
    [],
  );
  async function login() {
    if (busy || initializing) return;
    const nextFieldErrors: { username?: string; password?: string } = {};
    if (!username.trim()) nextFieldErrors.username = 'Enter your teacher username.';
    if (!password) nextFieldErrors.password = 'Enter your password.';
    if (nextFieldErrors.username || nextFieldErrors.password) {
      setFieldErrors(nextFieldErrors);
      if (nextFieldErrors.username) usernameInput.current?.focus();
      else passwordInput.current?.focus();
      return;
    }
    setBusy(true);
    setError('');
    setFieldErrors({});
    try {
      const session = await api.login({ username: username.trim(), password });
      setPassword('');
      setVisible(false);
      await onSession(session);
      const returnTo = new URLSearchParams(location.search).get('returnTo');
      navigate(returnTo === '/teacher/sync' ? returnTo : '/teacher/students', true);
    } catch (e) {
      setVisible(false);
      let message = 'Sign in could not be confirmed. Check your connection, then try again.';
      if (e instanceof ApiError && e.status === 401) {
        message =
          'Username or password is incorrect. Your username is kept; re-enter your password.';
        setPassword('');
        passwordInput.current?.focus();
      } else if (e instanceof ApiError && e.status === 429) {
        setPassword('');
        message = `Too many sign-in attempts. Wait ${formatRetryWait(e.retryAfterMs)} before trying again.`;
      } else if (e instanceof ApiError && e.status < 500) {
        setPassword('');
        message =
          e.problem.detail || 'Sign in was not accepted. Review your details and try again.';
      }
      setError(message);
    } finally {
      setBusy(false);
    }
  }
  const usernameDescribedBy =
    [fieldErrors.username ? 'login-username-error' : '', error ? 'login-error' : '']
      .filter(Boolean)
      .join(' ') || undefined;
  const passwordDescribedBy =
    [fieldErrors.password ? 'login-password-error' : '', error ? 'login-error' : '']
      .filter(Boolean)
      .join(' ') || undefined;
  return (
    <PageFrame className="login-page">
      <div className="login-layout">
        <div className="login-intro">
          <a className="brand" href="/login">
            PPDK Learning
          </a>
        </div>
        <Panel className="login-form">
          <h1>Teacher sign in</h1>
          <p className="muted">Manage students and prepare learning sessions.</p>
          {initializing && <p role="status">Checking your current session…</p>}
          <form
            method="post"
            noValidate
            autoComplete="off"
            data-form-type="other"
            onSubmit={(e) => {
              e.preventDefault();
              void login();
            }}
          >
            <div className="field">
              <label htmlFor="username">Username</label>
              <div className="input-with-icon">
                <span className="input-icon" aria-hidden="true">
                  <Icon name="student" size={24} />
                </span>
                <input
                  id="username"
                  name="ppdk-teacher-account"
                  ref={usernameInput}
                  disabled={initializing}
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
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
                  aria-invalid={Boolean(fieldErrors.username || error)}
                  aria-describedby={usernameDescribedBy}
                  required
                />
              </div>
              <FieldValidationCallout id="login-username-error" message={fieldErrors.username} />
            </div>
            <div className="field">
              <label htmlFor="password">Password</label>
              <PasswordInput
                id="password"
                name="ppdk-teacher-secret"
                ref={passwordInput}
                disabled={initializing}
                visible={visible}
                onVisibleChange={setVisible}
                toggleLabel="Show password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (fieldErrors.password)
                    setFieldErrors((prev) => ({ ...prev, password: undefined }));
                  if (error) setError('');
                }}
                autoComplete="new-password"
                data-1p-ignore="true"
                data-lpignore="true"
                data-bwignore="true"
                data-form-type="other"
                aria-invalid={Boolean(fieldErrors.password || error)}
                aria-describedby={passwordDescribedBy}
                required
              />
              <FieldValidationCallout id="login-password-error" message={fieldErrors.password} />
            </div>
            <div className="login-status" aria-live="polite">
              {error && (
                <Notice id="login-error" title="Unable to sign in" tone="danger">
                  {error}
                </Notice>
              )}
            </div>
            <div className="actions">
              <Button type="submit" pending={busy} disabled={initializing}>
                {busy ? 'Signing in…' : 'Sign in'}
              </Button>
            </div>
          </form>
          <div className="auth-switch-group">
            <p className="login-switch">
              New here? <a href="/register">Create teacher account</a>
            </p>
            <p className="login-switch">
              Student tablet? <a href="/pair">Pair student tablet</a>
            </p>
          </div>
          {__PPDK_BUILD_MODE__ === 'mock' && isMock && (
            <p className="login-footnote">
              Mock: <strong>teacher</strong> opens sample students. Other usernames start empty. Use
              a virtual password.
            </p>
          )}
        </Panel>
      </div>
    </PageFrame>
  );
}
