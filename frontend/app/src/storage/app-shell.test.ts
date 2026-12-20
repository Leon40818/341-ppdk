import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const stubs = vi.hoisted(() => ({
  assertOfflineReady: vi.fn(),
  prepareUiAssets: vi.fn(),
}));
vi.mock('../config/worker-runtime', () => ({ assertOfflineReady: stubs.assertOfflineReady }));
vi.mock('../config/runtime', () => ({
  runtimeConfig: { apiMode: 'local-live', realmId: 'test-realm' },
}));
vi.mock('./realm', () => ({ realmName: (name: string) => name }));
vi.mock('./ui-assets', () => ({ prepareUiAssets: stubs.prepareUiAssets }));
vi.mock('../components/artwork-assets', () => ({
  artworkAssets: {
    cup: { src: '/assets/cup-abc.png', width: 64, height: 64, sha256: 'deadbeef' },
  },
}));

import { prepareAppShell } from './app-shell';

const stored = new Map<string, Response>();
beforeEach(() => {
  stored.clear();
  vi.clearAllMocks();
  vi.stubGlobal('location', new URL('https://localhost:43429/teacher/students/1/handoff'));
  vi.stubGlobal('caches', {
    open: vi.fn(async () => ({
      put: vi.fn(async (key: string, value: Response) => {
        stored.set(key, value);
      }),
    })),
  });
});
afterEach(() => vi.unstubAllGlobals());

it('precaches all lazy chunks listed in precache-manifest.json without overwriting verified UI PNGs', async () => {
  const manifest = {
    version: 1,
    runtime: 'local-live:test-realm',
    assets: [
      '/assets/index-1.js',
      '/assets/LearnerArea-2.js',
      '/assets/AdultHelp-3.js',
      '/assets/parse-4.js',
      '/assets/index-5.css',
      '/assets/cup-abc.png',
    ],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      if (input === '/')
        return new Response(
          '<html><head><meta name="ppdk-runtime" content="local-live:test-realm" /></head></html>',
          { status: 200, headers: { 'Content-Type': 'text/html' } },
        );
      if (input === '/precache-manifest.json')
        return new Response(JSON.stringify(manifest), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      return new Response('/* chunk */', {
        status: 200,
        headers: { 'Content-Type': 'application/javascript' },
      });
    }),
  );

  await prepareAppShell();
  expect(caches.open).toHaveBeenCalledWith('ppdk.app-shell.v2');
  expect(stubs.prepareUiAssets).toHaveBeenCalledTimes(1);
  expect(stored.has('/index.html')).toBe(true);
  expect(stored.has('https://localhost:43429/assets/LearnerArea-2.js')).toBe(true);
  expect(stored.has('https://localhost:43429/assets/AdultHelp-3.js')).toBe(true);
  expect(stored.has('https://localhost:43429/assets/parse-4.js')).toBe(true);
  expect(stored.has('https://localhost:43429/assets/index-5.css')).toBe(true);
  expect(stored.has('https://localhost:43429/assets/cup-abc.png')).toBe(false);
});

it('rejects a precache manifest whose runtime identity does not match', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      if (input === '/')
        return new Response(
          '<html><head><meta name="ppdk-runtime" content="local-live:test-realm" /></head></html>',
          { status: 200, headers: { 'Content-Type': 'text/html' } },
        );
      return new Response(
        JSON.stringify({ version: 1, runtime: 'mock:default', assets: ['/assets/index-1.js'] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }),
  );
  await expect(prepareAppShell()).rejects.toThrow(/offline manifest/i);
});
