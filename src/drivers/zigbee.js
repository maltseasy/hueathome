import { randomBytes, randomInt } from 'node:crypto';
import fs from 'node:fs';
import pTimeout from 'p-timeout';
import * as herdsman from 'zigbee-herdsman';
import * as converters from 'zigbee-herdsman-converters';
import { fail, hexToHs, hexToXy, hsToHex, kelvinToHex, xyToHex } from '../color.js';

/** A SONOFF Dongle Plus MG24 (EmberZNet). Another stick may need another adapter here. */
const STICK = { adapter: 'ember', baudRate: 115_200, rtscts: false };
const CHANNEL = 20;
const RETRY_MS = 30_000;
const PING_MS = 60_000;
/** A bulb that takes longer than this to answer has not heard the command. */
const ANSWER_MS = 3000;
/** After some starts a bulb ignores the stick for about 15 s: until then a command is tried again. */
const GRACE_MS = 20_000;
const JOIN_SECONDS = 120;
const FULL = 254;
/** The clusters a fade is reported on. */
const FADES = ['genOnOff', 'genLevelCtrl', 'lightingColorCtrl'];
const JOIN = { name: 'join', label: 'Add a device' };
const STOP_JOIN = { name: 'stopJoin', label: 'Stop adding' };
const AWAY =
  'The Zigbee stick is not answering. Check that it is plugged into this Mac. It is tried again every 30 seconds.';
const JOINING =
  'Reset the bulb so it starts pairing and keep it near the stick. A Third Reality bulb: switch it off and on ' +
  '5 times, about a second apart, and leave it on; it flashes colours, then turns white.';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Zigbee bulbs on a USB stick, through zigbee-herdsman and its converters. */
