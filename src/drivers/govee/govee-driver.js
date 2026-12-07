import { DeviceError, UnreachableError, ValidationError } from '../../errors.js';
import { Driver } from '../driver.js';
import { Pacer } from '../pacer.js';
import { ADOPT_WINDOW_MS, GoveeLan, isPrivateIpv4 } from './govee-lan.js';
import { newLamp, sightings } from './govee-model.js';
import { plan } from './govee-plan.js';
import { GoveeStatus } from './govee-status.js';

const STORE_KEY = 'govee';
/** The lamp loses datagrams that come closer together than this (one author's tests). */
const GAP_MS = 150;
const SCAN_MS = 60_000;
/** Assumed state is saved this long after the last change, so a running loop never writes the file. */
const SAVE_MS = 5000;

const SCAN = { name: 'scan', label: 'Look for lamps' };
const LAN_CONTROL = 'Turn on LAN Control for the lamp in the Govee Home app';
const MESSAGES = {
  setup: `${LAN_CONTROL}, then tap Look for lamps.`,
  searching: 'Looking for lamps on this network for two minutes.',
  notFound: `No lamp answered. ${LAN_CONTROL}, check it is on the same Wi-Fi as this Mac, then tap Look for lamps again.`,
  away: 'The lamp is not answering. Check that it is plugged in and on the same Wi-Fi as this Mac.',
  portTaken: 'Another Govee program on this Mac is using port 4002. Quit it, then tap Look for lamps.',
};

/**
 * Govee lamps on the LAN API (UDP, no account). The lamp reports only power and brightness, so
 * everything else is what was last set here, kept in data/config.json under "govee" with each
 * lamp's address. Dormant until a lamp is stored or a person taps "Look for lamps", so a home
 * without Govee sees no traffic.
 */
export class GoveeDriver extends Driver {
  commandsPerSecond = 2;
  #settings;
  #log;
  #lan;
  #pacer;
  /** device id -> the record saved for it (see newLamp) */
  #lamps = new Map();
  #status;
  #scanned = false;
  /** Whether the records have changed since they were last written. */
  #dirty = false;
  #portTaken = false;
  #shown = '';
  #timers = {};

