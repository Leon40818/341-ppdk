import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import {
  SSE_PROXY_ROUTE,
  createEdgeProxyConfig,
  localhostOrigin,
  parseOptions,
  loadSettings,
} from './config.mjs';

test('origins use browser serialization and strict loopback HTTPS syntax', () => {
  assert.equal(localhostOrigin('https://localhost:0043429'), 'https://localhost:43429');
  assert.equal(localhostOrigin('https://localhost:443'), 'https://localhost');
  for (const origin of [
    'http://localhost:43429',
    'https://localhost/',
    'https://user@localhost',
    'https://localhost?',
    'https://localhost#',
    'https://localhost:',
    'https://localhost:0',
    'https://localhost:65536',
    'https://localhost\n',
    'https://127.0.0.1:43429',
    'https://other.invalid',
  ])
    assert.throws(() => localhostOrigin(origin));
});

test('edge options preserve separate public origins and stable realm', () => {
  const config = parseOptions(['--backend-root', path.resolve('provider')]);
  assert.equal(config.browserOrigin, 'https://localhost:43429');
  assert.equal(config.backendOrigin, 'https://localhost:8443');
  assert.equal(config.realm, 'fusion-local-java');
  for (const args of [
    ['--backend-root', 'relative'],
    ['--port', '-1'],
    ['--port', '0'],
    ['--realm', 'bad/realm'],
    ['--realm', 'realm\n'],
    ['--backend-origin', 'https://localhost:43429'],
  ])
    assert.throws(() => parseOptions(['--backend-root', path.resolve('provider'), ...args]));
});

test('unverified provider identity fails before any private TLS input is read', (t) => {
  const options = parseOptions(['--backend-root', path.resolve('provider')]);
  const reads = [];
  t.mock.method(fs, 'realpathSync', (value) => value);
  t.mock.method(fs, 'readFileSync', (file) => {
    reads.push(file);
    if (file.endsWith('openapi.json')) return '{}';
    if (file.endsWith('index.html'))
      return '<meta name="ppdk-runtime" content="local-live:fusion-local-java" />';
    throw new Error('Private input must not be read.');
  });
  t.mock.method(childProcess, 'execFileSync', () => JSON.stringify({ running: false }));
  assert.throws(() => loadSettings(options, path.resolve('app')), /Start the owned backend/);
  assert.equal(
    reads.some((file) => file.includes('credentials.json') || file.endsWith('.p12')),
    false,
  );
});

test('private material load failures expose only a fixed configuration message', (t) => {
  const options = parseOptions(['--backend-root', path.resolve('provider')]);
  t.mock.method(fs, 'realpathSync', (value) => value);
  t.mock.method(fs, 'readFileSync', (file) => {
    if (file.endsWith('openapi.json')) return '{}';
    if (file.endsWith('index.html'))
      return '<meta name="ppdk-runtime" content="local-live:fusion-local-java" />';
    throw new Error('Synthetic private material must never appear in the public error.');
  });
  t.mock.method(childProcess, 'execFileSync', () =>
    JSON.stringify({
      running: true,
      owner: { port: 8443, browserOrigin: options.browserOrigin },
    }),
  );
  assert.throws(
    () => loadSettings(options, path.resolve('app')),
    /^Error: Existing backend TLS material could not be loaded; preserve it for diagnosis\.$/,
  );
});

