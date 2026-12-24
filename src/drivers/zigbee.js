import mqtt from 'mqtt';
import pTimeout from 'p-timeout';
import { fail, hexToHs, hexToXy, hsToHex, kelvinToHex, xyToHex } from '../color.js';

const BASE = 'zigbee2mqtt';
/** A bulb that takes longer than this to answer has not heard the command. */
const ANSWER_MS = 4000;
/** One that is silent is asked what it shows at two fifths of that, and at four fifths. */
const CHECK = 0.4;
/** What a command can change, in the order a silent bulb is asked for it. A fade longer than a second is
 *  still on its way when the bulb is asked, so only its power says anything then. */
const PROOFS = ['state', 'brightness', 'color_temp', 'color'];
const FADED_MS = 1000;
/** A bulb says what it was told a little off: it rounds. */
const NEAR = { brightness: 2, color_temp: 5, x: 0.02, y: 0.02, hue: 4, saturation: 4 };
const same = (key, says, told) =>
  typeof told === 'object'
    ? Object.keys(told).every((part) => same(part, says?.[part], told[part]))
    : typeof told === 'number'
      ? Math.abs(says - told) <= NEAR[key]
      : says === told;
/** Zigbee2MQTT itself waits ten seconds for a device it asks to leave. */
const REQUEST_MS = 15_000;
const JOIN_SECONDS = 120;
const FULL = 254;
/** One gesture under two names. A knob says a turn, a press and a hold as Zigbee commands in one of its two ways
 *  of working and as events in the other, and a triple press takes it from one to the other, unasked. Where a
 *  device lists both names they are one press, by the event's: what waits for it runs either way. */
const SAME = {
  brightness_step_up: 'rotate_right',
  brightness_step_down: 'rotate_left',
  toggle: 'single',
  hue_move: 'hold',
};
const pressOf = (listed, action) => (listed.includes(SAME[action]) ? SAME[action] : action);
const JOIN = { name: 'join', label: 'Add a device' };
const STOP_JOIN = { name: 'stopJoin', label: 'Stop adding' };
const NO_BROKER =
  'The MQTT broker on this Mac is not answering. Start it with: brew services start mosquitto';
const NO_BRIDGE =
  'Zigbee2MQTT is not running. Check that the Zigbee stick is plugged into this Mac; it is started again ' +
  'every 10 seconds.';
const NO_ANSWER = 'did not answer. Check that it has power.';
const JOINING =
  'Start pairing on the device, as its leaflet says (a sensor: mostly by holding its button), and keep it near ' +
  'the stick. A Third Reality bulb: switch it off and on 5 times, about a second apart, and leave it on; it ' +
  'flashes colours, then turns white.';

/**
 * Zigbee devices through Zigbee2MQTT, which owns the stick, the network and what every model can do.
 * This only reads its topics on the MQTT broker and publishes to them: its list of devices, what each
 * says, whether each answers. A device's name there is its topic.
 */
