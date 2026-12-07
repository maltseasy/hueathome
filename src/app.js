import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ANIMATOR, Animator } from './animator.js';
import { systemClock } from './clock.js';
import { Collections } from './collections.js';
import { DeviceHub } from './device-hub.js';
import { Engine } from './engine.js';
import { EventStream } from './event-stream.js';
import { HomeSettings } from './home-settings.js';
import { createHttpServer } from './http-server.js';
import { JsonFile } from './json-file.js';
import { tailnetUrl } from './reachable-urls.js';
import { createRoutes } from './routes.js';
import { Scheduler } from './scheduler.js';
import { Store } from './store.js';

const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

/** Ids are 12 lowercase hex characters: short enough to read in a log, too many to collide. */
const randomId = () => crypto.randomBytes(6).toString('hex');

/**
 * Builds the whole server: the only place that constructs things. main.js, scripts/demo.js and
 * the tests call it with their own drivers, so the wiring the service runs is the wiring tested.
 *
 * @param {object} options
 * @param {ReturnType<import('./config.js').loadConfig>} options.config
 * @param {import('./logger.js').Logger} options.logger
 * @param {(deps: {settings: JsonFile, clock: typeof systemClock, logger: import('./logger.js').Logger}) =>
 *   import('./drivers/driver.js').Driver[]} options.drivers builds the drivers, given data/config.json
 *   (pairing details) as `settings`
 * @param {typeof systemClock} [options.clock]
 * @param {() => string} [options.newId] mints ids for devices and documents
 * @param {ReturnType<typeof os.networkInterfaces>} [options.interfaces] to find the Tailscale address
 */
export function buildApp({
  config,
  logger,
  drivers: makeDrivers,
  clock = systemClock,
  newId = randomId,
  interfaces = os.networkInterfaces(),
}) {
  const settings = new JsonFile({ file: path.join(config.dataDir, 'config.json'), clock });
  const store = new Store({ file: new JsonFile({ file: path.join(config.dataDir, 'home.json'), clock }) });
  const drivers = makeDrivers({ settings, clock, logger });
  const hub = new DeviceHub({ drivers, store, logger: logger.child('hub'), newId, clock });
  const home = new HomeSettings({
    store,
    clock,
    logger: logger.child('home'),
    about: {
      version: VERSION,
      tailnetUrl: tailnetUrl({ port: config.port, interfaces }),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
  });
  const animator = new Animator({ hub, store, clock, logger: logger.child('animator') });
  const engine = new Engine({ hub, store, animator, logger: logger.child('engine') });
  animator.attach((device, change) => engine.run([{ device, set: change }], ANIMATOR));
  const scheduler = new Scheduler({
    store,
    engine,
    hub,
    clock,
    logger: logger.child('scheduler'),
    home: () => home.place(),
  });
  const collections = new Collections({
    store,
    hub,
    newId,
    logger: logger.child('home'),
    home,
    automations: {
      serve: (automation) => scheduler.serve(automation),
      parseActions: (body) => engine.parseActions(body),
      now: () => clock.now(),
    },
  });
  hub.on('synced', (integration) => collections.importRooms(integration));
  const events = new EventStream({
    collections,
    sources: [store, hub, scheduler],
    clock,
    logger: logger.child('events'),
  });
  const route = createRoutes({ collections, engine, hub });
  const server = createHttpServer({
    route,
    events,
    logger: logger.child('http'),
    clock,
    publicDir: config.publicDir,
  });

  let stopped = false;

  return {
    server,
    store,
    hub,
    engine,
    animator,
    scheduler,
    collections,
    /** Where the server answers, once started. */
    get url() {
      const { address, port } = server.address();
      return `http://${address.includes(':') ? `[${address}]` : address}:${port}`;
    },
    /**
     * Listens, then connects the integrations. Rejects if the port cannot be had. Activities and
     * automations are taken up once the integrations have reported their lights (hub.ready), so a
     * loop restored or a run due at start does not meet lights whose state is still unknown.
     */
    async start() {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.port, config.host, () => {
          server.off('error', reject);
          resolve();
        });
      });
      await hub.start();
      hub.ready().then(() => {
        if (stopped) return;
        animator.restore();
        scheduler.start();
      });
    },
    async stop() {
      stopped = true;
      scheduler.stop();
      animator.stop();
      events.close();
      server.closeAllConnections();
      await Promise.all([new Promise((resolve) => server.close(resolve)), hub.stop()]);
      this.flush();
    },
    /** Writes both files now instead of after the coalescing wait. */
    flush() {
      store.flush();
      settings.flush();
    },
  };
}
