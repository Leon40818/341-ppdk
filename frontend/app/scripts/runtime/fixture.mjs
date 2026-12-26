// Local consumer fixture: serves built assets and a minimal anonymous API response.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const port = Number(process.argv[2]);
let mode = process.argv[3];
let workerRevision = 0;
let legacyWorker = false;
let identityFault;
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav',
  '.map': 'application/json',
};
http
  .createServer((req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    if (/^\/__fixture__\/identity\/(nonce|version|clear)$/.test(url.pathname)) {
      identityFault = url.pathname.split('/').at(-1);
      res.end('identity fixture updated');
      return;
    }
    if (url.pathname === '/__fixture__/worker-legacy') {
      legacyWorker = true;
      res.end('legacy');
      return;
    }
    if (url.pathname === '/__fixture__/worker-current') {
      legacyWorker = false;
      res.end('current');
      return;
    }
    if (url.pathname === '/__fixture__/worker-update') {
      workerRevision++;
      res.end(String(workerRevision));
      return;
    }
    if (url.pathname === '/__fixture__/mode/live') {
      mode = 'live';
      res.end('live');
      return;
    }
    if (url.pathname === '/__fixture__/mode/mock') {
      mode = 'mock';
      res.end('mock');
      return;
    }
    if (url.pathname === '/__fixture__/takeover-worker.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript', 'Service-Worker-Allowed': '/' });
      res.end(
        "self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));",
      );
      return;
    }
    if (url.pathname === '/__fixture__/foreign-worker.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript', 'Service-Worker-Allowed': '/' });
      res.end("self.addEventListener('fetch',()=>{});");
      return;
    }
    if (url.pathname === '/__fixture__/blank') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<title>Fixture</title>');
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      res.writeHead(url.pathname === '/api/v1/auth/session' ? 200 : 404, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'X-PPDK-Fixture': 'local-consumer',
      });
      res.end(
        JSON.stringify(
          url.pathname === '/api/v1/auth/session'
            ? { mode: 'ANONYMOUS' }
            : { detail: 'Not implemented in local consumer fixture.' },
        ),
      );
      return;
    }
    const root = path.resolve(mode === 'mock' ? 'dist' : 'dist-live');
    if (
      url.pathname === '/ppdk-live-worker.js' &&
      (identityFault === 'nonce' || identityFault === 'version')
    ) {
      res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' });
      res.end(`self.addEventListener('message', event => {
        if (event.data?.type === 'PPDK_IDENTIFY') event.ports[0].postMessage({
          nonce: ${identityFault === 'nonce' ? "'wrong-nonce'" : 'event.data.nonce'},
          mode: 'local-live', realm: new URL(self.location.href).searchParams.get('realm'),
          version: ${identityFault === 'version' ? '1' : '2'}
        });
      });`);
      return;
    }
    const requested = path.resolve(root, '.' + decodeURIComponent(url.pathname));
    if (!requested.startsWith(root + path.sep) && requested !== root) {
      res.writeHead(403);
      res.end();
      return;
    }
    if (url.pathname === '/ppdk-worker.js' && mode === 'mock') {
      res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' });
      res.end(
        fs.readFileSync(
          legacyWorker ? 'scripts/offline-worker.js' : path.join(root, 'ppdk-worker.js'),
          'utf8',
        ) + `\n// fixture-revision ${workerRevision}\n`,
      );
      return;
    }
    if (url.pathname === '/ppdk-live-worker.js' && mode === 'live') {
      res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' });
      res.end(
        fs.readFileSync(path.join(root, 'ppdk-live-worker.js'), 'utf8') +
          `\n// fixture-revision ${workerRevision}\n`,
      );
      return;
    }
    const file =
      fs.existsSync(requested) && fs.statSync(requested).isFile()
        ? requested
        : path.join(root, 'index.html');
    res.writeHead(200, {
      'Content-Type': types[path.extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(file).pipe(res);
  })
  .listen(port, '127.0.0.1', () => console.log(`Local consumer fixture ${mode} on ${port}`));
