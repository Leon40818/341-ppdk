import { realmName } from './realm';
import { artworkAssets } from '../components/artwork-assets';

const LEARNER_ESSENTIAL_UI_ASSETS = new Set<string>([
  'avatar-1',
  'avatar-2',
  'teacher',
  'cup',
  'numbers',
  'sunrise',
  'replay',
  'help',
  'pause',
  'skip',
  'sound',
  'sound-off',
  'celebration',
  'star',
  'leaf',
  'reward-star',
  'reward-leaf',
  'device',
  'sync',
  'check',
  'warning',
  'close',
  'arrow',
  'back',
]);

export async function prepareUiAssets(options?: { essentialOnly?: boolean }) {
  const cache = await caches.open(realmName('ppdk.ui-art.v1'));
  const entries = Object.entries(artworkAssets).filter(
    ([id]) => !options?.essentialOnly || LEARNER_ESSENTIAL_UI_ASSETS.has(id),
  );
  const concurrency = 6;
  let index = 0;
  async function worker() {
    while (index < entries.length) {
      const [id, asset] = entries[index++];
      const verify = async (response: Response) => {
        if (!response.ok) throw new Error('Picture unavailable: ' + id);
        const bytes = await response.clone().arrayBuffer();
        const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
          .map((byte) => byte.toString(16).padStart(2, '0'))
          .join('');
        if (digest !== asset.sha256) throw new Error('Picture integrity mismatch: ' + id);
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const validSize = bitmap.width === asset.width && bitmap.height === asset.height;
        bitmap.close();
        if (!validSize) throw new Error('Picture dimensions do not match: ' + id);
      };
      const cached = await cache.match(asset.src, { ignoreVary: true });
      if (cached) {
        try {
          await verify(cached);
          continue;
        } catch {
          /* Replace only this damaged UI entry after fresh bytes verify. */
        }
      }
      // Explicitly bypass prepared bytes during repair, even if tooling normalizes request.cache.
      const fresh = new URL(asset.src, location.href);
      fresh.searchParams.set('ppdk-ui-verify', asset.sha256);
      const response = await fetch(fresh, { cache: 'no-store' });
      await verify(response);
      await cache.put(asset.src, response);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, entries.length) }, worker));
}
