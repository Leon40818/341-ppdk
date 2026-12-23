import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { parseOptions, verifyProvider } from './config.mjs';
import { openSession, finishSession } from './live-lifecycle.mjs';

export const appRoot = fileURLToPath(new URL('../..', import.meta.url));
export const hash = (value) => createHash('sha256').update(value).digest('hex');

// Comparison witness only, not the provider's canonical payload hash. Preserve
// array order and normalize equivalent instant spellings returned by JSON codecs.
export function evidenceFingerprint(value) {
  function normalize(entry) {
    if (Array.isArray(entry)) return entry.map(normalize);
    if (entry && typeof entry === 'object')
      return Object.fromEntries(
        Object.keys(entry)
          .sort()
          .map((key) => [key, normalize(entry[key])]),
      );
    if (typeof entry !== 'string') return entry;
    if (/^\d{4}-\d\d-\d\dT/.test(entry)) return Date.parse(entry);
    return entry.normalize('NFC');
  }
  return hash(JSON.stringify(normalize(value)));
}

export function guardedRoute(h, handler) {
  return async (route) => {
    try {
      await handler(route);
    } catch (error) {
      h.result.asyncFailure = { stage: h.result.stage, errorClass: error.constructor.name };
      await route.abort('failed').catch(() => {});
    }
  };
}

