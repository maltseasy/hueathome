import { DeviceError, UnreachableError } from '../../errors.js';
import { describe, messageFor, readKeys, stateOf } from './zigbee-map.js';

/** herdsman gives a device 10 s to answer, which is too long to hold up the answer for a whole room. */
export const COMMAND_WAIT_MS = 3000;
/** Reports this soon after a command has finished may still show what was before it. */
const SETTLE_MS = 1000;
const NO_ANSWER = 'The device did not answer. Check that it has power.';

/**
 * One device on the stick's network: commands and reads go out through the converters' definition
 * of it, and what it reports comes back through the same.
 */
export class ZigbeeDevice {
  #device;
  #definition;
  #clock;
  /** What the device shows, in the converters' vocabulary: what was sent, corrected by what it reports. */
  #values = {};
  #quietUntil = -Infinity;

  /**
   * @param {object} deps
   * @param {object} deps.device a herdsman Device
   * @param {object | undefined} deps.definition the converters' definition of it
   * @param {import('../../clock.js').systemClock} deps.clock
   */
  constructor({ device, definition, clock }) {
    this.#device = device;
    this.#definition = definition;
    this.#clock = clock;
    this.about = describe(definition, device);
  }

  get nativeId() {
    return this.#device.ieeeAddr;
  }

  /** A button sleeps, so it is never asked anything. */
  get canBeAsked() {
    return Object.keys(this.about.capabilities).length > 0;
  }

  /** The keys that read all of its state. */
  get keys() {
    return readKeys(this.about.capabilities);
  }

  /** @returns {import('../driver.js').DriverDevice} */
  sighting(reachable) {
    const { name, kind, capabilities } = this.about;
    return {
      nativeId: this.nativeId,
      // The bridge's driver makes the same from its own spelling of the address, so a bulb can move here.
      address: `zigbee:${this.nativeId.replace(/^0x/, '').toLowerCase()}`,
      name,
      kind,
      parent: null,
      reachable,
      capabilities,
      state: stateOf(this.#values, capabilities),
      fades: { color: true, gradient: false },
    };
  }

  /** @param {import('../../change.js').Change} change */
  async send(change) {
    const message = messageFor(change);
    const transitionMs = (message.transition ?? 0) * 1000;
    const used = new Set();
    try {
      for (const [key, value] of Object.entries(message)) {
        const converter = this.#converter(key);
        // `transition` goes with the others; one converter may take several keys in one command.
        if (key === 'transition' || value === null || !converter || used.has(converter)) continue;
        used.add(converter);
        this.#quietUntil = Infinity;
        const meta = this.#meta(message);
        const result = await this.#answer(() => converter.convertSet(this.#endpoint, key, value, meta));
        Object.assign(this.#values, result?.state);
      }
    } finally {
      this.#quietUntil = this.#clock.now() + transitionMs + SETTLE_MS;
    }
  }

  /** Asks the device for one of `keys`; what it answers arrives as a report. */
  async read(key) {
    await this.#answer(() => this.#converter(key)?.convertGet?.(this.#endpoint, key, this.#meta({})));
  }

  /**
   * Takes in a message from the device.
   * @param {{type: string, cluster: string | number, data: object}} message a herdsman message event
   * @returns {boolean} whether it may have changed what the device shows
   */
  take(message) {
    // Never anything older than the last command: the hub would show it over what was just sent.
    if (!this.#definition || this.#clock.now() < this.#quietUntil) return false;
    let taken = false;
    for (const converter of this.#definition.fromZigbee) {
      if (converter.cluster !== message.cluster || ![converter.type].flat().includes(message.type)) continue;
      const meta = { state: this.#values, device: this.#device, deviceExposesChanged() {} };
      const values = converter.convert(this.#definition, message, () => {}, {}, meta);
      if (!values) continue;
      Object.assign(this.#values, values);
      taken = true;
    }
    return taken;
  }

  /** What the definition wants done once, after the device has joined. */
  async configure(coordinatorEndpoint) {
    await this.#definition?.configure?.(this.#device, coordinatorEndpoint, this.#definition);
  }

  /** Tells the device to leave the network; one that does not answer is forgotten all the same. */
  async leave() {
    try {
      await this.#answer(() => this.#device.removeFromNetwork());
    } catch (err) {
      this.#device.removeFromDatabase();
      throw err;
    }
  }

  get #endpoint() {
    const { endpoints } = this.#device;
    return endpoints.find((each) => each.supportsInputCluster('genOnOff')) ?? endpoints[0];
  }

  #converter(key) {
    return this.#definition?.toZigbee.find((converter) => converter.key?.includes(key));
  }

  #meta(message) {
    return {
      message,
      state: this.#values,
      device: this.#device,
      mapped: this.#definition,
      options: {},
      publish() {},
    };
  }

  /** Waits for an answer, but no longer than COMMAND_WAIT_MS. */
  async #answer(ask) {
    let timer;
    const tooLong = new Promise((_resolve, reject) => {
      timer = this.#clock.setTimeout(() => reject(new UnreachableError(NO_ANSWER)), COMMAND_WAIT_MS);
    });
    try {
      return await Promise.race([ask(), tooLong]);
    } catch (err) {
      if (err instanceof UnreachableError || err instanceof TypeError) throw err;
      // herdsman's errors are plain ones; only a Zigbee status, which the device answered with, has a code.
      if (Number.isInteger(err.code)) {
        throw new DeviceError('The device refused the command.', { cause: err });
      }
      throw new UnreachableError(NO_ANSWER, { cause: err });
    } finally {
      this.#clock.clearTimeout(timer);
    }
  }
}
