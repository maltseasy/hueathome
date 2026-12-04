import { parseChange } from './change.js';
import { NotFoundError, ValidationError } from './errors.js';
import { parseName } from './name.js';

const byName = (a, b) => a.name.localeCompare(b.name);

/** The one place that knows about every driver. The HTTP layer talks only to this. */
export class DeviceHub {
  #drivers;
  #log;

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
      } catch (err) {
        entry.error = err.message;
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

  #driver(id) {
    const driver = this.#drivers.get(id);
    if (!driver) throw new NotFoundError(`Unknown driver "${id}"`);
    return driver;
  }
}
