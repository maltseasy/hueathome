import { AppError, BUG_MESSAGE, DeviceError } from '../../errors.js';
import { Driver } from '../driver.js';
import { certificateFields } from './bridge-text.js';
import { HueCache } from './hue-cache.js';
import { describeLight, describeLights, groups, ofType } from './hue-map.js';
import { HueWriter, NOT_LISTED } from './hue-writer.js';

/** How long a bridge looks for new lights after a search starts. */
const SEARCH_MS = 40_000;

const PAIR_FIELDS = [{ name: 'ip', label: 'Bridge IP address', placeholder: 'For example 192.168.1.20' }];
const UNPAIR = {
  name: 'unpair',
  label: 'Unpair',
  confirm: 'Unpair the Hue bridge? Its lights stay listed as unreachable until you pair again.',
};
const SEARCHING = 'Searching for lights for 40 seconds. Keep the new light switched on and near the bridge.';

/**
 * Philips Hue, through the bridge's local HTTPS API v2, with the bridge's certificate verified.
 * State is pushed by the bridge's event stream (see HueCache); commands go out through two pacers,
 * one for lights and one for bridge rooms.
 */
export class HueDriver extends Driver {
  commandsPerSecond = 5;
  #bridge;
  #log;
  #cache;
  #writer;
  /** 'setup' | 'ok' | 'unreachable', and the message that goes with it. */
  #condition;
  /** Whether the last read hit a bug, so it is logged once instead of on every read. */
  #buggy = false;
  /** Whether failing requests have been logged, so recovery is logged once, and only after them. */
  #failing = false;
  #listed = new Set();
  #searchTimer = null;

  /**
   * @param {object} deps
   * @param {import('./bridge-connection.js').BridgeConnection} deps.bridge
   * @param {import('../../logger.js').Logger} deps.logger
   * @param {import('../../clock.js').systemClock} deps.clock
   */
  constructor({ bridge, logger, clock }) {
    super({ id: 'hue', name: 'Philips Hue', clock });
    this.#bridge = bridge;
    this.#log = logger;
    this.#cache = new HueCache({ bridge, clock, logger });
    this.#cache.on('read', ({ fresh }) => this.#read(fresh));
    this.#cache.on('failed', (err) => this.#failed(err));
    this.#cache.on('changed', ({ lights, gone }) => this.#changed(lights, gone));
    this.#writer = new HueWriter({ bridge, cache: this.#cache, clock });
    this.#condition = this.#paired
      ? { status: 'unreachable', message: `Connecting to the Hue bridge at ${bridge.pairing.ip}.` }
      : this.#setup();
  }

  get busy() {
    return this.#writer.busy;
  }

  get actions() {
    return {
      pair: (body) => this.#pair(body.ip),
      unpair: () => this.#unpair(),
      search: () => this.#search(),
    };
  }

  status() {
    const { status, message } = this.#condition;
    const pair = { name: 'pair', label: 'Pair', fields: PAIR_FIELDS };
    const actions = {
      setup: [pair],
      ok: [{ name: 'search', label: 'Search for lights' }, UNPAIR],
      unreachable: [{ ...pair, label: 'Use this address' }, UNPAIR],
    }[status];
    return { status, message, actions };
  }

