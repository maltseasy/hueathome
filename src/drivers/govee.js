import dgram from 'node:dgram';
import os from 'node:os';
import PQueue from 'p-queue';
import { fail, kelvinToHex, rgb } from '../color.js';

/** Govee's LAN API: scans go to a multicast address, lamps answer on one port and take commands on another. */
const NET = { scanAddress: '239.255.255.250', scanPort: 4001, listenPort: 4002, commandPort: 4003 };
const POLL_MS = 15_000;
/** A lamp that has not answered for three polls is away. */
const AWAY_MS = 50_000;
/** After a command the lamp reports its old values for a moment. */
const SETTLE_MS = 3000;
/** A new lamp is taken only for this long after a person looks for lamps. */
const ADOPT_MS = 120_000;
const PRIVATE_IP = /^(10\.\d{1,3}|192\.168|172\.(1[6-9]|2\d|3[01]))(\.\d{1,3}){2}$/;
const SCAN = { name: 'scan', label: 'Look for lamps' };

/** The H60B0 floor lamp's parts by their number in a frame. It cannot report them, so their state is assumed. */
const PARTS = { ripple: 1, ring: 2, lower: 3 };
/** The lamp lights two parts at most: with the ring lit, the ripple and the lower light push each other out. */
const DROPPED_WHEN_LIT = { lower: 'ripple', ripple: 'lower' };
const PARTS_NOTE =
  'Lights two of its three parts at most: with the ring lit, the ripple and the lower light push each other out. Switch the third off.';
/**
 * The scenes built into the lamp, by their id, named as Govee's list for the H60B0 names them. Its other
 * scenes are animations the Govee app sends to the lamp first.
 */
const SCENES = {
  gradient: 1,
  breathe: 2,
  rainbow: 3,
  twinkle: 4,
  graffiti: 5,
  flow: 6,
  alternate: 7,
  gleam: 8,
  cover: 9,
  colourful: 10,
  leisure: 17,
  colourful_clouds: 18,
  moonlight_sprinkles: 19,
  blue_sky_and_white_clouds: 20,
  moonlight: 21,
  dense_fog: 22,
  cosy_holiday: 23,
  christmas_carol: 24,
  white_light: 99,
};
const assumed = (capability) => ({ ...capability, assumed: true });
const ON = { type: 'boolean' };
const PERCENT = { type: 'number', min: 1, max: 100, unit: '%' };
/** The lamp blacks out on whites outside this range. */
const KELVIN = assumed({ type: 'number', min: 2700, max: 6500, unit: 'K' });
const COLOR = assumed({ type: 'color' });
const PART = { on: assumed(ON), brightness: assumed(PERCENT), kelvin: KELVIN };
const PART_CAPABILITIES = {
  ripple: { ...PART, color: COLOR, speed: assumed({ type: 'number', min: 0, max: 100, unit: '%' }) },
  ring: { ...PART, color: COLOR, segments: assumed({ type: 'colors', count: 8 }) },
  lower: { ...PART, color: { ...COLOR, access: 'r' } },
};
const NEW_PARTS = {
  ripple: { on: false, brightness: 100, color: '#2f6bff', kelvin: null, speed: 50 },
  ring: { on: true, brightness: 100, color: '#ff7a3d', kelvin: null },
  lower: { on: true, brightness: 100, kelvin: KELVIN.min },
};

