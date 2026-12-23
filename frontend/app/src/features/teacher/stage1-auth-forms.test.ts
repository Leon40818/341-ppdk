import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FieldValidationCallout } from '../../components/primitives/FieldValidationCallout';
import { PasswordInput } from '../../components/primitives/PasswordInput';
import { Dialog } from '../../components/primitives/overlays';
import { ReportFilter } from '../../components/ReportFilter';
import { defaultFilter } from '../reporting/filters';
import { AttemptDetail } from '../reporting/AttemptDetail';
import { PairDevice } from '../learning/PairDevice';
import { Login } from './Login';
import { REGISTER_FIELD_ORDER, Register, validateRegisterField } from './Register';
import { StudentEditor } from './StudentEditor';

describe('Stage 1 Auth, Form Primitives, Modal Migration, and SW v2', () => {
  beforeEach(() => {
    vi.stubGlobal('location', new URL('http://127.0.0.1:43129/login'));
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('PasswordInput renders masked/unmasked states with accessible animated eye toggle SVG', () => {
    const hiddenMarkup = renderToStaticMarkup(
      createElement(PasswordInput, {
        id: 'pwd-test',
        name: 'pwd',
        visible: false,
        toggleLabel: 'Show password',
        defaultValue: 'secret',
      }),
    );
    expect(hiddenMarkup).toContain('type="password"');
    expect(hiddenMarkup).toContain('class="password-eye-toggle"');
    expect(hiddenMarkup).toContain('type="button"');
    expect(hiddenMarkup).toContain('aria-label="Show password"');
    expect(hiddenMarkup).toContain('aria-pressed="false"');
    expect(hiddenMarkup).toContain('data-visible="false"');
    expect(hiddenMarkup).toContain('password-eye-upper');
    expect(hiddenMarkup).toContain('password-eye-pupil');
    expect(hiddenMarkup).toContain('password-eye-lashes');

    const visibleMarkup = renderToStaticMarkup(
      createElement(PasswordInput, {
        id: 'pwd-test',
        name: 'pwd',
        visible: true,
        toggleLabel: 'Show confirm password',
        defaultValue: 'secret',
      }),
    );
    expect(visibleMarkup).toContain('type="text"');
    expect(visibleMarkup).toContain('aria-label="Show confirm password"');
    expect(visibleMarkup).toContain('aria-pressed="true"');
    expect(visibleMarkup).toContain('data-visible="true"');
  });

  it('FieldValidationCallout renders role="alert" callout only when messages exist', () => {
    expect(renderToStaticMarkup(createElement(FieldValidationCallout, { message: '' }))).toBe('');
    expect(renderToStaticMarkup(createElement(FieldValidationCallout, { messages: [] }))).toBe('');

    const html = renderToStaticMarkup(
      createElement(FieldValidationCallout, {
        id: 'field-err',
        message: 'Enter your password.',
      }),
    );
    expect(html).toContain('id="field-err"');
    expect(html).toContain('class="field-validation-callout"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('Enter your password.');
  });

  it('Login, Register, PairDevice, StudentEditor, and ReportFilter enforce noValidate and shared-device hygiene', () => {
    const loginHtml = renderToStaticMarkup(createElement(Login, { onSession: vi.fn() }));
    expect(loginHtml).toContain('noValidate=""');
    expect(loginHtml).toContain('name="ppdk-teacher-account"');
    expect(loginHtml).toContain('name="ppdk-teacher-secret"');
    expect(loginHtml).toContain('autoComplete="off"');
    expect(loginHtml).toContain('autoComplete="new-password"');
    expect(loginHtml).toContain('data-1p-ignore="true"');
    expect(loginHtml).not.toContain('password-toggle-row');

    const registerHtml = renderToStaticMarkup(createElement(Register, { onSession: vi.fn() }));
    expect(registerHtml).toContain('noValidate=""');
    expect(registerHtml).toContain('autoComplete="off"');
    expect(registerHtml).not.toContain('autoComplete="username"');
    expect(registerHtml).not.toContain('autoComplete="name"');
    expect(registerHtml.match(/data-1p-ignore="true"/g)).toHaveLength(5);
    expect(registerHtml.match(/data-lpignore="true"/g)).toHaveLength(5);
    expect(registerHtml.match(/data-bwignore="true"/g)).toHaveLength(5);
    expect(registerHtml.match(/data-form-type="other"/g)).toHaveLength(6);
    expect(registerHtml.match(/autoComplete="new-password"/g)).toHaveLength(2);
    expect(registerHtml).not.toContain('password-toggle-row');

    const idxKey = registerHtml.indexOf('for="register-key"');
    const idxUsername = registerHtml.indexOf('for="register-username"');
    const idxPassword = registerHtml.indexOf('for="register-password"');
    const idxConfirm = registerHtml.indexOf('for="register-confirm-password"');
    const idxDisplay = registerHtml.indexOf('for="register-display-name"');
    expect(idxKey).toBeGreaterThan(-1);
    expect(idxKey).toBeLessThan(idxUsername);
    expect(idxUsername).toBeLessThan(idxPassword);
    expect(idxPassword).toBeLessThan(idxConfirm);
    expect(idxConfirm).toBeLessThan(idxDisplay);
    expect(registerHtml).toContain('>Teacher display name<');
    expect(registerHtml).toContain('aria-label="Show registration key"');
    expect(registerHtml).toContain('aria-label="Show password"');
    expect(registerHtml).toContain('aria-label="Show confirm password"');

    const pairHtml = renderToStaticMarkup(
      createElement(PairDevice, {
        session: { mode: 'ANONYMOUS' },
        onSession: vi.fn(),
      }),
    );
    expect(pairHtml).toContain('noValidate=""');
    expect(pairHtml).toContain('Pair student tablet');
    expect(pairHtml).toContain('autoComplete="off"');
    expect(pairHtml).not.toContain('type="password"');

    const filterHtml = renderToStaticMarkup(
      createElement(ReportFilter, {
        applied: defaultFilter,
        catalog: [],
        onClose: vi.fn(),
        onApply: vi.fn(),
      }),
    );
    expect(filterHtml).toContain('noValidate=""');
    expect(filterHtml).toContain('local time (UTC+8)');
    expect(filterHtml).not.toContain('Asia/Kuala_Lumpur');
  });

  it('Register field validator enforces 5-field order and confirmPassword matching', () => {
    expect(REGISTER_FIELD_ORDER).toEqual([
      'registrationKey',
      'username',
      'password',
      'confirmPassword',
      'displayName',
    ]);
    expect(validateRegisterField('confirmPassword', '', 'ValidPass!123')).toBe(
      'Confirm your password.',
    );
    expect(validateRegisterField('confirmPassword', 'Mismatch!123', 'ValidPass!123')).toContain(
      'Passwords do not match',
    );
    expect(validateRegisterField('confirmPassword', 'ValidPass!123', 'ValidPass!123')).toBe('');
    expect(validateRegisterField('displayName', '')).toContain('teacher display name');
  });

  it('Dialog, StudentEditor, and AttemptDetail render centered modals with zero .drawer classes', () => {
    const modalHtml = renderToStaticMarkup(
      createElement(Dialog, {
        title: 'Centered modal',
        size: 'wide',
        onClose: vi.fn(),
        children: createElement('p', null, 'Body'),
      }),
    );
    expect(modalHtml).toContain('<dialog class="dialog-wide"');
    expect(modalHtml).not.toContain('drawer');

    const editorHtml = renderToStaticMarkup(
      createElement(StudentEditor, { onClose: vi.fn(), onSaved: vi.fn() }),
    );
    expect(editorHtml).toContain('noValidate=""');
    expect(editorHtml).toContain('dialog-wide');
    expect(editorHtml).not.toContain('drawer');

    const quickViewHtml = renderToStaticMarkup(
      createElement(AttemptDetail, {
        attemptId: 'att-1',
        quickView: true,
        onClose: vi.fn(),
      }),
    );
    expect(quickViewHtml).toContain('data-surface="S-12"');
    expect(quickViewHtml).toContain('dialog-wide');
    expect(quickViewHtml).not.toContain('drawer');
  });

  it('worker-core.js purges obsolete v1 shell caches on activate and caches /register shell route in v2', async () => {
    const workerSource = fs.readFileSync(
      path.resolve(process.cwd(), 'scripts/runtime/worker-core.js'),
      'utf8',
    );
    const listeners = new Map<string, (event: Record<string, unknown>) => void>();
    const cacheBuckets = new Map<string, Map<string, Response>>([
      ['ppdk.app-shell.v1', new Map()],
      ['ppdk.app-shell.v1.local-live.fusion-local-java', new Map()],
      ['ppdk.ui-art.v1', new Map()],
    ]);

    const cachesMock = {
      keys: async () => [...cacheBuckets.keys()],
      delete: async (key: string) => cacheBuckets.delete(key),
      open: async (name: string) => {
        if (!cacheBuckets.has(name)) cacheBuckets.set(name, new Map());
        const bucket = cacheBuckets.get(name)!;
        return {
          match: async (key: string) => bucket.get(key),
          put: async (key: string | Request, response: Response) => {
            const normalized = typeof key === 'string' ? key : key.url;
            bucket.set(normalized, response);
          },
        };
      },
    };

    const sandbox = {
      PPDK_WORKER_MODE: 'mock',
      URL,
      Response,
      caches: cachesMock,
      self: {
        location: {
          href: 'https://localhost:43429/ppdk-worker.js',
          origin: 'https://localhost:43429',
        },
        clients: { matchAll: async () => [], claim: async () => {} },
        skipWaiting: async () => {},
      },
      fetch: async () =>
        new Response(
          '<!doctype html><html><head><meta name="ppdk-runtime" content="mock:default" /></head></html>',
          { status: 200, headers: { 'Content-Type': 'text/html' } },
        ),
      addEventListener: (type: string, handler: (event: Record<string, unknown>) => void) => {
        listeners.set(type, handler);
      },
    };

    vm.runInNewContext(workerSource, sandbox);

    let activatePromise: Promise<unknown> | undefined;
    listeners.get('activate')!({
      stopImmediatePropagation() {},
      waitUntil(promise: Promise<unknown>) {
        activatePromise = promise;
      },
    });
    await activatePromise;

    expect(cacheBuckets.has('ppdk.app-shell.v1')).toBe(false);
    expect(cacheBuckets.has('ppdk.app-shell.v1.local-live.fusion-local-java')).toBe(false);
    expect(cacheBuckets.has('ppdk.ui-art.v1')).toBe(true);

    let fetchResponsePromise: Promise<Response> | undefined;
    listeners.get('fetch')!({
      request: {
        url: 'https://localhost:43429/register',
        mode: 'navigate',
        method: 'GET',
        cache: 'default',
      },
      stopImmediatePropagation() {},
      respondWith(promise: Promise<Response>) {
        fetchResponsePromise = promise;
      },
    });
    expect(fetchResponsePromise).toBeDefined();
    const res = await fetchResponsePromise!;
    expect(res.status).toBe(200);
    expect(cacheBuckets.has('ppdk.app-shell.v2')).toBe(true);
    expect(cacheBuckets.get('ppdk.app-shell.v2')!.has('/index.html')).toBe(true);

    // /pair is also served as an offline-capable app shell route, while /api/v1/**/events bypasses SW interception.
    let pairResponsePromise: Promise<Response> | undefined;
    listeners.get('fetch')!({
      request: {
        url: 'https://localhost:43429/pair?code=K7M-4PX',
        mode: 'navigate',
        method: 'GET',
        cache: 'default',
      },
      stopImmediatePropagation() {},
      respondWith(promise: Promise<Response>) {
        pairResponsePromise = promise;
      },
    });
    expect(pairResponsePromise).toBeDefined();
    expect((await pairResponsePromise!).status).toBe(200);

    let sseIntercepted = false;
    listeners.get('fetch')!({
      request: {
        url: 'https://localhost:43429/api/v1/classroom/events',
        mode: 'cors',
        method: 'GET',
        cache: 'no-store',
      },
      stopImmediatePropagation() {
        sseIntercepted = true;
      },
      respondWith() {
        sseIntercepted = true;
      },
    });
    expect(sseIntercepted).toBe(false);
  });
});