  /**
   * @param {object} deps
   * @param {import('../../json-file.js').JsonFile} deps.settings
   * @param {import('../../logger.js').Logger} deps.logger
   * @param {import('../../clock.js').systemClock} deps.clock
   * @param {string | null} [deps.lanAddress] see govee-lan.js
   * @param {object} [deps.ports] see GoveeLan; tests point these at a fake lamp
   */
  constructor({ settings, logger, clock, lanAddress = null, ports }) {
    super({ id: 'govee', name: 'Govee', clock });
    this.#settings = settings;
    this.#log = logger;
    this.#lan = new GoveeLan({
      clock,
      logger,
      lanAddress,
      ports,
      isKnown: (device) => this.#lamps.has(device),
    });
    this.#lan.on('lamp', (sighting) => this.#sighted(sighting));
    this.#status = new GoveeStatus({ lan: this.#lan, clock, logger, lamps: this.#lamps });
    this.#status.on('report', (lamp) => {
      this.#emitLamp(lamp);
      this.#update();
      this.emit('synced');
    });
    this.#status.on('away', (lamp) => {
      this.#emitLamp(lamp);
      this.#update();
    });
    this.#pacer = new Pacer({
      gapMs: GAP_MS,
      clock,
      send: (key, change) => this.#send(key, change),
      cost: (key, change) => this.cost(key, change),
    });
    for (const lamp of settings.get(STORE_KEY)?.lamps ?? []) this.#remember(lamp);
    this.#shown = JSON.stringify(this.status());
  }

  get busy() {
    return this.#pacer.busy;
  }

  /** How many datagrams the Change takes, each a gap apart. */
  cost(nativeId, change) {
    const [device, part = null] = nativeId.split('/');
    const lamp = this.#lamps.get(device);
    if (!lamp) return 1;
    return Math.max(1, plan(structuredClone(lamp), part, change, this.clock.now()).messages.length);
  }

  get actions() {
    return { scan: (body) => this.#lookForLamps(body.ip) };
  }

  status() {
    const [status, message] = this.#portTaken
      ? ['unreachable', MESSAGES.portTaken]
      : this.#lamps.size === 0
        ? [
            'setup',
            this.#lan.adopting ? MESSAGES.searching : this.#scanned ? MESSAGES.notFound : MESSAGES.setup,
          ]
        : this.#status.anyReachable
          ? ['ok', null]
          : ['unreachable', MESSAGES.away];
    return { status, message, actions: [SCAN] };
  }

  async start() {
    if (this.#lamps.size > 0) await this.#wake();
  }

  async stop() {
    for (const timer of Object.values(this.#timers)) this.clock.clearTimeout(timer);
    this.#status.stop();
    this.#pacer.clear(new DeviceError('The server is stopping'));
    this.#save();
    this.#lan.stop();
  }

  async set(nativeIds, change) {
    const failures = [];
    await Promise.all(
      nativeIds.map(async (nativeId) => {
        try {
          const [device, part] = nativeId.split('/');
          const lamp = this.#lamps.get(device);
          if (!lamp || (part && !lamp.parts?.[part]))
            throw new DeviceError('This Govee lamp is no longer known');
          if (!this.#lan.open) throw new UnreachableError('The Govee lamp cannot be reached');
          await this.#pacer.enqueue(nativeId, change);
        } catch (error) {
          failures.push({ nativeId, error });
        }
      }),
    );
    return failures;
  }

  /** Forgets the lamp, so it is not listed again unless it is adopted anew. */
  async remove(nativeId) {
    this.#lamps.delete(nativeId);
    this.#status.forget(nativeId);
    this.#dirty = true;
    this.#save();
  }

  /** Binds the socket and starts polling and scanning, once. */
  async #wake() {
    if (this.#lan.open) return;
    try {
      await this.#lan.start();
      this.#portTaken = false;
    } catch (err) {
      if (err.code !== 'EADDRINUSE') throw err;
      if (!this.#portTaken) this.#log.warn('Govee port is taken', { port: 4002 });
      this.#portTaken = true;
      return this.#update();
    }
    this.#status.start();
    this.#scan();
  }

  /** @param {unknown} ip one lamp's address, where multicast does not get through */
  async #lookForLamps(ip) {
    if (ip !== undefined && !isPrivateIpv4(ip)) {
      throw new ValidationError("Enter the lamp's address on your home network, like 192.168.1.30", {
        field: 'ip',
      });
    }
    await this.#wake();
    if (!this.#lan.open) return;
    this.#scanned = true;
    this.#lan.lookForLamps(ip);
    this.#log.info('Looking for lamps');
    this.#update();
    this.clock.clearTimeout(this.#timers.window);
    this.#timers.window = this.clock.setTimeout(() => this.#update(), ADOPT_WINDOW_MS);
  }

  #scan() {
    this.#lan.scan();
    this.#timers.scan = this.clock.setTimeout(() => this.#scan(), SCAN_MS);
  }

  #sighted({ device, sku, address }) {
    const known = this.#lamps.get(device);
    if (!known) {
      this.#remember(newLamp({ device, sku, ip: address }));
      this.#log.info('Found lamp', { device, model: sku, address });
    } else if (known.ip !== address) {
      this.#log.info('Lamp has a new address', { device, from: known.ip, to: address });
      known.ip = address;
    } else return;
    this.#dirty = true;
    this.#save();
    this.#status.ask(this.#lamps.get(device));
  }

  async #send(key, change) {
    const [device, part = null] = key.split('/');
    const lamp = this.#lamps.get(device);
    const { messages, changed } = plan(lamp, part, change, this.clock.now());
    this.#status.settle(lamp);
    this.#scheduleSave();
    if (changed.size > 0) this.#emitLamp(lamp, changed);
    const [first, ...rest] = messages;
    rest.forEach((message, i) => {
      this.clock.setTimeout(
        () => {
          this.#lan
            .send(lamp.ip, message)
            .catch((err) => this.#log.warn('Govee command failed', { error: err.message }));
        },
        GAP_MS * (i + 1),
      );
    });
    if (first) await this.#lan.send(lamp.ip, first);
  }

  /** Keeps a lamp's record, filled out with what a new lamp is assumed to show where it has nothing. */
  #remember(record) {
    const lamp = { ...newLamp(record), ...record };
    this.#lamps.set(lamp.device, lamp);
  }

  /** Reports the lamp and its parts; with `only`, just those ('lamp' or part names). */
  #emitLamp(lamp, only) {
    for (const sighting of sightings(lamp, this.#status.reachable(lamp.device))) {
      const name = sighting.parent ? sighting.nativeId.split('/')[1] : 'lamp';
      if (!only || only.has(name)) this.emit('device', sighting);
    }
  }

  #update() {
    const shown = JSON.stringify(this.status());
    if (shown === this.#shown) return;
    this.#shown = shown;
    this.emit('status');
  }

  #scheduleSave() {
    this.#dirty = true;
    this.clock.clearTimeout(this.#timers.save);
    this.#timers.save = this.clock.setTimeout(() => this.#save(), SAVE_MS);
  }

  #save() {
    this.clock.clearTimeout(this.#timers.save);
    if (!this.#dirty) return;
    this.#dirty = false;
    this.#settings.set(STORE_KEY, { lamps: [...this.#lamps.values()] });
  }
}
