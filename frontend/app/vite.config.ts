import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
export default defineConfig(({ command }) => {
  const runtime = process.env.PPDK_RUNTIME_MODE ?? 'mock';
  const realm = runtime === 'mock' ? 'default' : (process.env.PPDK_PROVIDER_REALM ?? '');
  const liveBuild = command === 'build' && runtime === 'local-live';
  return {
    define: {
      __PPDK_BUILD_MODE__: JSON.stringify(runtime),
      __PPDK_PROVIDER_REALM__: JSON.stringify(realm),
    },
    publicDir: command === 'build' ? false : 'public',
    plugins: [
      react(),
      {
        name: 'ppdk-runtime-assets',
        transformIndexHtml(html) {
          return html
            .replace(
              '<head>',
              `<head>\n    <meta name="ppdk-runtime" content="${runtime}:${realm}" />`,
            )
            .replace(
              'PPDK Learning · Mock prototype',
              runtime === 'mock' ? 'PPDK Learning · Mock prototype' : 'PPDK Learning',
            );
        },
        generateBundle(_options, bundle) {
          const copy = (dir: string) => {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
              const file = path.join(dir, entry.name);
              if (entry.isDirectory()) copy(file);
              else
                this.emitFile({
                  type: 'asset',
                  fileName: path.relative('public', file).replaceAll('\\', '/'),
                  source: fs.readFileSync(file),
                });
            }
          };
          copy('public/content');
          const workers = liveBuild
            ? ['ppdk-live-worker.js']
            : ['ppdk-worker.js', 'mockServiceWorker.js'];
          for (const fileName of workers)
            this.emitFile({
              type: 'asset',
              fileName,
              source: fs.readFileSync('public/' + fileName),
            });
          const precacheAssets = [
            ...new Set(
              Object.values(bundle)
                .map((entry) => entry.fileName.replaceAll('\\', '/'))
                .filter(
                  (fileName) =>
                    fileName.startsWith('assets/') &&
                    (fileName.endsWith('.js') || fileName.endsWith('.css')),
                ),
            ),
          ].sort();
          this.emitFile({
            type: 'asset',
            fileName: 'precache-manifest.json',
            source: JSON.stringify(
              {
                version: 1,
                runtime: `${runtime}:${realm}`,
                assets: precacheAssets.map((fileName) => '/' + fileName),
              },
              null,
              2,
            ),
          });
          if (!liveBuild) return;
          const graph = [
            ...new Set(
              Object.values(bundle).flatMap((entry) =>
                entry.type === 'chunk' ? Object.keys(entry.modules) : [],
              ),
            ),
          ].map((id) => id.replaceAll('\\', '/'));
          if (graph.some((id) => /(?:^|\/)(?:mocks|msw|features\/dev)(?:\/|$)/.test(id)))
            throw new Error('Mock module reached live output.');
          this.emitFile({
            type: 'asset',
            fileName: 'ppdk-live-graph.json',
            source: JSON.stringify(
              graph.map((id) =>
                id.includes('/src/')
                  ? id.slice(id.lastIndexOf('/src/') + 1)
                  : id.slice(id.lastIndexOf('/node_modules/') + 1),
              ),
              null,
              2,
            ),
          });
        },
      },
    ],
    server: {
      host: '127.0.0.1',
      watch: {
        ignored: [
          '**/dist',
          '**/dist/**',
          '**/dist-live/**',
          '**/storybook-static/**',
          '**/test-results/**',
          '**/playwright-report/**',
        ],
      },
    },
    build: {
      target: 'esnext',
      outDir: liveBuild ? 'dist-live' : 'dist',
      sourcemap: true,
      emptyOutDir: false,
      assetsInlineLimit: 0,
      // The course runtime targets maintained Chromium, which supports native modulepreload.
      modulePreload: { polyfill: false },
    },
    test: { include: ['src/**/*.test.ts'] },
  };
});