export function zigbeeDriver({ log, url, connect = mqtt.connect, answerMs = ANSWER_MS }) {
  const devices = new Map(); // IEEE address -> { topic, name, kind, capabilities, colour, values, away, waiting, quietUntil, fading }
  const requests = new Map(); // transaction -> { resolve, reject }
  let client, report, changed;
  let condition = { status: 'unreachable', message: NO_BRIDGE };
  let joining = false;
  let asked = 0;

  const publish = (topic, body) => client.publish(`${BASE}/${topic}`, JSON.stringify(body));
  /** Asks a device for some of what it shows; Zigbee2MQTT says its answer on the device's own topic. */
  const ask = ({ topic, colour }, keys) => {
    const parts = colour === 'color_hs' ? { hue: '', saturation: '' } : { x: '', y: '' };
    publish(`${topic}/get`, Object.fromEntries(keys.map((key) => [key, key === 'color' ? parts : ''])));
  };
  const topics = ({ topic }) => [`${BASE}/${topic}`, `${BASE}/${topic}/availability`];
  const named = (topic) => [...devices].find(([, device]) => device.topic === topic) ?? [];

  function become(status, message) {
    if (condition.message === message) return;
    condition = { status, message };
    if (status === 'ok') log.info('Zigbee2MQTT answers');
    else log.warn({ reason: message }, 'Zigbee2MQTT is not answering');
    changed();
  }

  /** What a device can do, from Zigbee2MQTT's description of its model. */
  function adopt({
    ieee_address: id,
    friendly_name: topic,
    definition,
    model_id: model,
    power_source: power,
  }) {
    const exposes = definition?.exposes ?? [];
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
    // What Zigbee2MQTT says along with a press (`action_step_size`: by how much) is of that press, no reading.
    const ofPress = (name) => name?.startsWith('action_');
    // Any other number it only measures (air quality, temperature…) is a reading, as Zigbee2MQTT names it.
    for (const { type, name, label, unit, access } of exposes)
      if (
        type === 'numeric' &&
        !(access & 2) &&
        !capabilities[name] &&
        name !== 'linkquality' &&
        !ofPress(name)
      )
        capabilities[name] = { type: 'number', ...(unit && { unit }), label, access: 'r' };
    // What is pressed and measures nothing but itself (its battery, its voltage: what Zigbee2MQTT calls
    // diagnostic) is a button, a knob too: its presses as Zigbee2MQTT names them, a turn's clicks among them,
    // less the end of a hold. Each is an event, sent on as it happens and never a state.
    const action = exposes.find((each) => each.name === 'action' && each.type === 'enum');
    const listed = action?.values.filter((each) => !/release$/.test(each)) ?? [];
    const values = [...new Set(listed.map((each) => pressOf(listed, each)))];
    const watches = exposes.some(
      ({ type, name, access, category }) =>
        type !== 'enum' && !(access & 2) && category !== 'diagnostic' && !ofPress(name),
    );
    if (!main && !watches && values.length > 0) capabilities.press = { type: 'event', values, access: 'r' };
    // A presence sensor is a sensor, also one with a night light of its own; so is what only measures, and
    // a button.
    const measures = Object.values(capabilities).some(({ access }) => access === 'r');
    const kind =
      capabilities.occupied || (!main && measures)
        ? 'sensor'
        : ({ light: 'light', switch: 'plug' }[main?.type] ?? 'other');
    const name = definition?.description ?? model ?? 'Zigbee device';
    const known = devices.get(id);
    const device =
      known?.topic === topic
        ? known
        : { topic, values: {}, away: false, waiting: [], quietUntil: 0, fading: [] };
    const made = definition ? `${definition.vendor} ${definition.model}` : model;
    devices.set(id, Object.assign(device, { capabilities, colour, name, kind, model: made }));
    if (device === known) return;
    if (known) client.unsubscribe(topics(known)); // renamed in Zigbee2MQTT
    client.subscribe(topics(device));
    // Asked once for all it shows: what Zigbee2MQTT remembers may be old, or nothing for a new device.
    // A sensor's reading is then known from the start, so its first change is seen as a change.
    const asks = [];
    if (capabilities.on) asks.push('state');
    if (capabilities.brightness) asks.push('brightness');
    if (capabilities.kelvin) asks.push('color_temp');
    if (colour) asks.push('color');
    if (capabilities.occupied) asks.push('occupancy');
    if (power !== 'Battery' && asks.length > 0) ask(device, asks); // a battery device sleeps
  }

  /** Zigbee2MQTT's whole list, sent again whenever a device joins, leaves or is renamed. */
  function list(listed) {
    const paired = listed.filter(
      (each) => each.type !== 'Coordinator' && each.interview_state === 'SUCCESSFUL',
    );
    for (const [id, device] of devices) {
      if (paired.some((each) => each.ieee_address === id)) continue;
      device.away = true; // said once: no longer listed, it is not answering
      tell(id);
      client.unsubscribe(topics(device));
      devices.delete(id);
    }
    for (const each of paired) {
      adopt(each);
      tell(each.ieee_address);
    }
  }

  function tell(id, pressed, far) {
    const device = devices.get(id);
    const { values, capabilities } = device;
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
        if (device.colour === 'color_hs') state.color = hue === undefined ? null : hsToHex(hue, saturation);
        else state.color = x === undefined ? null : xyToHex(x, y);
      }
      if (capabilities.occupied) state.occupied = values.occupancy ?? null;
      if (capabilities.illuminance) state.illuminance = values.illuminance ?? null;
      for (const [key, { label }] of Object.entries(capabilities))
        if (label) state[key] = values[key] ?? null;
    }
    const address = `zigbee:${id.replace(/^0x/, '').toLowerCase()}`;
    const { name, kind, model } = device;
    const reachable = !device.away;
    const seen = { nativeId: id, address, name, kind, model, parent: null, reachable, capabilities, state };
    report([pressed ? { ...seen, pressed, ...(far && { far }) } : seen]);
  }

  /** A device's own topic: all Zigbee2MQTT knows of it, sent after a command to it and whenever it reports. */
  function said(device, body) {
    // While a change is on its way or fading, what it changes is what the light was told to become: what the
    // bulb says of that is a value on the way. Anything else it says (switched off by a remote) is news.
    const held = new Set(device.waiting.flatMap((sent) => Object.keys(sent.target)));
    if (Date.now() < device.quietUntil) for (const key of device.fading) held.add(key);
    for (const [key, value] of Object.entries(body)) if (!held.has(key)) device.values[key] = value;
    for (const sent of device.waiting.splice(0)) {
      // A command is done when something it changes shows as told: in what Zigbee2MQTT says once the bulb has
      // taken it, or in what the bulb says when asked. Anything else is of something earlier. A bulb that
      // was asked and shows otherwise did not hear the command, and is told once more.
      const { proofs, target } = sent;
      if (proofs.length > 0 && !proofs.some((key) => same(key, body[key], target[key]))) {
        device.waiting.push(sent);
        if (sent.asked && !sent.heard) sent.tell();
        sent.heard ||= sent.asked;
        continue;
      }
      // Zigbee2MQTT knows of the bulb what it was told, or was just asked: the rest it is asked now.
      const rest = PROOFS.filter((key) => key in target && key !== proofs[0]);
      if (sent.asked && rest.length > 0) ask(device, rest);
      Object.assign(device.values, sent.target);
      device.quietUntil = Date.now() + sent.quietMs;
      device.fading = Object.keys(sent.target);
      sent.resolve();
    }
  }

  function bridge(topic, body) {
    if (topic === 'state') become(...(body.state === 'online' ? ['ok', null] : ['unreachable', NO_BRIDGE]));
    else if (topic === 'devices') list(body);
    else if (topic === 'info') {
      joining = Boolean(body.permit_join);
      changed();
    } else if (topic === 'event' && body.type === 'device_interview') {
      log.info({ model: body.data.definition?.model, status: body.data.status }, 'Zigbee device joining');
    } else if (topic === 'logging' && body.level === 'error') {
      // A command the device did not take is only ever told here. That it never answered one is told when
      // Zigbee2MQTT gives up waiting, ten seconds on: of a command from then, not of one sent since.
      const [, name] = /^Publish 'set' .* to '(.+)' failed/.exec(body.message) ?? [];
      const [, waited = 0] = /timed out after (\d+)ms/.exec(body.message) ?? [];
      const device = named(name)[1];
      const failed = device?.waiting.filter((sent) => Date.now() - sent.at >= waited - 500) ?? [];
      if (device) device.waiting = device.waiting.filter((sent) => !failed.includes(sent));
      for (const sent of failed) sent.reject(new Error(body.message));
    } else if (topic.startsWith('response/')) {
      const waiting = requests.get(body.transaction);
      if (body.status === 'ok') waiting?.resolve();
      else waiting?.reject(fail(502, 'device_refused', `Zigbee2MQTT said: ${body.error}`));
    }
  }

  function onMessage(topic, payload, packet) {
    try {
      const body = JSON.parse(payload); // a topic that is cleared says nothing, and is skipped by the throw
      const name = topic.slice(BASE.length + 1);
      if (name.startsWith('bridge/')) return bridge(name.slice('bridge/'.length), body);
      let [id, device] = named(name);
      let pressed;
      let far;
      if (device) {
        const { action, ...rest } = body;
        said(device, rest);
        const presses = device.capabilities.press?.values ?? [];
        const press = pressOf(presses, action);
        // A press is news only as it happens. The broker keeps each device's last message and sends it again
        // to whoever starts listening: a press in that one was made before, and must not be done again.
        if (!packet?.retain && presses.includes(press)) pressed = press;
        // A turn sent as a Zigbee step says how far it went, of the whole brightness: here in percent. Only a
        // turn: a remote's key that steps the brightness is a press, however large a step it names.
        const size = body.action_step_size;
        const turn = press !== action && /^brightness_step_/.test(action);
        if (pressed && turn && size > 0) far = (size / FULL) * 100;
      } else {
        [id, device] = named(name.replace(/\/availability$/, ''));
        if (!device) return;
        device.away = body.state !== 'online';
      }
      tell(id, pressed, far);
    } catch (err) {
      // A throw here would end the server.
      log.debug({ topic, error: err.message }, 'Zigbee2MQTT message not understood');
    }
  }

  /** One request to Zigbee2MQTT itself; its answer carries the same transaction. */
  function request(name, body) {
    const transaction = `hueathome-${++asked}`;
    const answer = new Promise((resolve, reject) => requests.set(transaction, { resolve, reject }));
    publish(`bridge/request/${name}`, { ...body, transaction });
    const message = fail(504, 'device_unreachable', 'Zigbee2MQTT did not answer.');
    return pTimeout(answer, { milliseconds: REQUEST_MS, message }).finally(() =>
      requests.delete(transaction),
    );
  }

  async function set(id, change) {
    const device = devices.get(id);
    if (condition.status !== 'ok' || !device)
      throw fail(504, 'device_unreachable', 'This device is not on the Zigbee network right now.');
    const message = {};
    const transitionMs = change.transitionMs ?? (change.on === undefined ? 200 : 0);
    if (transitionMs > 0) message.transition = Math.round(transitionMs / 100) / 10;
    if (change.on !== undefined) message.state = change.on ? 'ON' : 'OFF';
    if (change.on !== false) {
      // `state: null` with a brightness leaves power as it is: without it Zigbee2MQTT switches the bulb on.
      const level = Math.max(1, Math.round((change.brightness / 100) * FULL));
      if (change.brightness !== undefined)
        Object.assign(message, { state: message.state ?? null, brightness: level });
      if (change.kelvin !== undefined) message.color_temp = Math.round(1e6 / change.kelvin);
      const hs = device.colour === 'color_hs';
      if (change.color !== undefined) message.color = hs ? hexToHs(change.color) : hexToXy(change.color);
    }
    // What the bulb is from now on, in Zigbee2MQTT's words.
    const { transition: _transition, ...target } = message;
    if (target.state === null) delete target.state;
    if (target.color_temp) target.color_mode = 'color_temp';
    else if (target.color) target.color_mode = device.colour === 'color_hs' ? 'hs' : 'xy';
    const tell = () => publish(`${device.topic}/set`, message);
    const sent = { target, quietMs: transitionMs + 1000, at: Date.now(), tell };
    // Zigbee2MQTT says the device's state again once it has taken a command, and logs an error if it has not.
    const answer = new Promise((resolve, reject) => Object.assign(sent, { resolve, reject }));
    device.waiting.push(sent);
    tell();
    // Some bulbs do as told and never say so (Tuya's TS0505B: Zigbee2MQTT then waits ten seconds and calls it
    // failed), and some miss a command. The proof that this one was taken is what it changes, or, where it
    // changes nothing, the first thing it sets; a silent bulb is asked for the first of it, and `said` judges.
    const checked = PROOFS.filter((key) => key in target && (key === 'state' || transitionMs <= FADED_MS));
    const changes = checked.filter((key) => !same(key, device.values[key], target[key]));
    sent.proofs = changes.length > 0 ? changes : checked.slice(0, 1);
    const check = () => {
      sent.asked = true;
      ask(device, sent.proofs.slice(0, 1));
    };
    const checks = sent.proofs.length > 0 && setInterval(check, answerMs * CHECK);
    try {
      await pTimeout(answer, { milliseconds: answerMs });
    } catch (err) {
      device.waiting = device.waiting.filter((each) => each !== sent);
      log.debug({ device: device.name, error: err.message }, 'Zigbee request failed');
      const why = sent.heard ? 'answers, but did not take this change. Try again.' : NO_ANSWER;
      throw fail(504, 'device_unreachable', `${device.name} ${why}`);
    } finally {
      clearInterval(checks);
    }
  }

  async function remove(id) {
    const device = devices.get(id);
    if (!device) return; // Zigbee2MQTT has already lost it
    // A device that is away, or does not answer, cannot be told to leave: it is only forgotten.
    const forget = () => request('device/remove', { id, force: true });
    await (device.away ? forget() : request('device/remove', { id }).catch(forget));
    // Gone from here as well, so the list Zigbee2MQTT sends next does not report it away.
    client.unsubscribe(topics(device));
    devices.delete(id);
  }

  async function permit(time) {
    await request('permit_join', { time });
    joining = time > 0;
  }

  return {
    id: 'zigbee',
    name: 'Zigbee',
    set,
    remove,
    actions: { join: () => permit(JOIN_SECONDS), stopJoin: () => permit(0) },
    status() {
      if (condition.status !== 'ok') return { ...condition, actions: [] };
      return joining
        ? { status: 'ok', message: JOINING, actions: [STOP_JOIN] }
        : { ...condition, actions: [JOIN] };
    },
    async start(onReport, onChanged) {
      [report, changed] = [onReport, onChanged];
      // The client connects again by itself, every second; what it listens to is asked for anew each time.
      client = connect(url, { resubscribe: false });
      client.on('connect', () => {
        devices.clear();
        client.subscribe(`${BASE}/bridge/#`);
        become('unreachable', NO_BRIDGE); // until Zigbee2MQTT's own state arrives, which the broker keeps
      });
      client.on('message', onMessage);
      for (const event of ['close', 'error']) client.on(event, () => become('unreachable', NO_BROKER));
    },
    async stop() {
      client.removeAllListeners();
      client.on('error', () => {}); // an unheard error would end the server
      await client.endAsync(true);
    },
  };
}