/** A 20-byte frame for `ptReal`: 0x33, the payload, zero padding, then the XOR of the 19 bytes before it. */
export function frame(...payload) {
  const bytes = Buffer.alloc(20);
  Buffer.from([0x33, ...payload]).copy(bytes);
  bytes[19] = bytes.reduce((check, byte) => check ^ byte, 0);
  return bytes.toString('base64');
}
const ring = (part) => (part === 'ring' ? [0xff, 0x00] : []); // every segment of the ring
const powerFrame = (part, on) => frame(0x30, PARTS[part], on ? 1 : 0);
const brightnessFrame = (part, percent) => frame(0x05, 0x2c, PARTS[part], 0x02, percent, ...ring(part));
function colourFrame(part, { color, kelvin }) {
  const white = kelvin ? [kelvin >> 8, kelvin & 0xff] : [0, 0];
  if (part === 'lower') return frame(0x05, 0x2c, PARTS.lower, 0x01, ...white); // white only
  return frame(
    0x05,
    0x2c,
    PARTS[part],
    0x01,
    ...rgb(kelvin ? kelvinToHex(kelvin) : color),
    ...white,
    ...ring(part),
  );
}
/** The ring in a colour per segment: a frame per colour, with a mask of its segments (bit n, segment n + 1). */
function segmentFrames(segments) {
  const masks = new Map();
  segments.forEach((hex, n) => masks.set(hex, (masks.get(hex) ?? 0) | (1 << n)));
  return [...masks].map(([hex, mask]) => frame(0x05, 0x2c, PARTS.ring, 0x01, ...rgb(hex), 0, 0, mask, 0));
}

