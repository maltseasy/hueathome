import { EventEmitter } from 'node:events';
import { DeviceRegistry } from './device-registry.js';
import { ConflictError, NotFoundError, ValidationError } from './errors.js';

/**
 * How long start-up waits for integrations that had devices to report them, before it goes on
 * with what it has. A bridge that is up answers in well under a second.
 */
export const STARTUP_WAIT_MS = 30_000;

/**
 * The one place that knows every driver: it starts them, passes what they report to the device
 * registry, and sends Changes out. Nothing a driver says deletes a device.
 *
 * Emits 'change' with `{type: 'devices' | 'integrations', id}` when what a client would be served
 * changes, 'reported' with a device id when its integration said something about it, and 'synced'
 * with an integration id after that integration's first full report.
 */
export class DeviceHub extends EventEmitter {
  #drivers;
  #registry;
  #log;
  #clock;
  #synced = new Set();
  /** Integrations that have made a full report or said they are not ok, since start. */
  #settled = new Set();
  #ready;
  #markReady;
  #readyTimer = null;

  /**
   * @param {object} deps
   * @param {import('./drivers/driver.js').Driver[]} deps.drivers
   * @param {import('./store.js').Store} deps.store
   * @param {import('./logger.js').Logger} deps.logger
   * @param {() => string} deps.newId
   * @param {import('./clock.js').systemClock} deps.clock
   */
  constructor({ drivers, store, logger, newId, clock }) {
    super();
    this.#drivers = new Map(drivers.map((driver) => [driver.id, driver]));
    this.#log = logger;
    this.#clock = clock;
    this.#registry = new DeviceRegistry({
      store,
      newId,
      logger,
      integrationOk: (id) => this.#drivers.get(id)?.status().status === 'ok',
    });
    this.#registry.on('change', (change) => this.emit('change', change));
    this.#registry.on('reported', (id) => this.emit('reported', id));
    this.#ready = new Promise((resolve) => (this.#markReady = resolve));
  }

  async start() {
    this.#readyTimer = this.#clock.setTimeout(() => this.#markReady(), STARTUP_WAIT_MS);
    for (const driver of this.#drivers.values()) {
      driver.on('device', (sighting) => this.#registry.sighted(driver.id, sighting));
      driver.on('gone', (nativeId) => this.#registry.gone(driver.id, nativeId));
      driver.on('status', () => this.#statusChanged(driver.id));
      driver.on('synced', () => this.#driverSynced(driver.id));
    }
    this.#checkReady();
    await Promise.all(
      [...this.#drivers.values()].map((driver) =>
        driver.start().catch((err) => {
          this.#log.error('Integration failed to start', {
            integration: driver.id,
            error: err?.stack ?? String(err),
          });
        }),
      ),
    );
  }

  async stop() {
    this.#clock.clearTimeout(this.#readyTimer);
    await Promise.all([...this.#drivers.values()].map((driver) => driver.stop()));
  }

  /**
   * Resolves once every integration that has stored devices has reported them in full or is not
   * ok, or after STARTUP_WAIT_MS: before that, device states may still be `{}`.
   */
  ready() {
    return this.#ready;
  }

  integrations() {
    return [...this.#drivers.keys()].map((id) => this.integration(id));
  }

  integration(id) {
    const driver = this.#drivers.get(id);
    if (!driver) return undefined;
    const { status, message = null, actions = [] } = driver.status();
    return { id, name: driver.name, status, message, actions };
  }

  devices() {
    return this.#registry.list();
  }

  /** A device as a client is served it, or undefined. */
  device(id) {
    return this.#registry.get(id);
  }

  /**
   * Sends Changes, each to its device. Integrations work in parallel, and each driver is handed
   * every device sharing one Change in a single call. Each success is folded into that device's state.
   * @param {Array<{device: string, change: import('./change.js').Change}>} pairs devices must exist
   * @returns {Promise<Array<{device: string, error?: Error}>>} in the order given
   */
  async set(pairs) {
    const batches = new Map();
    for (const { device, change } of pairs) {
      const stored = this.#registry.need(device);
      const key = `${stored.integration}\0${JSON.stringify(change)}`;
      if (!batches.has(key)) batches.set(key, { integration: stored.integration, change, devices: [] });
      batches.get(key).devices.push(stored);
    }
    const errors = new Map();
    await Promise.all(
      [...batches.values()].map(async ({ integration, change, devices }) => {
        let failures;
        try {
          const nativeIds = devices.map((d) => d.nativeId);
          failures = await this.#drivers.get(integration).set(nativeIds, change);
        } catch (error) {
          failures = devices.map((d) => ({ nativeId: d.nativeId, error }));
        }
        for (const { nativeId, error } of failures) {
          const failed = devices.find((d) => d.nativeId === nativeId);
          if (failed) errors.set(failed.id, error);
        }
        for (const device of devices) if (!errors.has(device.id)) this.#registry.fold(device.id, change);
      }),
    );
    return pairs.map(({ device }) =>
      errors.has(device) ? { device, error: errors.get(device) } : { device },
    );
  }

  /**
   * What the animator needs to pace one device's frames: its integration's budget and whether a
   * send would wait now, what a Change costs, and whether the lamp fades by itself.
   * @returns {{integration: string, busy: boolean, commandsPerSecond: number,
   *   cost: (change: object) => number, fades: {color: boolean, gradient: boolean}} | undefined}
   */
  pacing(id) {
    const stored = this.#registry.stored(id);
    const driver = stored && this.#drivers.get(stored.integration);
    if (!driver) return undefined;
    return {
      integration: stored.integration,
      busy: driver.busy,
      commandsPerSecond: driver.commandsPerSecond,
      cost: (change) => driver.cost(stored.nativeId, change),
      fades: this.#registry.fades(id),
    };
  }

  /** Shows the loop the animator runs on a device in its state (null when none). */
  setLoop(id, loop) {
    if (this.#registry.stored(id)) this.#registry.setLoop(id, loop);
  }

  /** @param {string} name already valid */
  rename(id, name) {
    this.#registry.rename(id, name);
  }

  /**
   * Forgets a device and its parts, first asking its integration to remove it when it is ok and
   * still lists it (Hue: deletes it on the bridge).
   * @returns {Promise<string[]>} the ids forgotten
   */
  async remove(id) {
    const stored = this.#registry.need(id);
    if (stored.parent) {
      throw new ConflictError(
        `${stored.name} is part of a lamp and cannot be removed by itself. Remove the lamp.`,
      );
    }
    const driver = this.#drivers.get(stored.integration);
    const canAsk = typeof driver?.remove === 'function' && driver.status().status === 'ok';
    if (canAsk && this.#registry.listed(id)) await driver.remove(stored.nativeId);
    const gone = this.#registry.forget(id);
    this.#log.info('Removed device', { device: id, name: stored.name });
    return gone;
  }

  /** The rooms an integration already knows, with its native ids turned into device ids. */
  rooms(integration) {
    const ids = new Map(
      this.#registry
        .list()
        .filter((d) => d.integration === integration && !d.parent)
        .map((d) => [this.#registry.stored(d.id).nativeId, d.id]),
    );
    return this.#drivers
      .get(integration)
      .rooms()
      .map((room) => ({ ...room, deviceIds: room.nativeIds.map((n) => ids.get(n)).filter(Boolean) }));
  }

  /** Runs an integration's setup action (pair, search...), if it is offered right now. */
  async runAction(integration, name, body) {
    const driver = this.#drivers.get(integration);
    if (!driver) throw new NotFoundError(`There is no integration "${integration}"`);
    if (!Object.hasOwn(driver.actions, name))
      throw new NotFoundError(`${driver.name} has no action "${name}"`);
    const { actions = [], message } = driver.status();
    if (!actions.some((action) => action.name === name)) {
      throw new ConflictError(`${driver.name} cannot do "${name}" right now${message ? `: ${message}` : ''}`);
    }
    // Each action checks its own fields; here it is only made sure there is an object to read them from.
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new ValidationError('Expected a JSON object');
    }
    await driver.actions[name](body);
  }

  #statusChanged(integration) {
    this.emit('change', { type: 'integrations', id: integration });
    for (const device of this.#registry.list()) {
      if (device.integration === integration) this.#registry.announce(device.id);
    }
    if (this.#drivers.get(integration).status().status !== 'ok') this.#settled.add(integration);
    this.#checkReady();
  }

  #driverSynced(integration) {
    this.#settled.add(integration);
    if (!this.#synced.has(integration)) {
      this.#synced.add(integration);
      this.emit('synced', integration);
    }
    this.#checkReady();
  }

  #checkReady() {
    const stored = new Set(this.#registry.list().map((d) => d.integration));
    if ([...stored].some((id) => this.#drivers.has(id) && !this.#settled.has(id))) return;
    this.#clock.clearTimeout(this.#readyTimer);
    this.#markReady();
  }
}
