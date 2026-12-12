import { fail } from '../color.js';

/** SAF Tehnika, which makes the Aranet: its Bluetooth company id leads every Aranet broadcast. */
const COMPANY = 0x0702;
/** The service an Aranet broadcasts: listening for it alone, macOS passes on nothing else nearby. */
const SERVICE = 'fce0';
/** An Aranet broadcasts every few seconds: one not heard for this long is away. */
const AWAY_MS = 120_000;
const ADD = { name: 'add', label: 'Add an Aranet' };
const SMART_HOME = 'Switch on Smart Home integration for it in the Aranet Home app.';
const NOT_READY = {
  unauthorized:
    'macOS does not let this server use Bluetooth. Turn on "node" in System Settings › Privacy & Security › ' +
    'Bluetooth; macOS asks again after Node is updated.',
  poweredOff: 'Bluetooth is off on this Mac.',
};
const reading = (unit, label) => ({ type: 'number', unit, label, access: 'r' });
const CAPABILITIES = {
  co2: reading('ppm', 'CO₂'),
  temperature: reading('°C', 'Temperature'),
  humidity: reading('%', 'Humidity'),
  pressure: reading('hPa', 'Pressure'),
  battery: reading('%', 'Battery'),
};

/**
 * An Aranet4's readings from its broadcast, the manufacturer data after the company id (laid out as
 * python-aranet4 reads it), or null while Smart Home integration is off and it broadcasts none. A value
 * it could not measure is null.
 */
export function decode(data) {
  if (data.length < 21 || !(data[0] & 0x20)) return null;
  const word = (at, bad) => {
    const value = data.readUInt16LE(at);
    return value & bad ? null : value;
  };
  const tenths = (value, per) => (value === null ? null : Math.round(value * per) / 10);
  return {
    co2: word(8, 0x8000),
    temperature: tenths(word(10, 0x4000), 0.5), // in twentieths of a degree
    humidity: data[14],
    pressure: tenths(word(12, 0x8000), 1), // in tenths of a hectopascal
    battery: data[15],
  };
}

/**
 * Aranet4 air sensors, read from what each broadcasts over the Mac's Bluetooth while Smart Home integration
 * is on: no pairing, nothing to send. `config.aranet.sensors` holds the ones added, by the name each
 * broadcasts ("Aranet4 08C42"), so that a neighbour's is never shown.
 */
export function aranetDriver({ config, save, log, bluetooth, awayMs = AWAY_MS }) {
  const sensors = (config.aranet ??= { sensors: [] }).sensors;
  const heard = new Map(); // name -> { at, values }, values null while it broadcasts none
  const told = new Map(); // name -> what was last reported, so that a broadcast saying nothing new is not
  let report, changed, watch, ble;
  let power = 'unknown';

  const added = (name) => sensors.some((sensor) => sensor.name === name);
  const recent = (name) => Date.now() - (heard.get(name)?.at ?? 0) < awayMs;

  function tell(name) {
    const { values = null } = heard.get(name) ?? {};
    const reachable = values !== null && recent(name);
    const last = told.get(name);
    const text = JSON.stringify(values);
    if (last?.reachable === reachable && last.text === text) return;
    told.set(name, { reachable, text });
    const sighting = { nativeId: name, address: null, name, kind: 'sensor', model: 'Aranet4', parent: null };
    report([{ ...sighting, reachable, capabilities: CAPABILITIES, state: values ?? {} }]);
    if (last?.reachable === reachable) return;
    if (last)
      log[reachable ? 'info' : 'warn']({ device: name }, reachable ? 'Aranet answers' : 'Aranet is away');
    changed();
  }

  function discovered({ advertisement: { localName: name, manufacturerData: data } }) {
    if (!name?.startsWith('Aranet4') || !(data?.length > 2) || data.readUInt16LE(0) !== COMPANY) return;
    heard.set(name, { at: Date.now(), values: decode(data.subarray(2)) });
    if (added(name)) tell(name);
  }

  function powered(state) {
    power = state;
    if (state === 'poweredOn') {
      log.info('Bluetooth is on');
      ble
        .startScanningAsync([SERVICE], true)
        .catch((err) => log.warn({ error: err.message }, 'No Bluetooth scan'));
    } else log.warn({ state }, 'Bluetooth is not available');
    changed();
  }

  const actions = {
    /** Adds every Aranet4 heard in the last while that is not added yet. */
    async add() {
      const near = [...heard].filter(([name]) => !added(name) && recent(name));
      const sharing = near.filter(([, { values }]) => values).map(([name]) => name);
      if (sharing.length === 0 && near.length > 0)
        throw fail(409, 'conflict', `${near[0][0]} is in range but shares no readings. ${SMART_HOME}`);
      const known = sensors.map(({ name }) => name).filter(recent);
      if (sharing.length === 0 && known.length > 0)
        throw fail(409, 'conflict', `Already added: ${known.join(', ')}. No other Aranet4 is in range.`);
      if (sharing.length === 0) {
        const message = `No Aranet4 is in range of this Mac. Bring it closer. ${SMART_HOME}`;
        throw fail(504, 'device_unreachable', message);
      }
      for (const name of sharing) {
        sensors.push({ name });
        log.info({ device: name }, 'Added an Aranet');
      }
      await save();
      for (const name of sharing) tell(name);
    },
  };

  return {
    id: 'aranet',
    name: 'Aranet',
    actions,
    async set() {
      throw fail(409, 'conflict', 'An Aranet only measures: there is nothing to set.');
    },
    /** Taking a sensor out forgets it: it is no longer shown, though it is still heard. */
    remove(name) {
      const at = sensors.findIndex((sensor) => sensor.name === name);
      if (at >= 0) sensors.splice(at, 1);
      told.delete(name);
      return save();
    },
    status() {
      if (power !== 'poweredOn') {
        const ask = 'Bluetooth is not ready on this Mac. If macOS asks whether "node" may use it, allow it.';
        return { status: 'unreachable', message: NOT_READY[power] ?? ask, actions: [] };
      }
      if (sensors.length === 0) {
        const message = `Keep the Aranet4 near this Mac, then add it. ${SMART_HOME}`;
        return { status: 'setup', message, actions: [ADD] };
      }
      if (sensors.some(({ name }) => told.get(name)?.reachable))
        return { status: 'ok', message: null, actions: [ADD] };
      const message = `The Aranet is not heard. Bring it within Bluetooth range of this Mac. ${SMART_HOME}`;
      return { status: 'unreachable', message, actions: [ADD] };
    },
    async start(onReport, onChanged) {
      [report, changed] = [onReport, onChanged];
      // Loaded here, not with the server: it talks to the Mac's Bluetooth as soon as it is set up.
      ble = bluetooth ?? (await import('@stoprocent/noble')).withBindings('default');
      ble.on('stateChange', powered);
      ble.on('discover', discovered);
      for (const { name } of sensors) tell(name);
      watch = setInterval(() => sensors.forEach(({ name }) => tell(name)), awayMs / 4);
    },
    async stop() {
      clearInterval(watch);
      ble?.removeAllListeners();
      ble?.stop();
    },
  };
}