/** Govee lamps over the home network. `config.govee.lamps` holds each lamp and what it was last set to. */
export function goveeDriver({ config, save, log, net = NET }) {
  const lamps = (config.govee ??= { lamps: [] }).lamps;
  const queue = new PQueue({ interval: 150, intervalCap: 1 }); // a lamp drops datagrams sent closer together
  const heard = new Map(); // lamp id -> when it last answered
  const settling = new Map(); // lamp id -> until when its reports are old news
  let socket, timer, report, changed;
  let adoptUntil = 0;

  const post = (ip, port, cmd, data) => {
    const text = JSON.stringify({ msg: { cmd, data } });
    return queue.add(() => new Promise((done) => (socket ? socket.send(text, port, ip, done) : done())));
  };
  const scan = (ip = net.scanAddress) => post(ip, net.scanPort, 'scan', { account_topic: 'reserve' });
  const reachable = (lamp) => Date.now() - (heard.get(lamp.device) ?? 0) < AWAY_MS;

  /** A lamp as devices: itself, then its parts. */
  function sightings(lamp) {
    const name = lamp.parts ? 'Floor lamp' : `Govee ${lamp.sku}`;
    const base = { kind: 'light', reachable: reachable(lamp) };
    const capabilities = { on: ON, brightness: PERCENT, kelvin: KELVIN, color: COLOR };
    const { on, brightness, kelvin, color, effect } = lamp;
    const state = { on, brightness, kelvin, color };
    if (lamp.parts) {
      capabilities.effect = assumed({ type: 'enum', values: ['none', ...Object.keys(SCENES)] });
      state.effect = effect;
    }
    const whole = {
      ...base,
      nativeId: lamp.device,
      address: `govee:${lamp.device}`,
      model: `Govee ${lamp.sku}`,
      ...(lamp.parts && { note: PARTS_NOTE }),
      parent: null,
      name,
      capabilities,
      state,
    };
    const parts = Object.entries(lamp.parts ?? {}).map(([part, held]) => ({
      ...base,
      nativeId: `${lamp.device}/${part}`,
      address: `govee:${lamp.device}/${part}`,
      parent: lamp.device,
      name: `${name} ${part === 'lower' ? 'lower light' : part}`,
      capabilities: PART_CAPABILITIES[part],
      state: {
        ...{ on: held.on, brightness: held.brightness, kelvin: held.kelvin },
        color: part === 'lower' ? kelvinToHex(held.kelvin) : held.color,
        ...(part === 'ripple' ? { speed: held.speed } : {}),
        ...(part === 'ring' ? { segments: held.segments ?? null } : {}),
      },
    }));
    return [whole, ...parts];
  }

  function receive(data, from) {
    let msg;
    try {
      msg = JSON.parse(data).msg;
    } catch {
      return;
    }
    let lamp = lamps.find((each) => each.ip === from.address);
    if (msg?.cmd === 'scan') {
      const device = String(msg.data?.device).toUpperCase();
      const sku = String(msg.data?.sku).toUpperCase();
      lamp = lamps.find((each) => each.device === device);
      if (!/^[0-9A-F]{2}(:[0-9A-F]{2}){5,7}$/.test(device) || (!lamp && Date.now() > adoptUntil)) return;
      if (!lamp) {
        lamp = { device, sku, on: false, brightness: 100, color: null, kelvin: null, effect: 'none' };
        if (sku === 'H60B0') lamp.parts = structuredClone(NEW_PARTS);
        lamps.push(lamp);
        log.info({ model: sku }, 'Found a Govee lamp');
      }
      const moved = lamp.ip !== from.address;
      lamp.ip = from.address; // where it answered from, whatever it claims
      if (moved) save(); // the file takes the data as it is now: the address first
      post(lamp.ip, net.commandPort, 'devStatus', {});
    } else if (msg?.cmd === 'devStatus' && lamp) {
      heard.set(lamp.device, Date.now());
      const { onOff, brightness } = msg.data ?? {};
      if (Date.now() > (settling.get(lamp.device) ?? 0) && Number.isInteger(brightness)) {
        Object.assign(lamp, { on: onOff === 1, brightness: Math.min(100, Math.max(1, brightness)) });
      }
      report(sightings(lamp));
      changed();
    }
  }

  function poll() {
    for (const lamp of lamps) {
      report(sightings(lamp)); // shows a lamp that has stopped answering
      post(lamp.ip, net.commandPort, 'devStatus', {});
      if (!reachable(lamp)) scan(); // it may have a new address
    }
    changed();
  }

  /** Sends a Change to a lamp (`<id>`) or one of its parts (`<id>/<part>`), and keeps what it now shows. */
  async function set(nativeId, change) {
    const [device, part] = nativeId.split('/');
    const lamp = lamps.find((each) => each.device === device);
    if (!lamp) throw fail(502, 'device_refused', 'This lamp is no longer known.');
    const colour = change.kelvin ? { kelvin: change.kelvin } : change.color ? { color: change.color } : null;
    const swatch = colour && (colour.kelvin ? kelvinToHex(colour.kelvin) : colour.color);
    const parts = lamp.parts ?? {};
    const litParts = Object.keys(parts).filter((each) => parts[each].on);
    const hold = (each) =>
      Object.assign(
        parts[each],
        each === 'lower' ? colour : { kelvin: colour.kelvin ?? null, color: swatch, segments: undefined },
      );
    const held = ({ kelvin, color }) => (kelvin ? { kelvin } : { color });
    /** What a part shows as it was last set here. */
    const looks = (each) =>
      parts[each].segments ? segmentFrames(parts[each].segments) : [colourFrame(each, held(parts[each]))];
    const sends = [];
    const frames = [];
    if (!part) {
      if (change.on !== undefined) sends.push(['turn', { value: change.on ? 1 : 0 }]);
      if (change.brightness !== undefined) sends.push(['brightness', { value: change.brightness }]);
      Object.assign(lamp, { on: change.on ?? lamp.on, brightness: change.brightness ?? lamp.brightness });
      if (colour) {
        const [r, g, b] = rgb(swatch);
        if (!lamp.parts)
          sends.push(['colorwc', { color: { r, g, b }, colorTemInKelvin: colour.kelvin ?? 0 }]);
        // To every lit part that can show it, without a power frame: a colour never switches a lamp on.
        for (const each of litParts.filter((lit) => lit !== 'lower' || colour.kelvin)) {
          hold(each);
          frames.push(colourFrame(each, colour));
        }
        Object.assign(lamp, { color: swatch, kelvin: colour.kelvin ?? null, effect: 'none' });
      } else if (change.effect === 'none') {
        // Ending a scene: the lit parts go back to what was last set here.
        frames.push(...litParts.flatMap(looks));
        lamp.effect = 'none';
      } else if (change.effect) {
        frames.push(frame(0x05, 0x04, SCENES[change.effect] & 0xff, SCENES[change.effect] >> 8));
        Object.assign(lamp, { effect: change.effect, color: null, kelvin: null });
      }
    } else {
      const self = parts[part];
      if (change.on) {
        frames.push(frame(0x01, 0x01)); // switches the lamp on, so the part has something to light in
        const others = litParts.filter((each) => each !== part);
        const named = DROPPED_WHEN_LIT[part];
        const dropped = !self.on && others.length === 2 && (others.includes(named) ? named : others[0]);
        if (dropped) {
          frames.push(powerFrame(dropped, false));
          parts[dropped].on = false;
        }
        lamp.on = true;
      }
      if (change.on !== undefined) frames.push(powerFrame(part, change.on));
      if (colour && (part !== 'lower' || colour.kelvin)) {
        hold(part);
        Object.assign(lamp, { color: null, kelvin: null, effect: 'none' });
      }
      Object.assign(self, { on: change.on ?? self.on, brightness: change.brightness ?? self.brightness });
      if (part === 'ripple') self.speed = change.speed ?? self.speed;
      // Switching a part on sends all it shows, so it is right even if the Govee app changed it meanwhile.
      const all = change.on === true;
      if (change.segments) {
        Object.assign(self, { segments: change.segments, color: change.segments[0], kelvin: null });
        Object.assign(lamp, { color: null, kelvin: null, effect: 'none' });
      }
      if (self.on && (colour || change.segments || all)) frames.push(...looks(part));
      if (self.on && (change.brightness !== undefined || all))
        frames.push(brightnessFrame(part, self.brightness));
      if (self.on && part === 'ripple' && (change.speed !== undefined || all)) {
        frames.push(frame(0x05, 0x2c, PARTS.ripple, 0x03, self.speed));
      }
    }
    if (frames.length) sends.push(['ptReal', { command: frames }]);
    // Only a change of power or brightness is reported late; a colour (a scene's step) leaves the status alone.
    if (change.on !== undefined || change.brightness !== undefined)
      settling.set(lamp.device, Date.now() + SETTLE_MS);
    await Promise.all(sends.map(([cmd, data]) => post(lamp.ip, net.commandPort, cmd, data)));
    save();
    report(sightings(lamp));
  }

  return {
    id: 'govee',
    name: 'Govee',
    set,
    remove(nativeId) {
      const at = lamps.findIndex((each) => each.device === nativeId);
      if (at >= 0) lamps.splice(at, 1);
      return save();
    },
    actions: {
      async scan({ ip }) {
        if (ip !== undefined && !PRIVATE_IP.test(ip))
          throw fail(400, 'bad_request', "Enter the lamp's address on your home network.");
        adoptUntil = Date.now() + ADOPT_MS;
        await scan(ip);
      },
    },
    status() {
      const looking = Date.now() < adoptUntil;
      const setup = looking
        ? 'Looking for lamps…'
        : 'Turn on "LAN Control" for the lamp in the Govee Home app, then look for lamps.';
      if (lamps.length === 0) return { status: 'setup', message: setup, actions: [SCAN] };
      if (lamps.some(reachable)) return { status: 'ok', message: null, actions: [SCAN] };
      return {
        status: 'unreachable',
        message: 'The lamp is not answering. Check that it has power and Wi-Fi.',
        actions: [SCAN],
      };
    },
    async start(onReport, onChanged) {
      [report, changed] = [onReport, onChanged];
      socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      socket.on('message', receive);
      socket.on('error', (err) => log.warn({ error: err.message }, 'Govee socket failed'));
      await new Promise((bound) => socket.bind(net.listenPort, bound));
      // Scans must leave by the home network, not by a VPN's interface.
      const lan = Object.values(os.networkInterfaces())
        .flat()
        .find((each) => !each.internal && PRIVATE_IP.test(each.address));
      if (lan) socket.setMulticastInterface(lan.address);
      scan();
      poll();
      timer = setInterval(poll, POLL_MS);
    },
    async stop() {
      clearInterval(timer);
      socket?.close();
      socket = null;
    },
  };
}
