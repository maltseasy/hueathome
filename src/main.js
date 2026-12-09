// Entry point: reads the settings, chooses the real drivers and starts. No logic lives here.

import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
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

/**
 * The Zigbee add-on, whose packages are only there if they were installed for it.
 * @returns {Promise<(deps: object) => import('./drivers/driver.js').Driver>} builds its driver
 */
async function loadZigbee() {
  try {
    const { openStack } = await import('./drivers/zigbee/stack.js');
    const { ZigbeeDriver } = await import('./drivers/zigbee/zigbee-driver.js');
    const folder = path.join(config.dataDir, 'zigbee');
    return (deps) => new ZigbeeDriver({ ...deps, folder, openStack, portPath: config.zigbeePort });
  } catch (err) {
    if (err.code !== 'ERR_MODULE_NOT_FOUND') throw err;
    throw new Error(
      'ZIGBEE_PORT is set, but the Zigbee add-on is not installed. Run "npm run zigbee:install", or unset ZIGBEE_PORT',
      { cause: err },
    );
  }
}

let zigbee = null;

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
  const list = [new HueDriver({ bridge, logger: hueLogger, clock }), govee];
  if (zigbee) list.push(zigbee({ settings, clock, logger: log.child('zigbee') }));
  return list;
};

let app;
try {
  if (config.zigbeePort) zigbee = await loadZigbee();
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