test('edge proxy registers unbuffered SSE route before general /api/v1 proxy', () => {
  const proxy = createEdgeProxyConfig({ backendOrigin: 'https://localhost:8443', agent: {} });
  const keys = Object.keys(proxy);
  assert.deepEqual(keys, [SSE_PROXY_ROUTE, '^/api/v1(?:/|$)', '^/content(?:/|$)']);
  const ssePattern = new RegExp(SSE_PROXY_ROUTE);
  assert.equal(ssePattern.test('/api/v1/classroom/events'), true);
  assert.equal(ssePattern.test('/api/v1/kiosk/events'), true);
  assert.equal(ssePattern.test('/api/v1/classroom/devices'), false);

  const sseConfig = proxy[SSE_PROXY_ROUTE];
  assert.equal(sseConfig.timeout, 0);
  assert.equal(sseConfig.proxyTimeout, 0);
  assert.equal(sseConfig.selfHandleResponse, true);
  assert.deepEqual(sseConfig.headers, { 'accept-encoding': 'identity' });

  const emitter = new EventEmitter();
  sseConfig.configure(emitter);

  let reqNoDelay = false;
  let resNoDelay = false;
  let proxyReqDestroyed = false;
  let flushed = false;
  let writtenStatus = 0;
  let writtenHeaders = null;
  const chunks = [];
  const req = Object.assign(new EventEmitter(), {
    setTimeout() {},
    socket: {
      setTimeout() {},
      setNoDelay(v) {
        reqNoDelay = v;
      },
    },
  });
  const res = Object.assign(new EventEmitter(), {
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    setTimeout() {},
    socket: {
      setTimeout() {},
      setNoDelay(v) {
        resNoDelay = v;
      },
    },
    writeHead(status, headers) {
      writtenStatus = status;
      writtenHeaders = headers;
      this.headersSent = true;
    },
    flushHeaders() {
      flushed = true;
    },
    write(chunk) {
      chunks.push(chunk);
    },
    end() {
      this.writableEnded = true;
    },
  });
  const proxyReq = {
    headersSent: false,
    headers: { 'accept-encoding': 'gzip' },
    removeHeader(name) {
      delete this.headers[name];
    },
    setHeader(name, value) {
      this.headers[name] = value;
    },
    setTimeout() {},
    setNoDelay() {},
    destroy() {
      proxyReqDestroyed = true;
    },
  };
  let proxyResDestroyed = false;
  const proxyRes = Object.assign(new EventEmitter(), {
    statusCode: 200,
    destroyed: false,
    headers: {
      'content-type': 'text/event-stream;charset=UTF-8',
      'cache-control': 'no-cache, no-store, no-transform',
      'x-accel-buffering': 'no',
      'transfer-encoding': 'chunked',
      connection: 'keep-alive',
      'keep-alive': 'timeout=60',
    },
    socket: { setTimeout() {}, setNoDelay() {} },
    destroy() {
      this.destroyed = true;
      proxyResDestroyed = true;
    },
  });

  emitter.emit('proxyReq', proxyReq, req, res);
  assert.equal(proxyReq.headers['accept-encoding'], 'identity');
  assert.equal(reqNoDelay, true);
  assert.equal(resNoDelay, true);

  // Must not throw when proxyReq.headersSent is already true (e.g., reused socket in http-proxy-3)
  const sentProxyReq = {
    headersSent: true,
    removeHeader() {
      throw new Error('ERR_HTTP_HEADERS_SENT');
    },
    setHeader() {
      throw new Error('ERR_HTTP_HEADERS_SENT');
    },
    setTimeout() {},
    setNoDelay() {},
    destroy() {},
  };
  assert.doesNotThrow(() => emitter.emit('proxyReq', sentProxyReq, req, res));

  emitter.emit('proxyRes', proxyRes, req, res);
  assert.equal(writtenStatus, 200);
  assert.equal(writtenHeaders['cache-control'], 'no-cache, no-store, no-transform');
  assert.equal(writtenHeaders['x-accel-buffering'], 'no');
  assert.equal('transfer-encoding' in writtenHeaders, false);
  assert.equal('connection' in writtenHeaders, false);
  assert.equal('keep-alive' in writtenHeaders, false);
  assert.equal(flushed, true);

  proxyRes.emit('data', 'event: connected\ndata: {}\n\n');
  assert.deepEqual(chunks, ['event: connected\ndata: {}\n\n']);

  res.emit('close');
  assert.equal(proxyReqDestroyed, true);
  assert.equal(proxyResDestroyed, true);
});
