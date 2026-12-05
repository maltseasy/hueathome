/**
 * A controllable thing, in the brand-neutral shape the web page understands.
 * @typedef {object} Device
 * @property {string} driver id of the driver that owns it
 * @property {string} id unique within that driver
 * @property {string} name
 * @property {boolean} reachable
 * @property {boolean} on
 * @property {Array<'brightness'|'kelvin'|'color'>} capabilities which controls to show
 * @property {number} [brightness] 1-100
 * @property {number|null} [kelvin]
 * @property {string} color "#rrggbb" approximation of the light's current colour
 */

/**
 * A room or zone: several devices controlled together.
 * @typedef {Omit<Device, 'reachable'> & {type: 'room'|'zone', deviceIds: string[]}} Group
 */

/**
 * Base class for one brand of devices. To support a new brand, extend this in
 * src/drivers/<brand>/ and register it in src/main.js. The page builds tiles and controls from
 * `capabilities`, so those need no changes. Its setup cards (pairing, the problem card's
 * new address and "Unpair", "Add a light") are still wired to Hue in public/js/dashboard.js: a brand with
 * its own setup needs changes there too.
 */
export class Driver {
  /**
   * @param {object} identity
   * @param {string} identity.id short, URL-safe id, e.g. "hue"
   * @param {string} identity.name name shown to people, e.g. "Philips Hue"
   */
  constructor({ id, name }) {
    this.id = id;
    this.name = name;
  }

  /**
   * Whether the driver is set up, plus anything the page should know about it.
   * @returns {{configured: boolean}}
   */
  status() {
    throw new Error(`${this.constructor.name} must implement status()`);
  }

  /** @returns {Promise<{devices: Device[], groups: Group[]}>} */
  async list() {
    throw new Error(`${this.constructor.name} must implement list()`);
  }

  /**
   * @param {string} _id
   * @param {import('../change.js').Change} _change already validated
   */
  async setDevice(_id, _change) {
    throw new Error(`${this.constructor.name} must implement setDevice()`);
  }

  /**
   * @param {string} _id
   * @param {import('../change.js').Change} _change already validated
   */
  async setGroup(_id, _change) {
    throw new Error(`${this.constructor.name} must implement setGroup()`);
  }

  /**
   * @param {string} _id
   * @param {string} _name already validated
   */
  async renameDevice(_id, _name) {
    throw new Error(`${this.constructor.name} must implement renameDevice()`);
  }

  /**
   * @param {string} _id
   * @param {string} _name already validated
   */
  async renameGroup(_id, _name) {
    throw new Error(`${this.constructor.name} must implement renameGroup()`);
  }

  /**
   * Brand-specific setup operations (pairing and the like), callable from the page by name.
   * An action is always handed a JSON object, but its fields are unchecked: each action
   * validates the ones it reads.
   * @returns {Record<string, (body: object) => Promise<unknown>>}
   */
  get actions() {
    return {};
  }
}