export function zigbeeDriver({
  config,
  save,
  log,
  port,
  folder,
  Controller = herdsman.Controller,
  graceMs = GRACE_MS,
  pingMs = PING_MS,
}) {
  const bulbs = new Map(); // IEEE address -> { device, definition, capabilities, values, failures, ... }
  let controller, report, changed, retry, pings;
  let condition = { status: 'unreachable', message: 'Starting the Zigbee stick.' };
  let joining = false;
  let startedAt = 0;

  /** The libraries' warnings, with the network key blanked out of them; the rest of their chatter is dropped. */
  function warn(message) {
    let text = String(typeof message === 'function' ? message() : message);
    const key = config.zigbee?.networkKey ?? [];
    const secrets = [key.join(','), key.join(', '), Buffer.from(key).toString('hex')];
    for (const secret of secrets.filter(Boolean)) text = text.replaceAll(new RegExp(secret, 'gi'), 'HIDDEN');
    log.warn(text);
  }
  const quiet = () => {};
  herdsman.setLogger({ debug: quiet, info: quiet, warning: warn, error: warn });
  converters.setLogger({ debug: quiet, info: quiet, warning: quiet, error: quiet });

  function become(status, message) {
    condition = { status, message };
    changed();
  }

  /** What a device can do, from the converters' description of its model. */
  async function adopt(device) {
    const definition = await converters.findByDevice(device);
    const exposes =
      typeof definition?.exposes === 'function'
        ? definition.exposes(device, {})
        : (definition?.exposes ?? []);
    const main =
      exposes.find((each) => each.type === 'light') ?? exposes.find((each) => each.type === 'switch');
    const feature = (name) => main?.features.find((each) => each.name === name);
    const capabilities = {};
    if (feature('state')) capabilities.on = { type: 'boolean' };
    if (feature('brightness')) capabilities.brightness = { type: 'number', min: 1, max: 100, unit: '%' };
    const white = feature('color_temp');
    if (white) {
      const range = { min: Math.ceil(1e6 / white.value_max), max: Math.floor(1e6 / white.value_min) };
      capabilities.kelvin = { type: 'number', ...range, unit: 'K' };
    }
    // A bulb takes colour as xy or as hue and saturation; its description says which.
    const colour = ['color_xy', 'color_hs'].find(feature);
    if (main?.type === 'light')
      capabilities.color = colour ? { type: 'color' } : { type: 'color', access: 'r' };
    // What a sensor reports can only be read.
    const senses = (name) => exposes.some((each) => each.name === name);
    if (senses('occupancy')) capabilities.occupied = { type: 'boolean', access: 'r' };
    if (senses('illuminance')) capabilities.illuminance = { type: 'number', unit: 'lx', access: 'r' };
    const name = definition?.description ?? device.modelID ?? 'Zigbee device';
    // A presence sensor is a sensor, also one with a night light of its own.
    const kind = capabilities.occupied
      ? 'sensor'
      : ({ light: 'light', switch: 'plug' }[main?.type] ?? 'other');
    bulbs.set(device.ieeeAddr, {
      device,
      definition,
      capabilities,
      colour,
      name,
      kind,
      values: {},
      failures: 2, // away until it has answered
      quietUntil: 0,
    });
  }

  function tell(id) {
    const bulb = bulbs.get(id);
    if (!bulb) return;
    const { values, capabilities } = bulb;
    const state = {};
    if (Object.keys(values).length > 0) {
      if (capabilities.on) state.on = values.state === undefined ? null : values.state === 'ON';
      const level = values.brightness;
      if (capabilities.brightness)
        state.brightness = level === undefined ? null : Math.max(1, Math.round((level / FULL) * 100));
      const white = values.color_mode ? values.color_mode === 'color_temp' : values.color === undefined;
      const { kelvin, color } = capabilities;
      if (kelvin) {
        const known = white && values.color_temp;
        state.kelvin = known
          ? Math.min(kelvin.max, Math.max(kelvin.min, Math.round(1e6 / values.color_temp)))
          : null;
      }
      if (color && (state.kelvin || color.access === 'r')) state.color = kelvinToHex(state.kelvin ?? 2700);
      else if (color) {
        const { x, y, hue, saturation } = values.color ?? {};
        if (bulb.colour === 'color_hs') state.color = hue === undefined ? null : hsToHex(hue, saturation);
        else state.color = x === undefined ? null : xyToHex(x, y);
      }
      if (capabilities.occupied) state.occupied = values.occupancy ?? null;
      if (capabilities.illuminance) state.illuminance = values.illuminance ?? null;
    }
    const address = `zigbee:${id.replace(/^0x/, '').toLowerCase()}`;
    const reachable = bulb.failures < 2; // one lost answer is radio noise; two is a bulb without power
    report([
      {
        nativeId: id,
        address,
        name: bulb.name,
        kind: bulb.kind,
        parent: null,
        reachable,
        capabilities,
        state,
      },
    ]);
  }

  const endpoint = ({ device }) =>
    device.endpoints.find((each) => each.supportsInputCluster('genOnOff')) ?? device.endpoints[0];
  const converter = (bulb, key) => bulb.definition?.toZigbee.find((each) => each.key?.includes(key));
  const meta = (bulb, message) => ({
    ...{ message, state: bulb.values, device: bulb.device, mapped: bulb.definition, options: {} },
    publish() {},
  });

  /** One request to a bulb, tried again while the stick has only just started. */
  async function ask(id, request) {
    const bulb = bulbs.get(id);
    if (!controller || !bulb)
      throw fail(504, 'device_unreachable', 'This device is not on the Zigbee network right now.');
    for (;;) {
      try {
        const answer = await pTimeout(request(bulb), { milliseconds: ANSWER_MS });
        bulb.failures = 0;
        return answer;
      } catch (err) {
        log.debug({ device: bulb.name, error: err.message }, 'Zigbee request failed');
        if (Date.now() - startedAt >= graceMs || bulbs.get(id) !== bulb) {
          bulb.failures++;
          tell(id);
          throw fail(504, 'device_unreachable', `${bulb.name} did not answer. Check that it has power.`);
        }
        await wait(2000);
      }
    }
  }

  /** Asks a bulb for all it shows, or only for `keys` once it has answered all; the answers arrive as messages. */
  async function read(id, keys) {
    const bulb = bulbs.get(id);
    if (!bulb) return;
    const { on, brightness, kelvin, color, occupied } = bulb.capabilities;
    const all = [
      on && 'state',
      brightness && 'brightness',
      color && !color.access ? 'color' : kelvin && 'color_temp',
      occupied && 'occupancy', // known from the start, so the first change after it is seen as a change
    ];
    try {
      for (const key of (bulb.asked && keys) || all.filter(Boolean)) {
        await ask(id, () => converter(bulb, key)?.convertGet?.(endpoint(bulb), key, meta(bulb, {})));
      }
      bulb.asked = true;
      bulb.failures = 0; // also for a device there is nothing to ask
    } catch {
      // ask() has already marked the bulb
    }
    tell(id);
  }

  async function set(id, change) {
    const message = {};
    const transitionMs = change.transitionMs ?? (change.on === undefined ? 200 : 0);
    if (transitionMs > 0) message.transition = Math.round(transitionMs / 100) / 10;
    if (change.on !== undefined) message.state = change.on ? 'ON' : 'OFF';
    if (change.on !== false) {
      // `state: null` with a brightness leaves power as it is: without it the converters switch the bulb on.
      const level = Math.max(1, Math.round((change.brightness / 100) * FULL));
      if (change.brightness !== undefined)
        Object.assign(message, { state: message.state ?? null, brightness: level });
      if (change.kelvin !== undefined) message.color_temp = Math.round(1e6 / change.kelvin);
      const hs = bulbs.get(id)?.colour === 'color_hs';
      if (change.color !== undefined) message.color = hs ? hexToHs(change.color) : hexToXy(change.color);
    }
    await ask(id, async (bulb) => {
      const used = new Set(); // one converter sends power and brightness together, another white or colour
      bulb.quietUntil = Infinity;
      try {
        for (const [key, value] of Object.entries(message)) {
          const each = converter(bulb, key);
          if (key === 'transition' || value === null || !each || used.has(each)) continue;
          used.add(each);
          const result = await each.convertSet(endpoint(bulb), key, value, meta(bulb, message));
          Object.assign(bulb.values, result?.state);
        }
      } finally {
        bulb.quietUntil = Date.now() + transitionMs + 1000;
      }
    });
    tell(id);
  }

  function onMessage(message) {
    const bulb = bulbs.get(message.device?.ieeeAddr);
    if (!bulb) return;
    bulb.failures = 0;
    // Reports during a fade are of values on the way. What a sensor senses is never held back.
    const fading = Date.now() < bulb.quietUntil && FADES.includes(message.cluster);
    for (const each of fading ? [] : (bulb.definition?.fromZigbee ?? [])) {
      if (each.cluster !== message.cluster || ![each.type].flat().includes(message.type)) continue;
      const context = { state: bulb.values, device: bulb.device, deviceExposesChanged() {} };
      try {
        Object.assign(bulb.values, each.convert(bulb.definition, message, quiet, {}, context));
      } catch (err) {
        log.debug({ device: bulb.name, error: err.message }, 'Zigbee message not understood');
      }
    }
    tell(message.device.ieeeAddr);
  }

  async function onInterview({ status, device }) {
    log.info({ model: device.modelID, status }, 'Zigbee device joining');
    if (status !== 'successful') return;
    await adopt(device);
    await read(device.ieeeAddr);
    const { definition } = bulbs.get(device.ieeeAddr);
    const coordinator = controller.getDevicesByType('Coordinator')[0]?.getEndpoint(1);
    await definition?.configure?.(device, coordinator, definition).catch((err) => log.warn(err.message));
  }

  async function connect() {
    retry = null;
    try {
      if (!fs.existsSync(port)) throw new Error(`There is no serial port ${port}`);
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
      const files = {
        databasePath: `${folder}/database.db`,
        databaseBackupPath: `${folder}/database.db.backup`,
      };
      // Without its key the stick would start a new, empty network and the bulbs would stop answering.
      if (!config.zigbee && fs.existsSync(files.databasePath))
        throw new Error('config.json has lost the Zigbee network key');
      config.zigbee ??= {
        panID: randomInt(1, 0xffff),
        extendedPanID: [...randomBytes(8)],
        networkKey: [...randomBytes(16)],
        channelList: [CHANNEL],
      };
      await save();
      const backupPath = `${folder}/coordinator_backup.json`;
      const options = { network: config.zigbee, transport: { path: port, ...STICK }, ...files, backupPath };
      const started = new Controller({ ...options, adapter: { disableLED: false } });
      controller = started;
      const on = (event, handle) => started.on(event, (payload) => controller === started && handle(payload));
      on('adapterDisconnected', () => lost(new Error('The stick was unplugged')));
      on('permitJoinChanged', ({ permitted }) => {
        joining = permitted;
        changed();
      });
      on('deviceInterview', (event) => onInterview(event).catch((err) => log.error(err)));
      on('deviceAnnounce', ({ device }) => bulbs.has(device.ieeeAddr) && read(device.ieeeAddr));
      on('deviceLeave', ({ ieeeAddr }) => bulbs.delete(ieeeAddr));
      on('message', onMessage);
      log.info({ result: await started.start() }, 'Zigbee stick started');
      startedAt = Date.now();
      for (const device of started.getDevicesIterator()) {
        if (device.type !== 'Coordinator' && device.interviewState === 'SUCCESSFUL') await adopt(device);
      }
      become('ok', null);
      for (const id of bulbs.keys()) read(id);
    } catch (err) {
      await lost(err);
    }
  }

  /** The stick is gone or did not start: let it go and try again later. */
  async function lost(err) {
    if (retry) return;
    retry = setTimeout(connect, RETRY_MS);
    if (condition.message !== AWAY) log.warn({ error: err.message }, 'Zigbee stick is not answering');
    const gone = controller;
    controller = null;
    joining = false;
    bulbs.clear();
    become('unreachable', AWAY);
    await gone?.stop().catch(quiet);
    await gone?.adapter?.stop().catch(quiet);
  }

  async function remove(id) {
    const { device } = bulbs.get(id) ?? {};
    bulbs.delete(id);
    if (!device) return; // the stick has already lost it
    await pTimeout(device.removeFromNetwork(), { milliseconds: ANSWER_MS }).catch(() =>
      device.removeFromDatabase(),
    );
  }

  return {
    id: 'zigbee',
    name: 'Zigbee',
    set,
    remove,
    actions: {
      join: () => controller.permitJoin(JOIN_SECONDS),
      stopJoin: () => controller.permitJoin(0),
    },
    status() {
      if (condition.status !== 'ok') return { ...condition, actions: [] };
      return joining
        ? { status: 'ok', message: JOINING, actions: [STOP_JOIN] }
        : { ...condition, actions: [JOIN] };
    },
    async start(onReport, onChanged) {
      [report, changed] = [onReport, onChanged];
      // A bulb switched off at the wall is noticed by asking, and one switched back on by its answer.
      pings = setInterval(() => controller && bulbs.forEach((_bulb, id) => read(id, ['state'])), pingMs);
      connect();
    },
    async stop() {
      clearInterval(pings);
      clearTimeout(retry);
      retry = true; // nothing reconnects from here on
      const gone = controller;
      controller = null;
      await gone?.stop().catch(quiet);
      await gone?.adapter?.stop().catch(quiet);
    },
  };
}