  /** Opens the event stream and reads the bridge; neither is waited for, so a bridge that is away holds nothing up. */
  async start() {
    if (this.#paired) this.#cache.start();
  }

  async stop() {
    this.#cache.stop();
    this.clock.clearTimeout(this.#searchTimer);
    this.#writer.clear(new DeviceError('The server is stopping'));
    this.#bridge.close();
  }

  /** Reads the bridge in full now. Reads already under way are shared. */
  async read() {
    if (this.#paired) await this.#cache.read();
    else this.#become(this.#setup());
  }

  set(nativeIds, change) {
    return this.#writer.set(nativeIds, change);
  }

  /** Deletes the light's fitting on the bridge, so it also leaves the Hue app. */
  async remove(nativeId) {
    const light = this.#cache.resources.get(nativeId);
    if (light?.type !== 'light') throw new DeviceError(NOT_LISTED);
    await this.#bridge.v2(`/device/${encodeURIComponent(light.owner.rid)}`, 'DELETE');
    this.#listed.delete(nativeId);
  }

  rooms() {
    return groups(this.#cache.resources).map(({ name, type, nativeIds }) => ({ name, type, nativeIds }));
  }

  get #paired() {
    const { ip, username } = this.#bridge.pairing;
    return Boolean(ip && username);
  }

  #setup() {
    return {
      status: 'setup',
      message:
        "Type the bridge's IP address below. The Hue app shows it in its settings, with your bridge's " +
        'details. Then press the round link button on top of the bridge and, within 30 seconds, tap Pair.',
    };
  }

  /** A full read worked: reports the lights it may, and those the bridge no longer lists. */
  #read(fresh) {
    // Unpaired while the bridge was being read: what it said belongs to no pairing now.
    if (!this.#paired) return this.#become(this.#setup());
    let sightings;
    try {
      sightings = describeLights(this.#cache.resources);
    } catch (err) {
      return this.#failed(err);
    }
    if (this.#failing) this.#log.info('Bridge requests work again');
    this.#failing = false;
    this.#buggy = false;
    for (const sighting of sightings) if (fresh.has(sighting.nativeId)) this.emit('device', sighting);
    const listed = new Set(sightings.map((sighting) => sighting.nativeId));
    for (const nativeId of this.#listed) if (!listed.has(nativeId)) this.emit('gone', nativeId);
    this.#listed = listed;
    this.#become({ status: 'ok', message: this.#searchTimer ? SEARCHING : null });
    this.emit('synced');
  }

  /** The event stream changed or removed lights. */
  #changed(lights, gone) {
    const resources = this.#cache.resources;
    for (const nativeId of lights) {
      const light = resources.get(nativeId);
      if (light?.type !== 'light') continue;
      let sighting;
      try {
        sighting = describeLight(light, resources);
      } catch (err) {
        return this.#failed(err);
      }
      this.#listed.add(nativeId);
      this.emit('device', sighting);
    }
    for (const nativeId of gone) {
      this.#listed.delete(nativeId);
      this.emit('gone', nativeId);
    }
  }

  #failed(err) {
    if (!(err instanceof AppError)) {
      if (!this.#buggy)
        this.#log.error('Reading the bridge failed unexpectedly', { error: err?.stack ?? String(err) });
      this.#buggy = true;
      return this.#become({ status: 'unreachable', message: BUG_MESSAGE });
    }
    if (!this.#paired) return this.#become(this.#setup());
    if (!this.#failing) {
      this.#log.warn('Bridge requests started failing', { error: err.message, ...certificateFields(err) });
    }
    this.#failing = true;
    this.#become({
      status: 'unreachable',
      message: `${err.message.replace(/\.$/, '')}. If the bridge has a new address, enter it here.`,
    });
  }

  #become(condition) {
    const before = this.#condition;
    this.#condition = condition;
    if (before.status !== condition.status || before.message !== condition.message) this.emit('status');
  }

  /** @param {unknown} ip bridge address, as a person typed it */
  async #pair(ip) {
    await this.#bridge.pair(ip);
    // The stream, if any, led to the old address.
    this.#cache.stop();
    this.#cache.start();
    await this.#cache.read();
  }

  async #unpair() {
    this.#cache.stop();
    this.#cache.clear();
    this.#bridge.forget();
    this.#log.info('Forgot bridge pairing');
    this.#become(this.#setup());
  }

  /**
   * Asks the bridge to look for lights that are not paired yet. It keeps looking for about
   * 40 seconds; whatever it finds arrives on the event stream.
   */
  async #search() {
    try {
      // Touchlink pulls in the bulb closest to the bridge. Bulbs from other makers often
      // join no other way; Hue's own bulbs are found by the plain search that follows.
      await this.#bridge.v1('/config', 'PUT', { touchlink: true });
    } catch (err) {
      this.#log.warn('Touchlink failed', { error: err.message });
    }
    const discovery = ofType(this.#cache.resources, 'zigbee_device_discovery')[0];
    if (!discovery)
      throw new DeviceError('This Hue bridge cannot search for lights. Update it in the Hue app');
    await this.#bridge.v2(`/zigbee_device_discovery/${encodeURIComponent(discovery.id)}`, 'PUT', {
      action: { action_type: 'search' },
    });
    this.#log.info('Started search for new lights');
    this.clock.clearTimeout(this.#searchTimer);
    this.#searchTimer = this.clock.setTimeout(() => {
      this.#searchTimer = null;
      if (this.#condition.message === SEARCHING) this.#become({ status: 'ok', message: null });
    }, SEARCH_MS);
    if (this.#condition.status === 'ok') this.#become({ status: 'ok', message: SEARCHING });
  }
}
