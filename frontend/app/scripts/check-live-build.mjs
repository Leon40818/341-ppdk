import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
const walk = (dir) =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)],
    );
const files = walk('dist-live');
for (const file of files)
  if (/(^|[\\/])(ppdk-worker|mockServiceWorker)\.js$/.test(file))
    throw Error('Live output contains a Mock worker: ' + file);
if (!fs.existsSync('dist-live/ppdk-live-worker.js')) throw Error('Live worker is missing.');
const graph = JSON.parse(fs.readFileSync('dist-live/ppdk-live-graph.json', 'utf8'));
if (graph.some((id) => /(?:^|\/)(?:mocks|msw|features\/dev)(?:\/|$)/.test(id)))
  throw Error('Live module graph contains Mock code.');
for (const file of files.filter((f) => f.endsWith('.js'))) {
  const text = fs.readFileSync(file, 'utf8');
  if (/(?:mockServiceWorker|__PPDK_MOCK__|ppdk-mock-register-key)/.test(text))
    throw Error('Live JS bundle leaked Mock seed/runtime token: ' + file);
}
const sourceContent = walk('public/content');
for (const source of sourceContent) {
  const target = path.join('dist-live', path.relative('public', source));
  if (!fs.existsSync(target) || !fs.readFileSync(source).equals(fs.readFileSync(target)))
    throw Error('Content differs from the frozen source: ' + source);
}
const size = (ext) =>
  files
    .filter((file) => file.endsWith(ext))
    .reduce((total, file) => total + gzipSync(fs.readFileSync(file)).length, 0);
const html = fs.readFileSync('dist-live/index.html', 'utf8');
const entryFiles = [
  ...new Set(
    [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)].map((match) =>
      path.join('dist-live', match[1].slice(1)),
    ),
  ),
];
const entryJsGzipBytes = entryFiles.reduce(
  (total, file) => total + gzipSync(fs.readFileSync(file)).length,
  0,
);
if (!fs.existsSync('dist-live/precache-manifest.json'))
  throw Error('Live precache-manifest.json is missing.');
const manifest = JSON.parse(fs.readFileSync('dist-live/precache-manifest.json', 'utf8'));
const expectedAssets = files
  .map((file) => '/' + path.relative('dist-live', file).replaceAll('\\', '/'))
  .filter((rel) => rel.startsWith('/assets/') && (rel.endsWith('.js') || rel.endsWith('.css')))
  .sort();
if (
  manifest.version !== 1 ||
  !Array.isArray(manifest.assets) ||
  JSON.stringify([...manifest.assets].sort()) !== JSON.stringify(expectedAssets)
)
  throw Error('Live precache-manifest.json does not match emitted assets.');
const jsGzipBytes = size('.js');
const cssGzipBytes = size('.css');
// Includes lazy-loaded ReportCharts (recharts) and Classroom v2.1 FSM/WebAudio/HelpDock/Canvas chunks while keeping entryJs tight.
if (entryJsGzipBytes > 120 * 1024 || jsGzipBytes > 360 * 1024 || cssGzipBytes > 50 * 1024)
  throw Error('Live bundle exceeds existing gzip limits.');
console.log(
  JSON.stringify({
    modules: graph.length,
    contentFiles: sourceContent.length,
    precacheAssets: manifest.assets.length,
    entryJsGzipBytes,
    jsGzipBytes,
    cssGzipBytes,
    noMockWorkerOrGraph: true,
  }),
);
