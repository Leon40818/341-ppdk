import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createHash, X509Certificate } from 'node:crypto';
import childProcess from 'node:child_process';

export class ConfigurationError extends Error {}

export function localhostOrigin(value) {
  const match = /^https:\/\/localhost(?::([0-9]+))?$/.exec(value);
  if (!match) throw new ConfigurationError('Use a canonical HTTPS localhost origin.');
  const port = match[1] === undefined ? 443 : Number(match[1]);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535)
    throw new ConfigurationError('The localhost port must be between 1 and 65535.');
  return port === 443 ? 'https://localhost' : `https://localhost:${port}`;
}

export function parseOptions(args) {
  const { values } = parseArgs({
    args,
    options: {
      'backend-root': { type: 'string' },
      'backend-origin': { type: 'string', default: 'https://localhost:8443' },
      python: { type: 'string', default: 'python' },
      port: { type: 'string', default: '43429' },
      realm: { type: 'string', default: 'fusion-local-java' },
      output: { type: 'string' },
    },
    strict: true,
    allowPositionals: false,
  });
  if (!values['backend-root'] || !path.isAbsolute(values['backend-root']))
    throw new ConfigurationError('Provide the mounted backend root as an absolute path.');
  if (!/^[0-9]+$/.test(values.port)) throw new ConfigurationError('Use a numeric frontend port.');
  const browserOrigin = localhostOrigin(`https://localhost:${values.port}`);
  if (!/^[a-z][a-z0-9-]{2,62}$/.test(values.realm))
    throw new ConfigurationError('Use the stable public provider realm from the live build.');
  const backendOrigin = localhostOrigin(values['backend-origin']);
  if (backendOrigin === browserOrigin)
    throw new ConfigurationError('Frontend and backend listeners require separate ports.');
  return {
    backendRoot: values['backend-root'],
    backendOrigin,
    browserOrigin,
    port: Number(values.port),
    realm: values.realm,
    python: values.python,
    output: values.output,
  };
}

export function verifyProvider(options, appRoot) {
  const backendRoot = fs.realpathSync(options.backendRoot);
  const contract = (root) =>
    createHash('sha256')
      .update(fs.readFileSync(path.join(root, 'contracts/http/openapi.json')))
      .digest('hex');
  if (contract(backendRoot) !== contract(path.dirname(appRoot)))
    throw new ConfigurationError('The frontend and provider adopted contracts differ.');
  const html = fs.readFileSync(path.join(appRoot, 'dist-live/index.html'), 'utf8');
  if (!html.includes(`name="ppdk-runtime" content="local-live:${options.realm}"`))
    throw new ConfigurationError('Build dist-live for this exact public provider realm first.');
  let status;
  try {
    status = JSON.parse(
      childProcess.execFileSync(
        options.python,
        ['-B', '-X', 'utf8', path.join(backendRoot, 'scripts/local_backend.py'), 'status'],
        {
          cwd: backendRoot,
          encoding: 'utf8',
          windowsHide: true,
          timeout: 15000,
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      ),
    );
  } catch {
    throw new ConfigurationError('The owned backend status could not be verified.');
  }
  const backendPort = Number(new URL(options.backendOrigin).port || 443);
  if (
    !status.running ||
    status.owner?.port !== backendPort ||
    status.owner.browserOrigin !== options.browserOrigin
  )
    throw new ConfigurationError('Start the owned backend with this exact browser origin first.');
  return { backendRoot, owner: status.owner };
}

export function loadSettings(options, appRoot) {
  const { backendRoot, owner } = verifyProvider(options, appRoot);
  const tlsRoot = path.join(backendRoot, '.verification/tls');
  let tls;
  try {
    const ca = fs.readFileSync(path.join(tlsRoot, 'local.pem'));
    const certificate = new X509Certificate(ca);
    const { password } = JSON.parse(
      fs.readFileSync(path.join(tlsRoot, 'credentials.json'), 'utf8'),
    );
    if (typeof password !== 'string' || !password) throw new Error();
    tls = {
      ca,
      pfx: fs.readFileSync(path.join(tlsRoot, 'local.p12')),
      passphrase: password,
      fingerprint256: certificate.fingerprint256,
    };
  } catch {
    throw new ConfigurationError(
      'Existing backend TLS material could not be loaded; preserve it for diagnosis.',
    );
  }
  return { options, owner, tls };
}

export const SSE_PROXY_ROUTE = '^/api/v1/(?:classroom|kiosk)/events$';

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'http2-settings',
]);

