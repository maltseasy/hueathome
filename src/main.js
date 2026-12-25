import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify, { LogController } from 'fastify';
import { JSONFilePreset } from 'lowdb/node';
import { registerApi } from './api.js';
import { createAutomations } from './automations.js';
import { createCollections } from './collections.js';
import { aranetDriver } from './drivers/aranet.js';
import { claudeDriver } from './drivers/claude.js';
import { dreoDriver } from './drivers/dreo.js';
import { esphomeDriver } from './drivers/esphome.js';
import { goveeDriver } from './drivers/govee.js';
import { hueDriver } from './drivers/hue.js';
import { zigbeeDriver } from './drivers/zigbee.js';
import { createHistory } from './history.js';
import { createHome } from './home.js';
import { createScenes } from './scenes.js';

const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url)));
const here = (path) => fileURLToPath(new URL(path, import.meta.url));

/**
 * The whole server on a data folder: `home.json` (devices, rooms, automations, scenes, scene collections)
 * and `config.json` (the bridge's key, the lamps, the scene writer's key). Zigbee is there with the address of
 * the MQTT broker that Zigbee2MQTT talks to. Tests pass their own drivers.
 */
export async function buildApp({ dir, level = 'info', mqttUrl, makeDrivers, pace, leftMs, blinkMs }) {
  fs.mkdirSync(dir, { recursive: true });
  fs.chmodSync(dir, 0o700); // config.json holds keys
  // Open event streams must not hold up a restart.
  const logController = new LogController({ disableRequestLogging: true });
  const app = Fastify({ logger: { level }, logController, forceCloseConnections: true });
  const config = await JSONFilePreset(`${dir}/config.json`, {});
  const options = { config: config.data, save: () => config.write(), log: app.log };
  const drivers = makeDrivers?.(options) ?? [
    hueDriver(options),
    goveeDriver(options),
    esphomeDriver(options),
    aranetDriver(options),
    dreoDriver(options),
    claudeDriver(options),
  ];
  if (mqttUrl) drivers.push(zigbeeDriver({ ...options, url: mqttUrl }));
  const history = createHistory({ dir });
  const home = createHome({
    history,
    db: await JSONFilePreset(`${dir}/home.json`, {}),
    drivers,
    log: app.log,
    version,
  });
  // The scene writer is the connection that can write one: Claude, or what a test puts in its place.
  const writer = drivers.find((driver) => driver.write);
  const scenes = createScenes({ home, writer, pace });
  const collections = createCollections({ home, scenes, log: app.log, blinkMs });
  const automations = createAutomations({ home, scenes, collections, log: app.log, leftMs });
  const parts = { home, automations, scenes, collections };
  registerApi(app, { ...parts, webDir: here('../dist'), hostname: config.data.hostname });
  app.addHook('onClose', async () => {
    automations.stop();
    scenes.stopAll();
    await home.stop();
    history.close();
  });
  automations.start();
  scenes.start();
  collections.start();
  home.start();
  return app;
}

if (process.argv[1] === here('./main.js')) {
  const { env } = process;
  const app = await buildApp({
    dir: env.DATA_DIR ?? here('../data'),
    level: env.LOG_LEVEL,
    mqttUrl: env.MQTT_URL,
  });
  await app.listen({ port: Number(env.PORT ?? 8787), host: env.HOST ?? '::' });
  // The login service asks for this: the Mac must stay awake for automations to run on time.
  if (env.KEEP_AWAKE)
    spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' }).on('error', () => {});
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, () => app.close().then(() => process.exit(0)));
}
