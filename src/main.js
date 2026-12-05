// Entry point: wires the pieces together and starts listening. No logic lives here.

import os from 'node:os';
import { loadConfig } from './config.js';
import { ConfigStore } from './config-store.js';
import { DeviceHub } from './device-hub.js';
import { BridgeConnection } from './drivers/hue/bridge-connection.js';
import { HueClient } from './drivers/hue/hue-client.js';
import { HueDriver } from './drivers/hue/hue-driver.js';
import { createHttpServer } from './http-server.js';
import { Logger } from './logger.js';
import { reachableUrls } from './reachable-urls.js';

const config = loadConfig();
const logger = new Logger({ level: config.logLevel });
const store = new ConfigStore(config.dataDir);

// Register new device brands here.
const hueClient = new HueClient();
const hueLogger = logger.child('hue');
const hueBridge = new BridgeConnection({ store, logger: hueLogger, client: hueClient });
const drivers = [new HueDriver({ bridge: hueBridge, logger: hueLogger })];

const hub = new DeviceHub({ drivers, logger: logger.child('hub') });
const server = createHttpServer({ hub, logger: logger.child('http'), publicDir: config.publicDir });

server.on('error', (err) => {
  const reason = err.code === 'EADDRINUSE' ? `port ${config.port} is already in use` : err.message;
  logger.error('Could not start', { reason });
  process.exit(1);
});

server.listen(config.port, config.host, () => {
  logger.info('Listening', { host: config.host, port: config.port, dataDir: config.dataDir });
  const urls = reachableUrls({ ...config, hostname: os.hostname(), interfaces: os.networkInterfaces() });
  for (const url of urls) logger.info('Open in a browser', { url });
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    logger.info('Shutting down', { signal });
    hueClient.close();
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
}

process.on('unhandledRejection', (err) => {
  logger.error('Unhandled rejection', { error: err?.stack ?? String(err) });
});
