import https from 'node:https';
import { fileURLToPath } from 'node:url';
import { createLogger, preview } from 'vite';
import {
  ConfigurationError,
  createEdgeProxyConfig,
  loadSettings,
  parseOptions,
} from './config.mjs';

const appRoot = fileURLToPath(new URL('../..', import.meta.url));
try {
  const { options, owner, tls } = loadSettings(parseOptions(process.argv.slice(2)), appRoot);
  const agent = new https.Agent({ ca: tls.ca, rejectUnauthorized: true });
  const proxy = createEdgeProxyConfig({ backendOrigin: options.backendOrigin, agent });
  const logger = createLogger('silent');
  logger.error = () => process.stderr.write('Local HTTPS proxy could not reach the provider.\n');
  const server = await preview({
    configFile: false,
    root: appRoot,
    publicDir: false,
    appType: 'spa',
    customLogger: logger,
    build: { outDir: 'dist-live' },
    preview: {
      host: '127.0.0.1',
      port: options.port,
      strictPort: true,
      allowedHosts: ['localhost'],
      cors: false,
      https: { pfx: tls.pfx, passphrase: tls.passphrase },
      proxy,
    },
  });
  console.log(
    JSON.stringify({
      browserOrigin: options.browserOrigin,
      backendOrigin: options.backendOrigin,
      realm: options.realm,
      providerPid: owner.pid,
      providerJarSha256: owner.jarSha256,
      certificateSha256: tls.fingerprint256,
      edgePid: process.pid,
      scope: 'early connectivity; not full business integration',
    }),
  );
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await server.close();
    agent.destroy();
  };
  process.once('SIGINT', () => void stop());
  process.once('SIGTERM', () => void stop());
} catch (error) {
  console.error(
    error instanceof ConfigurationError
      ? error.message
      : 'The local HTTPS edge could not start. Preserve the existing private runtime material.',
  );
  process.exitCode = 1;
}
