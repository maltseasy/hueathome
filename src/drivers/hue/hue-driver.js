import { AppError, BUG_MESSAGE } from '../../errors.js';
import { Driver } from '../driver.js';
import { certificateFields } from './bridge-connection.js';
import { addresses, describeLight, toHueState } from './hue-state.js';

/** How often the bridge is read while v1 has no event stream. As often as the page used to poll. */
const POLL_MS = 3000;
/**
 * A read that started this soon after a command to a light may hold the light as it was before:
 * it is not passed on for that light, so the hub never puts old values over new ones.
 */
const SETTLE_MS = 1000;

const PAIR_FIELDS = [{ name: 'ip', label: 'Bridge IP address', placeholder: 'For example 192.168.1.20' }];
const UNPAIR = {
  name: 'unpair',
  label: 'Unpair',
  confirm: 'Unpair the Hue bridge? Its lights stay listed as unreachable until you pair again.',
};

/**
 * Philips Hue, through the bridge's local HTTPS API (v1), with the bridge's certificate verified.
 * v1 has no events, so the driver reads the bridge every few seconds and reports what it finds.
 */
export class HueDriver extends Driver {
  #bridge;
  #log;
  #timer = null;
  #polling = null;
  #stopped = false;
  /** 'setup' | 'ok' | 'unreachable', and the message that goes with it. */
  #condition;
  /** Whether the last read hit a bug, so it is logged once instead of on every poll. */
  #buggy = false;
  #listed = new Set();
  #groups = {};
  /** Light number -> clock time of the last command sent to it. */
  #sentAt = new Map();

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
    this.#condition = this.#paired
      ? { status: 'unreachable', message: `Connecting to the Hue bridge at ${bridge.pairing.ip}.` }
      : this.#setup();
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

  /** Starts reading the bridge; the first read is not waited for, so a bridge that is away holds nothing up. */
  async start() {
    this.#stopped = false;
    this.poll();
  }

  async stop() {
    this.#stopped = true;
    this.clock.clearTimeout(this.#timer);
    this.#timer = null;
    this.#bridge.close();
  }

  /** Reads the bridge now (and then on the usual schedule). Reads already under way are shared. */
  poll() {
    this.clock.clearTimeout(this.#timer);
    this.#polling ??= this.#read()
      .catch((err) =>
        this.#log.error('Passing on what the bridge said failed', { error: err?.stack ?? String(err) }),
      )
      .finally(() => {
        this.#polling = null;
        if (!this.#stopped) this.#timer = this.clock.setTimeout(() => this.poll(), POLL_MS);
      });
    return this.#polling;
  }

  async set(nativeIds, change) {
    const body = toHueState(change);
    const failures = [];
    await Promise.all(
      nativeIds.map(async (nativeId) => {
        this.#sentAt.set(nativeId, this.clock.now());
        try {
          await this.#bridge.request(`/lights/${encodeURIComponent(nativeId)}/state`, 'PUT', body);
        } catch (error) {
          failures.push({ nativeId, error });
        }
      }),
    );
    return failures;
  }

  /** Deletes the light on the bridge, so it also leaves the Hue app. */
  async remove(nativeId) {
    await this.#bridge.request(`/lights/${encodeURIComponent(nativeId)}`, 'DELETE');
    this.#listed.delete(nativeId);
  }

  rooms() {
    return Object.values(this.#groups)
      .filter((group) => group.type === 'Room' || group.type === 'Zone')
      .map((group) => ({
        name: group.name,
        type: group.type.toLowerCase(),
        nativeIds: Array.isArray(group.lights) ? group.lights.map(String) : [],
      }));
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

  async #read() {
    if (!this.#paired) return this.#become(this.#setup());
    const startedAt = this.clock.now();
    let sightings, groups;
    try {
      const [lights, groupList] = await Promise.all([
        this.#bridge.request('/lights'),
        this.#bridge.request('/groups'),
      ]);
      sightings = this.#sightings(lights);
      groups = groupList ?? {};
    } catch (err) {
      return this.#failed(err);
    }
    // Unpaired while the bridge was being read: what it said belongs to no pairing now.
    if (!this.#paired) return this.#become(this.#setup());
    if (this.#condition.status === 'unreachable') this.#log.info('Bridge requests work again');
    this.#buggy = false;
    this.#groups = groups;

    for (const sighting of sightings) {
      // A command sent while this read was under way may not be in it yet.
      if ((this.#sentAt.get(sighting.nativeId) ?? -Infinity) >= startedAt - SETTLE_MS) continue;
      this.emit('device', sighting);
    }
    const listed = new Set(sightings.map((sighting) => sighting.nativeId));
    for (const nativeId of this.#listed) if (!listed.has(nativeId)) this.emit('gone', nativeId);
    this.#listed = listed;
    this.#become({ status: 'ok', message: null });
    this.emit('synced');
  }

  /** @returns {import('../driver.js').DriverDevice[]} */
  #sightings(lights) {
    const known = addresses(lights);
    return Object.entries(lights).map(([nativeId, light]) => ({
      nativeId,
      address: known.get(nativeId),
      name: light.name,
      parent: null,
      reachable: light.state?.reachable !== false,
      fades: { color: true, gradient: false },
      ...describeLight(light),
    }));
  }

  #failed(err) {
    if (!(err instanceof AppError)) {
      if (!this.#buggy)
        this.#log.error('Reading the bridge failed unexpectedly', { error: err?.stack ?? String(err) });
      this.#buggy = true;
      return this.#become({ status: 'unreachable', message: BUG_MESSAGE });
    }
    if (this.#condition.status !== 'unreachable') {
      this.#log.warn('Bridge requests started failing', { error: err.message, ...certificateFields(err) });
    }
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
    await this.poll();
  }

  async #unpair() {
    this.#bridge.forget();
    this.#log.info('Forgot bridge pairing');
    this.#become(this.#setup());
  }

  /**
   * Asks the bridge to look for bulbs that are not paired yet. It keeps looking for about
   * 40 seconds; whatever it finds appears in a later read.
   */
  async #search() {
    try {
      // Touchlink pulls in the bulb closest to the bridge. Bulbs from other makers often
      // join no other way; Hue's own bulbs are found by the plain search that follows.
      await this.#bridge.request('/config', 'PUT', { touchlink: true });
    } catch (err) {
      this.#log.warn('Touchlink failed', { error: err.message });
    }
    await this.#bridge.request('/lights', 'POST');
    this.#log.info('Started search for new lights');
  }
}
