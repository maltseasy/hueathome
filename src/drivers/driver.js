import { EventEmitter } from 'node:events';

/**
 * A device as a driver reports it, in neutral units (percent, kelvin, "#rrggbb").
 * @typedef {object} DriverDevice
 * @property {string} nativeId the integration's own id for it
 * @property {string | null} address the hardware key, e.g. "zigbee:<16 hex>", so a device that moves
 *   to another integration keeps its id; null when the device has none
 * @property {string} name the name the device gives itself, used only at first sight
 * @property {'light' | 'plug' | 'other'} kind
 * @property {string | null} [parent] nativeId of the device this is a part of
 * @property {boolean} reachable
 * @property {Record<string, object>} capabilities descriptors, see docs/api.md
 * @property {Record<string, unknown>} state
 * @property {{color: boolean, gradient: boolean}} fades whether the lamp itself runs a transition
 */

/**
 * @typedef {object} IntegrationStatus
 * @property {'setup' | 'ok' | 'unreachable'} status
 * @property {string | null} message what to do next, or a warning while ok
 * @property {Array<{name: string, label: string, fields?: object[], confirm?: string}>} actions
 *   what can be done right now
 */

/**
 * Base class for one brand of devices. To support a new brand, extend this in src/drivers/<brand>/
 * and pass it to buildApp from src/main.js. Brand units never cross this boundary.
 *
 * Events:
 *   'device' (DriverDevice)  added or changed
 *   'gone'   (nativeId)      the integration no longer lists it
 *   'status' ()              status() would now answer differently
 *   'synced' ()              a full report has just been made: every device listed has been sent
 *                            (the hub imports rooms and counts itself ready on the first one)
 */
export class Driver extends EventEmitter {
  /** What the animator may spend on this driver's devices; unused until loops arrive. */
  commandsPerSecond = 2;

  /**
   * @param {object} identity
   * @param {string} identity.id integration id, e.g. "hue"
   * @param {string} identity.name name shown to people, e.g. "Philips Hue"
   * @param {import('../clock.js').systemClock} identity.clock every timer goes through it
   */
  constructor({ id, name, clock }) {
    super();
    this.id = id;
    this.name = name;
    this.clock = clock;
  }

  /** A send would have to wait (see the pacer, to come). */
  get busy() {
    return false;
  }

  /** How many sends this Change takes. */
  cost(_nativeId, _change) {
    return 1;
  }

  /** Connects and keeps trying; never throws because a device is away. */
  async start() {}

  async stop() {}

  /** @returns {IntegrationStatus} */
  status() {
    throw new Error(`${this.constructor.name} must implement status()`);
  }

  /**
   * Sends one valid Change to several devices. Resolves within the driver's own wait.
   * @param {string[]} _nativeIds
   * @param {import('../change.js').Change} _change already fitted to each device
   * @returns {Promise<Array<{nativeId: string, error: Error}>>} failures only
   */
  async set(_nativeIds, _change) {
    throw new Error(`${this.constructor.name} must implement set()`);
  }

  /**
   * Rooms the integration already knows, read once to import them.
   * @returns {Array<{name: string, type: 'room' | 'zone', nativeIds: string[]}>}
   */
  rooms() {
    return [];
  }

  /**
   * Setup operations by name (pair, search, ...). Each is handed a JSON object and checks the
   * fields it reads. Only those status() lists in `actions` may be run right now.
   * @returns {Record<string, (body: object) => Promise<void>>}
   */
  get actions() {
    return {};
  }
}
