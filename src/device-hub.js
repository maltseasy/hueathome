import { parseChange } from './change.js';
import { AppError, NotFoundError, ValidationError } from './errors.js';
import { parseName } from './name.js';

/** Compares as text whatever a driver hands over, so one odd name cannot fail the whole snapshot. */
const byName = (a, b) => String(a.name).localeCompare(String(b.name));

/** The one place that knows about every driver. The HTTP layer talks only to this. */
export class DeviceHub {
  #drivers;
  #log;
  /** Ids of drivers whose last listing hit a bug, so it is logged once instead of on every poll. */
  #buggy = new Set();

  /**
   * @param {object} deps
   * @param {import('./drivers/driver.js').Driver[]} deps.drivers
   * @param {import('./logger.js').Logger} deps.logger
   */
  constructor({ drivers, logger }) {
    this.#drivers = new Map(drivers.map((driver) => [driver.id, driver]));
    this.#log = logger;
  }

  /**
   * Everything the page needs in one snapshot. A failing driver is reported in
   * its own entry rather than failing the whole snapshot.
   */
  async state() {
    const snapshot = { drivers: [], devices: [], groups: [] };
    for (const driver of this.#drivers.values()) {
      const entry = { id: driver.id, name: driver.name, ...driver.status(), error: null };
      snapshot.drivers.push(entry);
      if (!entry.configured) continue;
      try {
        const { devices, groups } = await driver.list();
        snapshot.devices.push(...devices);
        snapshot.groups.push(...groups);
        this.#buggy.delete(driver.id);
      } catch (err) {
        entry.error = this.#explain(driver.id, err);
      }
    }
    snapshot.devices.sort(byName);
    snapshot.groups.sort(byName);
    return snapshot;
  }

  async setDevice(driverId, deviceId, input) {
    const change = parseChange(input);
    await this.#driver(driverId).setDevice(deviceId, change);
    this.#log.info('Changed device', { driver: driverId, device: deviceId, ...change });
  }

  async setGroup(driverId, groupId, input) {
    const change = parseChange(input);
    await this.#driver(driverId).setGroup(groupId, change);
    this.#log.info('Changed group', { driver: driverId, group: groupId, ...change });
  }

  async renameDevice(driverId, deviceId, input) {
    const name = parseName(input);
    await this.#driver(driverId).renameDevice(deviceId, name);
    this.#log.info('Renamed device', { driver: driverId, device: deviceId, name });
  }

  async renameGroup(driverId, groupId, input) {
    const name = parseName(input);
    await this.#driver(driverId).renameGroup(groupId, name);
    this.#log.info('Renamed group', { driver: driverId, group: groupId, name });
  }

  async runAction(driverId, actionName, body) {
    const { actions } = this.#driver(driverId);
    if (!Object.hasOwn(actions, actionName)) {
      throw new NotFoundError(`Driver "${driverId}" has no action "${actionName}"`);
    }
    // Each action checks its own fields; here it is only made sure there is an object to read them from.
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new ValidationError('Expected a JSON object');
    }
    return actions[actionName](body);
  }

  /**
   * What the page is told when a driver could not list its devices. An expected failure carries
   * a message meant for a person. Anything else is a bug: logged in full and kept off the page.
   */
  #explain(driverId, err) {
    if (err instanceof AppError) {
      this.#buggy.delete(driverId);
      return err.message;
    }
    if (!this.#buggy.has(driverId)) {
      this.#log.error('Driver failed unexpectedly', { driver: driverId, error: err?.stack ?? String(err) });
      this.#buggy.add(driverId);
    }
    return 'Something went wrong on the server. Its log has the details';
  }

  #driver(id) {
    const driver = this.#drivers.get(id);
    if (!driver) throw new NotFoundError(`Unknown driver "${id}"`);
    return driver;
  }
}
