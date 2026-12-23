import { assertOfflineReady } from '../config/worker-runtime';
import { runtimeConfig } from '../config/runtime';
import { realmName } from './realm';
import { prepareUiAssets } from './ui-assets';
import { artworkAssets } from '../components/artwork-assets';
const SHELL_CACHE = realmName('ppdk.app-shell.v2');
interface PrecacheManifest {
  version: number;
  runtime: string;
  assets: string[];
}
async function readPrecacheManifest(expectedRuntime: string): Promise<string[] | undefined> {
  try {
    const response = await fetch('/precache-manifest.json', { cache: 'no-store' });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
      return undefined;
    const manifest = (await response.json()) as Partial<PrecacheManifest>;
    if (
      manifest.version !== 1 ||
      manifest.runtime !== expectedRuntime ||
      !Array.isArray(manifest.assets) ||
      manifest.assets.length === 0 ||
      manifest.assets.some((item) => typeof item !== 'string' || !item.startsWith('/'))
    )
      throw new Error('The app offline manifest could not be verified.');
    return manifest.assets;
  } catch (error) {
    if (error instanceof Error && error.message.includes('offline manifest')) throw error;
    return undefined;
  }
}
export async function prepareAppShell() {
  assertOfflineReady();
  const expectedRuntime = `${runtimeConfig?.apiMode}:${runtimeConfig?.realmId}`;
  const cache = await caches.open(SHELL_CACHE);
  const shell = await fetch('/', { cache: 'no-store' });
  if (
    !shell.ok ||
    !shell.headers.get('content-type')?.includes('text/html') ||
    !(await shell.clone().text()).includes(`name="ppdk-runtime" content="${expectedRuntime}"`)
  )
    throw new Error('The app could not be prepared for reopening offline.');
  await cache.put('/index.html', shell);
  await prepareUiAssets();
  const uiUrls = new Set(
    Object.values(artworkAssets).map((asset) => new URL(asset.src, location.href).href),
  );
  const manifestAssets = await readPrecacheManifest(expectedRuntime);
  if (manifestAssets) {
    for (const assetPath of manifestAssets) {
      const url = new URL(assetPath, location.origin);
      if (url.origin !== location.origin || uiUrls.has(url.href)) continue;
      const response = await fetch(url.href);
      if (!response.ok) throw new Error('App resource could not be cached: ' + url.pathname);
      await cache.put(url.href, response);
    }
    return;
  }
  if (!import.meta.env.DEV) {
    throw new Error('The app offline manifest could not be prepared.');
  }
  await Promise.all([
    import('../features/learning/LearnerArea'),
    import('../features/classroom/ClassroomArea'),
    import('../api/parse'),
  ]);
  const urls = new Set(performance.getEntriesByType('resource').map((entry) => entry.name));
  for (const value of urls) {
    const url = new URL(value);
    const assetIdentity = new URL(value);
    if (assetIdentity.searchParams.has('ppdk-ui-verify'))
      assetIdentity.searchParams.delete('ppdk-ui-verify');
    if (
      url.origin !== location.origin ||
      uiUrls.has(assetIdentity.href) ||
      (!/^\/(assets|src|node_modules|@vite|@react-refresh)\//.test(url.pathname) &&
        url.pathname !== '/@react-refresh')
    )
      continue;
    const response = await fetch(url.href);
    if (!response.ok) throw new Error('App resource could not be cached: ' + url.pathname);
    await cache.put(url.href, response);
  }
}
