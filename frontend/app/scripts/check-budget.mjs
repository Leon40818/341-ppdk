import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const walk = (p) =>
  fs
    .readdirSync(p, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(path.join(p, e.name)) : [path.join(p, e.name)]));

const gzipSize = (file) => gzipSync(fs.readFileSync(file)).length;
const isMockTooling = (file) => /(^|[\\/])(browser-[^\\/]+|mockServiceWorker)\.js$/.test(file);

function entryScripts(dir) {
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  const matches = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)];
  return [...new Set(matches.map((match) => path.join(dir, match[1].slice(1))))];
}

function checkPrecacheManifest(dir, files) {
  const manifestPath = path.join(dir, 'precache-manifest.json');
  if (!fs.existsSync(manifestPath)) throw new Error('Missing precache-manifest.json in ' + dir);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (manifest.version !== 1 || !Array.isArray(manifest.assets) || manifest.assets.length === 0)
    throw new Error('Invalid precache-manifest.json in ' + dir);
  const expected = files
    .map((file) => '/' + path.relative(dir, file).replaceAll('\\', '/'))
    .filter((rel) => rel.startsWith('/assets/') && (rel.endsWith('.js') || rel.endsWith('.css')))
    .sort();
  const actual = [...manifest.assets].sort();
  if (JSON.stringify(expected) !== JSON.stringify(actual))
    throw new Error('precache-manifest.json does not match emitted assets in ' + dir);
  for (const required of ['LearnerArea', 'ClassroomArea', 'parse', 'ReportCharts']) {
    if (!actual.some((asset) => asset.includes(required)))
      throw new Error(`Missing lazy chunk ${required} in ${dir}/precache-manifest.json`);
  }
  return actual.length;
}

function measureDir(dir, includeMockSplit) {
  const files = walk(dir);
  if (files.some((f) => f.includes('ui-references') || /UI-\d{3}/.test(f)))
    throw new Error('Reference screenshots must not enter the app bundle');
  const precacheAssetCount = checkPrecacheManifest(dir, files);
  const jsFiles = files.filter((f) => f.endsWith('.js'));
  const cssFiles = files.filter((f) => f.endsWith('.css'));
  const appJsFiles = includeMockSplit ? jsFiles.filter((f) => !isMockTooling(f)) : jsFiles;
  const mockJsFiles = includeMockSplit ? jsFiles.filter(isMockTooling) : [];
  const entryFiles = entryScripts(dir);
  if (entryFiles.length === 0) throw new Error('No entry JS found in ' + dir + '/index.html');
  return {
    entryJsGzipBytes: entryFiles.reduce((sum, f) => sum + gzipSize(f), 0),
    appJsGzipBytes: appJsFiles.reduce((sum, f) => sum + gzipSize(f), 0),
    ...(includeMockSplit
      ? { mockToolingJsGzipBytes: mockJsFiles.reduce((sum, f) => sum + gzipSize(f), 0) }
      : {}),
    cssGzipBytes: cssFiles.reduce((sum, f) => sum + gzipSize(f), 0),
    precacheAssetCount,
  };
}

const limits = {
  entryJs: 120 * 1024,
  // Includes lazy-loaded ReportCharts (recharts) and Classroom v2.1 FSM/WebAudio/HelpDock/Canvas chunks while keeping entryJs tight.
  appJs: 360 * 1024,
  mockToolingJs: 220 * 1024,
  css: 50 * 1024,
};

const dist = measureDir('dist', true);
const distLive = fs.existsSync('dist-live/index.html') ? measureDir('dist-live', false) : undefined;
const report = {
  dist,
  ...(distLive ? { distLive } : {}),
  // Keep top-level summary fields aligned with product (non-mock) budgets.
  jsGzipBytes: dist.appJsGzipBytes,
  cssGzipBytes: dist.cssGzipBytes,
  limits,
};
console.log(JSON.stringify(report));

if (
  dist.entryJsGzipBytes > limits.entryJs ||
  dist.appJsGzipBytes > limits.appJs ||
  (dist.mockToolingJsGzipBytes ?? 0) > limits.mockToolingJs ||
  dist.cssGzipBytes > limits.css
)
  process.exit(1);
if (
  distLive &&
  (distLive.entryJsGzipBytes > limits.entryJs ||
    distLive.appJsGzipBytes > limits.appJs ||
    distLive.cssGzipBytes > limits.css)
)
  process.exit(1);
