// Entry point: reads the settings, chooses the real drivers and starts. No logic lives here.

import { spawn } from 'node:child_process';
import os from 'node:os';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { GoveeDriver } from './drivers/govee/govee-driver.js';
import { lanAddress } from './drivers/govee/govee-lan.js';
import { BridgeConnection } from './drivers/hue/bridge-connection.js';
import { HueClient } from './drivers/hue/hue-client.js';
import { HueDriver } from './drivers/hue/hue-driver.js';
import { keepAwake } from './keep-awake.js';
import { Logger } from './logger.js';
import { reachableUrls } from './reachable-urls.js';

const config = loadConfig();
const logger = new Logger({ level: config.logLevel });

// Register new device brands here.
const drivers = ({ settings, clock, logger: log }) => {
  const hueLogger = log.child('hue');
  const bridge = new BridgeConnection({ store: settings, logger: hueLogger, client: new HueClient() });
  const govee = new GoveeDriver({
    settings,
    clock,
    logger: log.child('govee'),
    lanAddress: lanAddress(os.networkInterfaces()),
  });
  return [new HueDriver({ bridge, logger: hueLogger, clock }), govee];
};

let app;
try {
  app = buildApp({ config, logger, drivers });
  await app.start();
} catch (err) {
  const reason = err.code === 'EADDRINUSE' ? `port ${config.port} is already in use` : err.message;
  logger.error('Could not start', { reason });
  process.exit(1);
}

logger.info('Listening', { host: config.host, port: config.port, dataDir: config.dataDir });
if (config.keepAwake) keepAwake({ spawn, pid: process.pid, logger: logger.child('app') });
const urls = reachableUrls({ ...config, hostname: os.hostname(), interfaces: os.networkInterfaces() });
for (const url of urls) logger.info('Open in a browser', { url });

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    logger.info('Shutting down', { signal });
    await app.stop();
    process.exit(0);
  });
}

process.on('unhandledRejection', (err) => {
  logger.error('Unhandled rejection', { error: err?.stack ?? String(err) });
});
