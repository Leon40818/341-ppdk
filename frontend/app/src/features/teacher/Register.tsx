import { useEffect, useRef, useState } from 'react';
import { api, ApiError, formatRetryWait } from '../../api/client';
import type { SessionSink } from '../../api/types';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { PageFrame } from '../../components/PageFrame';
import { FieldValidationCallout, Notice, Panel, PasswordInput } from '../../components/ui';
import { isMock } from '../../config/runtime';
import { navigate } from '../../routes/navigation';

export type RegisterFieldKey =
  'registrationKey' | 'username' | 'password' | 'confirmPassword' | 'displayName';
type FieldErrorMap = Partial<Record<RegisterFieldKey, string>>;

export const REGISTER_FIELD_ORDER: RegisterFieldKey[] = [
  'registrationKey',
  'username',
  'password',
  'confirmPassword',
  'displayName',
];

export function validateRegisterField(
  key: RegisterFieldKey,
  value: string,
  passwordValue = '',
): string {
  if (key === 'registrationKey') {
    if (!value.trim() || value.length > 256)
      return 'Enter the institutional registration key (1–256 characters).';
    return '';
  }
  if (key === 'username') {
    const trimmed = value.trim().toLowerCase();
    if (!/^[a-z0-9._-]{1,100}$/.test(trimmed))
      return 'Use 1–100 letters, numbers, dots, underscores, or hyphens.';
    return '';
  }
  if (key === 'password') {
    const bytes = new TextEncoder().encode(value).byteLength;
    if (!value.trim() || value.length < 8 || value.length > 72 || bytes > 72)
      return 'Use a password of 8–72 characters (maximum 72 UTF-8 bytes).';
    return '';
  }
  if (key === 'confirmPassword') {
    if (!value) return 'Confirm your password.';
    if (value !== passwordValue)
      return 'Passwords do not match. Enter the same password in both fields.';
    return '';
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 100)
    return 'Enter your teacher display name (1–100 characters).';
  return '';
}

