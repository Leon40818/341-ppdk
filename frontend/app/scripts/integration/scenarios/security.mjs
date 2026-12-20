import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { createStudent, signOut } from './teacher.mjs';

async function cookieAndSessionRotation(h) {
  const { context, page } = h;
  h.step('real_cookie_csrf_rotation_and_old_session_revocation');
  const before = (await context.cookies(h.options.browserOrigin)).find(
    (cookie) => cookie.name === '__Host-ppdk-session',
  );
  const oldCookies = await context.cookies(h.options.browserOrigin);
  const csrfBefore = await h.call('/api/v1/auth/csrf');
  await h.login();
  const after = (await context.cookies(h.options.browserOrigin)).find(
    (cookie) => cookie.name === '__Host-ppdk-session',
  );
  const csrfAfter = await h.call('/api/v1/auth/csrf');
  h.check(
    'Secure HttpOnly host Cookie rotates on actual UI reauthentication',
    before &&
      after &&
      before.value !== after.value &&
      after.secure &&
      after.httpOnly &&
      after.sameSite === 'Lax' &&
      after.path === '/' &&
      after.domain === 'localhost',
  );
  h.check('Actual CSRF token rotates', csrfBefore.body.token !== csrfAfter.body.token);
  h.result.cookieAttributes = {
    name: after.name,
    secure: after.secure,
    httpOnly: after.httpOnly,
    sameSite: after.sameSite,
    path: after.path,
    domain: after.domain,
  };
  const stale = await h.browser.newContext({ ignoreHTTPSErrors: false });
  try {
    await stale.addCookies(oldCookies);
    const oldPage = await stale.newPage();
    await oldPage.goto(h.options.browserOrigin + '/content/object-recognition/v1/bag-c1.svg');
    const old = await oldPage.evaluate(async () => {
      const session = await (
        await fetch('/api/v1/auth/session', { credentials: 'same-origin' })
      ).json();
      const denied = await fetch('/api/v1/students', { credentials: 'same-origin' });
      return { mode: session.mode, status: denied.status };
    });
    h.check(
      'Old real cookie is anonymous and cannot read teacher data',
      old.mode === 'ANONYMOUS' && old.status === 401,
    );
    h.result.oldSession = old;
  } finally {
    await stale.close();
  }
  const rejected = await page.evaluate(async (oldToken) => {
    const response = await fetch('/api/v1/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { [oldToken.headerName]: oldToken.token },
    });
    const body = await response.json();
    return { status: response.status, code: body.code };
  }, csrfBefore.body);
  h.check(
    'Old CSRF is actually rejected while current session remains usable',
    rejected.status === 403 && rejected.code === 'CSRF_INVALID',
  );
}

async function wrongOrigin(h) {
  h.step('actual_wrong_origin_rejection_with_verified_node_tls');
  const cookies = await h.context.cookies(h.options.browserOrigin);
  const response = await new Promise((resolve, reject) => {
    const request = https.get(
      h.options.browserOrigin + '/api/v1/auth/csrf',
      {
        ca: fs.readFileSync(path.join(h.options.backendRoot, '.verification/tls/local.pem')),
        rejectUnauthorized: true,
        headers: {
          Origin: 'https://wrong-origin.invalid',
          Cookie: cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; '),
        },
      },
      (response) => {
        const chunks = [];
        response.on('data', (part) => chunks.push(part));
        response.on('end', () =>
          resolve({ status: response.statusCode, code: JSON.parse(Buffer.concat(chunks)).code }),
        );
      },
    );
    request.on('error', reject);
    request.setTimeout(15000, () => request.destroy(new Error('Scoped Origin probe timed out.')));
  });
  h.check(
    'Proxy preserves deliberately wrong Origin and provider rejects it',
    response.status === 403 && response.code === 'ORIGIN_FORBIDDEN',
  );
  h.result.wrongOrigin = response;
}