function filterProxyResponseHeaders(rawHeaders) {
  const headers = {};
  const dynamicHopByHop = new Set(HOP_BY_HOP_HEADERS);
  const connectionValue = rawHeaders?.connection;
  if (typeof connectionValue === 'string') {
    for (const token of connectionValue.split(',')) {
      const normalized = token.trim().toLowerCase();
      if (normalized) dynamicHopByHop.add(normalized);
    }
  }
  for (const [key, value] of Object.entries(rawHeaders ?? {})) {
    const lower = key.toLowerCase();
    if (value === undefined || dynamicHopByHop.has(lower)) continue;
    headers[lower] = value;
  }
  return headers;
}

function isResponseClosed(res) {
  return Boolean(res.writableEnded || res.destroyed || res.stream?.closed || res.stream?.destroyed);
}

export function createEdgeProxyConfig({ backendOrigin, agent }) {
  const standardProxy = {
    target: backendOrigin,
    agent,
    secure: true,
    changeOrigin: false,
    xfwd: false,
  };
  const sseProxy = {
    ...standardProxy,
    timeout: 0,
    proxyTimeout: 0,
    selfHandleResponse: true,
    headers: { 'accept-encoding': 'identity' },
    configure(proxyServer) {
      proxyServer.on('proxyReq', (proxyReq, req, res) => {
        if (!proxyReq.headersSent) {
          proxyReq.removeHeader?.('accept-encoding');
          proxyReq.setHeader?.('accept-encoding', 'identity');
        }
        proxyReq.setTimeout?.(0);
        proxyReq.setNoDelay?.(true);
        req.setTimeout?.(0);
        if (req.socket && !req.socket.destroyed) {
          req.socket.setTimeout?.(0);
          req.socket.setNoDelay?.(true);
        }
        res.setTimeout?.(0);
        if (res.socket && !res.socket.destroyed) {
          res.socket.setTimeout?.(0);
          res.socket.setNoDelay?.(true);
        }
        const abortUpstream = () => {
          if (!res.writableEnded && !proxyReq.destroyed) proxyReq.destroy();
        };
        res.once('close', abortUpstream);
        req.once('aborted', abortUpstream);
      });
      proxyServer.on('proxyRes', (proxyRes, req, res) => {
        if (proxyRes.socket && !proxyRes.socket.destroyed) {
          proxyRes.socket.setTimeout?.(0);
          proxyRes.socket.setNoDelay?.(true);
        }
        if (req.socket && !req.socket.destroyed) {
          req.socket.setTimeout?.(0);
          req.socket.setNoDelay?.(true);
        }
        if (res.socket && !res.socket.destroyed) {
          res.socket.setTimeout?.(0);
          res.socket.setNoDelay?.(true);
        }

        if (isResponseClosed(res)) {
          if (!proxyRes.destroyed) proxyRes.destroy();
          return;
        }
        const statusCode = proxyRes.statusCode ?? 502;
        const headers = filterProxyResponseHeaders(proxyRes.headers);
        const contentType = String(headers['content-type'] ?? '').toLowerCase();
        if (statusCode === 200 && contentType.includes('text/event-stream')) {
          headers['cache-control'] = headers['cache-control'] || 'no-cache, no-store, no-transform';
          headers['x-accel-buffering'] = headers['x-accel-buffering'] || 'no';
          delete headers['content-length'];
        }
        if (!res.headersSent && !isResponseClosed(res)) {
          res.writeHead(statusCode, headers);
          res.flushHeaders?.();
        }
        const closeDownstream = () => {
          if (!proxyRes.destroyed) proxyRes.destroy();
        };
        res.once('close', closeDownstream);
        proxyRes.on('data', (chunk) => {
          if (isResponseClosed(res)) {
            closeDownstream();
            return;
          }
          res.write(chunk);
        });
        proxyRes.on('end', () => {
          res.off('close', closeDownstream);
          if (!isResponseClosed(res)) res.end();
        });
        proxyRes.on('error', () => {
          res.off('close', closeDownstream);
          if (!isResponseClosed(res)) res.end();
        });
      });
    },
  };
  return {
    [SSE_PROXY_ROUTE]: sseProxy,
    '^/api/v1(?:/|$)': standardProxy,
    '^/content(?:/|$)': standardProxy,
  };
}