export async function openHarness(args, scenario) {
  const options = parseOptions(args);
  const { owner } = verifyProvider(options, appRoot);
  const parent = fs.realpathSync(path.dirname(options.output));
  const root = fs.realpathSync(path.join(appRoot, '../verification'));
  if (!parent.startsWith(root + path.sep) || fs.existsSync(options.output))
    throw new Error('Use a fresh output inside the verification tree.');
  const result = {
    scenario,
    status: 'in_progress',
    stage: 'trusted_navigation',
    runTag: `T09-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`,
    browserOrigin: options.browserOrigin,
    realm: options.realm,
    providerPid: owner.pid,
    providerJarSha256: owner.jarSha256,
    checks: [],
    requests: [],
    synthetic: {},
  };
  fs.writeFileSync(
    options.output + '.start.json',
    JSON.stringify(
      {
        scenario,
        runTag: result.runTag,
        runnerPid: process.pid,
        startedUtc: new Date().toISOString(),
        providerPid: owner.pid,
      },
      null,
      2,
    ) + '\n',
    { flag: 'wx' },
  );
  let resources;
  try {
    resources = await openSession(chromium);
  } catch (error) {
    result.status = 'failed';
    result.stage = 'browser_initialization';
    result.failure = error.details;
    fs.writeFileSync(options.output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    throw new Error('Scoped browser initialization failed; inspect sanitized evidence.');
  }
  const { browser, context, page } = resources;
  const origins = new Set();
  const attemptWitnesses = new Map();
  const extraContexts = [];
  let pageErrors = 0;
  let developmentSourceLoaded = false;
  function attachTelemetry(targetPage) {
    targetPage.setDefaultTimeout(15000);
    targetPage.on('pageerror', () => pageErrors++);
    targetPage.on('request', (request) => {
      const url = new URL(request.url());
      origins.add(url.origin);
      if (url.pathname.startsWith('/src/')) developmentSourceLoaded = true;
      if (request.method() === 'PUT' && /^\/api\/v1\/attempts\/[a-f0-9-]+$/.test(url.pathname)) {
        const raw = request.postData();
        try {
          const envelope = JSON.parse(raw);
          if (!attemptWitnesses.has(envelope.attemptId))
            attemptWitnesses.set(envelope.attemptId, {
              attemptId: envelope.attemptId,
              rawBodySha256: hash(raw),
              fingerprint: evidenceFingerprint(envelope),
              itemIds: envelope.items.map((item) => item.itemId),
            });
        } catch {
          // Invalid transport probes are classified by their actual HTTP response.
        }
      }
    });
    targetPage.on('response', (response) => {
      const url = new URL(response.url());
      if (url.origin !== options.browserOrigin || !url.pathname.startsWith('/api/v1/')) return;
      const request = response.request();
      result.requests.push({
        method: request.method(),
        path: url.pathname,
        query: url.search,
        status: response.status(),
        fromServiceWorker: response.fromServiceWorker(),
      });
    });
  }
  function createCaller(targetPage) {
    return async (route, { method = 'GET', body, rawBody, etag, csrf = true } = {}) => {
      if (!route.startsWith('/api/v1/') || route.startsWith('/api/v1/auth/login'))
        throw new Error('Use scoped API probes; authentication stays in the private UI helper.');
      return targetPage.evaluate(
        async ({ route, method, body, rawBody, etag, csrf }) => {
          const headers = { Accept: 'application/json' };
          if (method !== 'GET' && csrf) {
            const tokenResponse = await fetch('/api/v1/auth/csrf', { credentials: 'same-origin' });
            const token = await tokenResponse.json();
            headers[token.headerName] = token.token;
          }
          if (etag !== undefined) headers['If-Match'] = etag;
          if (body !== undefined || rawBody !== undefined)
            headers['Content-Type'] = 'application/json';
          const response = await fetch(route, {
            method,
            credentials: 'same-origin',
            headers,
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
            ...(rawBody !== undefined ? { body: rawBody } : {}),
          });
          const text = response.status === 204 ? '' : await response.text();
          let content = null;
          if (text) {
            try {
              content = JSON.parse(text);
            } catch {
              content = text;
            }
          }
          return { status: response.status, etag: response.headers.get('ETag'), body: content };
        },
        { route, method, body, rawBody, etag, csrf },
      );
    };
  }
  attachTelemetry(page);
  const h = {
    options,
    result,
    browser,
    context,
    page,
    expect,
    witnessFor(id) {
      return attemptWitnesses.get(id);
    },
    async openKioskContext() {
      const kioskContext = await browser.newContext({ ignoreHTTPSErrors: false });
      extraContexts.push(kioskContext);
      const kioskPage = await kioskContext.newPage();
      attachTelemetry(kioskPage);
      return {
        context: kioskContext,
        page: kioskPage,
        call: createCaller(kioskPage),
        async close() {
          const idx = extraContexts.indexOf(kioskContext);
          if (idx >= 0) extraContexts.splice(idx, 1);
          await kioskContext.close();
        },
      };
    },
    step(stage) {
      result.stage = stage;
    },
    check(name, passed, details) {
      result.checks.push({ name, passed: Boolean(passed), ...(details ? { details } : {}) });
      if (!passed) throw new Error('A named scoped assertion failed.');
    },
    async login(user = 'a', { reuseForm = false } = {}) {
      h.step(`ui_login_${user}`);
      if (reuseForm) {
        await expect(page).toHaveURL(options.browserOrigin + '/login?reauth=1');
      } else {
        const response = await page.goto(options.browserOrigin + '/login?reauth=1');
        result.tls = await response.securityDetails();
      }
      await expect(page.locator('meta[name="ppdk-runtime"]')).toHaveAttribute(
        'content',
        `local-live:${options.realm}`,
      );
      await page.getByLabel('Username', { exact: true }).fill(`demo-${user}`);
      const control = page.getByLabel('Password', { exact: true });
      await control.waitFor({ state: 'visible' });
      let password = JSON.parse(
        fs.readFileSync(
          path.join(options.backendRoot, '.verification/service/credentials.json'),
          'utf8',
        ),
      )[`PPDK_DEMO_PASSWORD_${user.toUpperCase()}`];
      if (typeof password !== 'string' || !password) throw new Error('Private input unavailable.');
      try {
        await control.fill(password);
      } finally {
        password = undefined;
      }
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(page).toHaveURL(options.browserOrigin + '/teacher/students');
      await expect(page.getByRole('heading', { name: 'Students', exact: true })).toBeVisible();
    },
    call: createCaller(page),
    async finish() {
      h.check('All controlled interception callbacks completed safely', !result.asyncFailure);
      h.check('No page execution errors', pageErrors === 0);
      h.check(
        'Only the declared local browser origin was requested',
        [...origins].every((origin) => origin === options.browserOrigin),
      );
      h.check(
        'Real API responses were not served by a worker',
        result.requests.every((request) => !request.fromServiceWorker),
      );
      h.check('No development source modules were loaded', !developmentSourceLoaded);
      result.status = 'passed';
      result.stage = 'completed';
    },
    async close() {
      for (const extra of extraContexts.splice(0)) {
        await extra.close().catch(() => {});
      }
      result.attemptWitnesses = [...attemptWitnesses.values()];
      return finishSession(resources, result, (final) => {
        fs.writeFileSync(options.output, JSON.stringify(final, null, 2) + '\n', { flag: 'wx' });
      });
    },
  };
  return h;
}