async function otherTeacher(h, student) {
  h.step('actual_other_teacher_isolation');
  const original = await h.call('/api/v1/students/' + student.id);
  await h.login('b');
  const list = await h.call('/api/v1/students?page=0&pageSize=50&includeArchived=true');
  const read = await h.call('/api/v1/students/' + student.id);
  const patch = await h.call('/api/v1/students/' + student.id, {
    method: 'PATCH',
    etag: original.etag,
    body: { alias: 'T09-denied-other-owner' },
  });
  h.check(
    'Other teacher cannot list, read or change the first owner profile',
    list.status === 200 &&
      !list.body.items.some((entry) => entry.id === student.id) &&
      read.status === 404 &&
      patch.status === 404,
  );
  await h.page.goto(h.options.browserOrigin + '/teacher/students/' + student.id);
  await h.expect(h.page.getByText('Profile unavailable', { exact: true })).toBeVisible();
  await h.expect(h.page.getByRole('heading', { name: student.alias, exact: true })).toHaveCount(0);
  await h.login();
  const unchanged = await h.call('/api/v1/students/' + student.id);
  h.check(
    'Denied write did not alter original profile version or alias',
    unchanged.body.version === student.version && unchanged.body.alias === student.alias,
  );
}

async function realReportAuthenticationRecovery(h, student) {
  h.step('real_revocation_report_401_and_explicit_signin_recovery');
  await h.page.goto(h.options.browserOrigin + '/teacher/students/' + student.id);
  await h.expect(h.page.getByRole('heading', { name: student.alias, exact: true })).toBeVisible();
  const logout = await h.call('/api/v1/auth/logout', { method: 'POST' });
  h.check('Real server-side logout succeeds before cached UI navigation', logout.status === 204);
  await h.page
    .getByRole('navigation', { name: 'Student workspace' })
    .getByRole('link', { name: 'Progress', exact: true })
    .click();
  await h.expect(h.page.getByRole('link', { name: 'Sign in again', exact: true })).toHaveCount(1);
  h.check(
    'Actual report requests rejected after revocation',
    h.result.requests.some(
      (request) => request.path.endsWith('/summary') && request.status === 401,
    ),
  );
  await h.page.getByRole('link', { name: 'Sign in again', exact: true }).click();
  await h.login();
  h.step('real_report_reauthentication_restores_all_dates_empty_state');
  await h.page.goto(h.options.browserOrigin + '/teacher/students/' + student.id);
  await h.page
    .getByRole('navigation', { name: 'Student workspace' })
    .getByRole('link', { name: 'Progress', exact: true })
    .click();
  await h.page.getByLabel('Reporting period', { exact: true }).selectOption('all');
  await h.page.getByRole('button', { name: 'Apply', exact: true }).click();
  await h.expect(h.page.getByText('No confirmed records yet', { exact: true })).toBeVisible();
}

async function rejectedLoginRecovery(h) {
  h.step('actual_wrong_credentials_401_and_same_form_recovery');
  const { page, expect } = h;
  await page.goto(h.options.browserOrigin + '/login?reauth=1');
  await expect(page.getByRole('heading', { name: 'Teacher sign in', exact: true })).toBeVisible();
  await page.getByLabel('Username', { exact: true }).fill('demo-a');
  // Deliberately invalid public test input, never a private credential.
  await page.getByLabel('Password', { exact: true }).fill('fusion-r2-deliberately-invalid');
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/v1/auth/login' && r.request().method() === 'POST',
    ),
    page.getByRole('button', { name: 'Sign in', exact: true }).click(),
  ]);
  h.check('Wrong credentials receive the actual provider 401', response.status() === 401);
  await expect(page.getByText('Unable to sign in', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Username', { exact: true })).toHaveValue('demo-a');
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled();
  const anonymous = await h.call('/api/v1/auth/session');
  h.check(
    'Rejected login keeps form candidate and anonymous identity',
    anonymous.body.mode === 'ANONYMOUS',
  );
  await h.login('a', { reuseForm: true });
  h.check(
    'Corrected private credentials recover on the same explicit form',
    new URL(page.url()).pathname === '/teacher/students',
  );
  await signOut(h);
}

export async function run(h) {
  await h.login();
  const student = await createStudent(h, 'isolation');
  await cookieAndSessionRotation(h);
  await wrongOrigin(h);
  const missing = await h.call('/api/v1/auth/logout', { method: 'POST', csrf: false });
  h.check(
    'Missing CSRF is actually rejected',
    missing.status === 403 && missing.body.code === 'CSRF_INVALID',
  );
  const invalid = await h.call('/api/v1/students', {
    method: 'POST',
    body: { alias: '', avatarKey: 'AVATAR_1', settings: student.settings },
  });
  h.check('Invalid synthetic profile is actually rejected', invalid.status === 422);
  await otherTeacher(h, student);
  await realReportAuthenticationRecovery(h, student);
  await signOut(h);
  await rejectedLoginRecovery(h);
}
