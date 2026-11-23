// Entry point: wires the pieces together and starts listening. No logic lives here.

import os from 'node:os';
import { loadConfig } from './config.js';
import { ConfigStore } from './config-store.js';
import { DeviceHub } from './device-hub.js';
import { HueDriver } from './drivers/hue/hue-driver.js';
import { createHttpServer } from './http-server.js';
import { Logger } from './logger.js';

const config = loadConfig();
const logger = new Logger({ level: config.logLevel });
const store = new ConfigStore(config.dataDir);

// Register new device brands here.
const drivers = [new HueDriver({ store, logger: logger.child('hue') })];

const hub = new DeviceHub({ drivers, logger: logger.child('hub') });
const server = createHttpServer({ hub, logger: logger.child('http'), publicDir: config.publicDir });

server.on('error', (err) => {
  const reason = err.code === 'EADDRINUSE' ? `port ${config.port} is already in use` : err.message;
  logger.error(`Could not start: ${reason}`);
  process.exit(1);
});

server.listen(config.port, config.host, () => {
  logger.info('Listening', { host: config.host, port: config.port, dataDir: config.dataDir });
  for (const url of reachableUrls(config.port)) logger.info(`Open ${url}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    logger.info('Shutting down', { signal });
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
}

process.on('unhandledRejection', (err) => {
  logger.error('Unhandled rejection', { error: err?.stack ?? String(err) });
});

function reachableUrls(port) {
  const hostname = os
    .hostname()
    .replace(/\.local$/, '')
    .toLowerCase();
  const urls = [`http://localhost:${port}`, `http://${hostname}:${port}`];
  // Tailscale hands out addresses in 100.64.0.0/10.
  const isTailscale = (address) => {
    const [first, second] = address.split('.').map(Number);
    return first === 100 && second >= 64 && second <= 127;
  };
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const { family, address } of addresses ?? []) {
      if (family === 'IPv4' && isTailscale(address)) urls.push(`http://${address}:${port}`);
    }
  }
  return urls;
}