export function Register({
  onSession,
  initializing = false,
}: {
  onSession: SessionSink;
  initializing?: boolean;
}) {
  const [registrationKey, setRegistrationKey] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [keyVisible, setKeyVisible] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [confirmVisible, setConfirmVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrorMap>({});
  const keyInput = useRef<HTMLInputElement>(null);
  const usernameInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const confirmPasswordInput = useRef<HTMLInputElement>(null);
  const displayNameInput = useRef<HTMLInputElement>(null);

  function resetSecrets(clearRegistrationKey = false) {
    if (clearRegistrationKey) setRegistrationKey('');
    setPassword('');
    setConfirmPassword('');
    setKeyVisible(false);
    setPasswordVisible(false);
    setConfirmVisible(false);
  }

  useEffect(
    () => () => {
      resetSecrets(true);
    },
    [],
  );

  function focusField(field: RegisterFieldKey) {
    const map = {
      registrationKey: keyInput,
      username: usernameInput,
      password: passwordInput,
      confirmPassword: confirmPasswordInput,
      displayName: displayNameInput,
    };
    map[field].current?.focus();
  }

  function clearFieldError(field: RegisterFieldKey) {
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
    if (error) setError('');
  }

  function handleBlur(field: RegisterFieldKey, value: string) {
    if (!value) return;
    const message = validateRegisterField(field, value, password);
    if (message) setFieldErrors((current) => ({ ...current, [field]: message }));
  }

  async function submit() {
    if (busy || initializing) return;
    const values: Record<RegisterFieldKey, string> = {
      registrationKey,
      username,
      password,
      confirmPassword,
      displayName,
    };
    const nextErrors: FieldErrorMap = {};
    for (const key of REGISTER_FIELD_ORDER) {
      const msg = validateRegisterField(key, values[key], password);
      if (msg) nextErrors[key] = msg;
    }
    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setError('Review the highlighted fields before creating your teacher account.');
      const first = REGISTER_FIELD_ORDER.find((key) => Boolean(nextErrors[key]));
      if (first) focusField(first);
      return;
    }

    setBusy(true);
    setError('');
    setFieldErrors({});
    try {
      const session = await api.registerTeacher({
        registrationKey,
        username: username.trim().toLowerCase(),
        displayName: displayName.trim(),
        password,
      });
      resetSecrets(true);
      await onSession(session);
      navigate('/teacher/students', true);
    } catch (e) {
      resetSecrets(false);
      if (
        e instanceof ApiError &&
        e.status === 403 &&
        e.problem.code === 'INVALID_REGISTRATION_SECRET'
      ) {
        setRegistrationKey('');
        const msg =
          'Registration key was not accepted. Check the current institutional registration key with your coordinator and try again.';
        setFieldErrors({ registrationKey: msg });
        setError(msg);
        focusField('registrationKey');
      } else if (e instanceof ApiError && e.status === 409 && e.problem.code === 'USERNAME_TAKEN') {
        const msg =
          'This username is already registered. Sign in with your existing account or choose a different username.';
        setFieldErrors({ username: msg });
        setError(msg);
        focusField('username');
      } else if (e instanceof ApiError && e.status === 429) {
        setError(
          `Too many registration attempts. Wait ${formatRetryWait(e.retryAfterMs)} before trying again.`,
        );
      } else if (e instanceof ApiError && e.status === 403 && e.problem.code === 'ROLE_FORBIDDEN') {
        setRegistrationKey('');
        setError(
          'A learner session is active in this browser. Ask the original teacher through the learning session first.',
        );
      } else if (e instanceof ApiError && e.status === 422 && e.problem.fieldErrors?.length) {
        const mapped: FieldErrorMap = {};
        for (const item of e.problem.fieldErrors) {
          if (
            item.path === 'registrationKey' ||
            item.path === 'username' ||
            item.path === 'password' ||
            item.path === 'displayName'
          )
            mapped[item.path] = item.message;
        }
        setFieldErrors(mapped);
        setError(e.problem.detail || 'Review the highlighted registration details and try again.');
        const first = REGISTER_FIELD_ORDER.find((k) => Boolean(mapped[k]));
        if (first) focusField(first);
      } else if (e instanceof ApiError && e.status < 500) {
        setError(
          e.problem.detail ||
            'Account registration was not accepted. Review your details and try again.',
        );
      } else {
        setError('Registration could not be confirmed. Check your connection, then try again.');
      }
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
        <Panel className="login-form">
          <h1>Create teacher account</h1>
          <p className="muted">
            Enter your school’s registration key to set up your own teacher workspace.
          </p>
          {initializing && <p role="status">Checking your current session…</p>}
          <form
            method="post"
            noValidate
            autoComplete="off"
            data-form-type="other"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <div className="field">
              <label htmlFor="register-key">Registration key</label>
              <span id="register-key-hint" className="field-hint muted">
                Provided by your PPDK coordinator. Never shared in student views.
              </span>
              <PasswordInput
                id="register-key"
                name="registrationKey"
                ref={keyInput}
                visible={keyVisible}
                onVisibleChange={setKeyVisible}
                toggleLabel="Show registration key"
                disabled={initializing}
                value={registrationKey}
                onChange={(e) => {
                  setRegistrationKey(e.target.value);
                  clearFieldError('registrationKey');
                }}
                onBlur={(e) => handleBlur('registrationKey', e.target.value)}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                data-1p-ignore="true"
                data-lpignore="true"
                data-bwignore="true"
                data-form-type="other"
                maxLength={256}
                aria-invalid={Boolean(fieldErrors.registrationKey)}
                aria-describedby={
                  fieldErrors.registrationKey
                    ? 'register-key-hint register-key-error'
                    : 'register-key-hint'
                }
                required
              />
              <FieldValidationCallout
                id="register-key-error"
                message={fieldErrors.registrationKey}
              />
            </div>

            <div className="field">
              <label htmlFor="register-username">Username</label>
              <span id="register-username-hint" className="field-hint muted">
                1–100 letters, numbers, dots, underscores, or hyphens.
              </span>
              <div className="input-with-icon">
                <span className="input-icon" aria-hidden="true">
                  <Icon name="student" size={24} />
                </span>
                <input
                  id="register-username"
                  name="username"
                  ref={usernameInput}
                  disabled={initializing}
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    clearFieldError('username');
                  }}
                  onBlur={(e) => handleBlur('username', e.target.value)}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  data-1p-ignore="true"
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  maxLength={100}
                  aria-invalid={Boolean(fieldErrors.username)}
                  aria-describedby={
                    fieldErrors.username
                      ? 'register-username-hint register-username-error'
                      : 'register-username-hint'
                  }
                  required
                />
              </div>
              <FieldValidationCallout id="register-username-error" message={fieldErrors.username} />
            </div>

            <div className="field">
              <label htmlFor="register-password">Password</label>
              <span id="register-password-hint" className="field-hint muted">
                8–72 characters.
              </span>
              <PasswordInput
                id="register-password"
                name="password"
                ref={passwordInput}
                disabled={initializing}
                visible={passwordVisible}
                onVisibleChange={setPasswordVisible}
                toggleLabel="Show password"
                value={password}
                onChange={(e) => {
                  const nextPassword = e.target.value;
                  setPassword(nextPassword);
                  clearFieldError('password');
                  if (fieldErrors.confirmPassword && confirmPassword === nextPassword) {
                    clearFieldError('confirmPassword');
                  }
                }}
                onBlur={(e) => handleBlur('password', e.target.value)}
                autoComplete="new-password"
                data-1p-ignore="true"
                data-lpignore="true"
                data-bwignore="true"
                data-form-type="other"
                minLength={8}
                maxLength={72}
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={
                  fieldErrors.password
                    ? 'register-password-hint register-password-error'
                    : 'register-password-hint'
                }
                required
              />
              <FieldValidationCallout id="register-password-error" message={fieldErrors.password} />
            </div>

            <div className="field">
              <label htmlFor="register-confirm-password">Confirm password</label>
              <span id="register-confirm-password-hint" className="field-hint muted">
                Re-enter the same password to confirm.
              </span>
              <PasswordInput
                id="register-confirm-password"
                name="confirmPassword"
                ref={confirmPasswordInput}
                disabled={initializing}
                visible={confirmVisible}
                onVisibleChange={setConfirmVisible}
                toggleLabel="Show confirm password"
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  clearFieldError('confirmPassword');
                }}
                onBlur={(e) => handleBlur('confirmPassword', e.target.value)}
                autoComplete="new-password"
                data-1p-ignore="true"
                data-lpignore="true"
                data-bwignore="true"
                data-form-type="other"
                minLength={8}
                maxLength={72}
                aria-invalid={Boolean(fieldErrors.confirmPassword)}
                aria-describedby={
                  fieldErrors.confirmPassword
                    ? 'register-confirm-password-hint register-confirm-password-error'
                    : 'register-confirm-password-hint'
                }
                required
              />
              <FieldValidationCallout
                id="register-confirm-password-error"
                message={fieldErrors.confirmPassword}
              />
            </div>

            <div className="field">
              <label htmlFor="register-display-name">Teacher display name</label>
              <span id="register-display-hint" className="field-hint muted">
                Shown in your teacher workspace header (for example, Cikgu Aisyah).
              </span>
              <input
                id="register-display-name"
                name="displayName"
                ref={displayNameInput}
                disabled={initializing}
                value={displayName}
                onChange={(e) => {
                  setDisplayName(e.target.value);
                  clearFieldError('displayName');
                }}
                onBlur={(e) => handleBlur('displayName', e.target.value)}
                autoComplete="off"
                data-1p-ignore="true"
                data-lpignore="true"
                data-bwignore="true"
                data-form-type="other"
                maxLength={100}
                aria-invalid={Boolean(fieldErrors.displayName)}
                aria-describedby={
                  fieldErrors.displayName
                    ? 'register-display-hint register-display-error'
                    : 'register-display-hint'
                }
                required
              />
              <FieldValidationCallout
                id="register-display-error"
                message={fieldErrors.displayName}
              />
            </div>

            <div className="login-status" aria-live="polite">
              {error && (
                <Notice id="register-error" title="Unable to create account" tone="danger">
                  {error}
                </Notice>
              )}
            </div>

            <div className="actions">
              <Button type="submit" pending={busy} disabled={initializing}>
                {busy ? 'Creating account…' : 'Create account'}
              </Button>
            </div>
          </form>

          <div className="auth-switch-group">
            <p className="login-switch">
              Already have an account? <a href="/login">Sign in</a>
            </p>
          </div>
          {__PPDK_BUILD_MODE__ === 'mock' && isMock && (
            <p className="login-footnote">
              Mock registration key: <code>ppdk-mock-register-key</code>
            </p>
          )}
        </Panel>
      </div>
    </PageFrame>
  );
}
