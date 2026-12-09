import { EventEmitter } from 'node:events';
import { DeviceError, UnreachableError } from '../../errors.js';
import { Pacer } from '../pacer.js';
import { ZigbeeDevice } from './zigbee-device.js';
import { costOf } from './zigbee-map.js';
import { ZigbeeReach } from './zigbee-reach.js';

/** The radio keeps up with about ten commands a second, spread over the bulbs. */
const GAP_MS = 100;
/** While a device is in its grace after a start (see ZigbeeReach), it is tried again this often. */
const GRACE_RETRY_MS = 2000;

/**
 * The devices on the stick's network: what they are, what they show and whether they answer.
 * Commands and reads share one pacer. One device gets one at a time: herdsman would queue them up
 * behind each other, and the light would lag behind a person's finger by seconds.
 *
 * Events: 'device' (DriverDevice) and 'gone' (nativeId), as a driver emits them.
 */
export class ZigbeeDevices extends EventEmitter {
  #clock;
  #log;
  #stack = null;
  /** IEEE address -> ZigbeeDevice */
  #devices = new Map();
  /** IEEE address -> the read of its whole state that is under way */
  #reads = new Map();
  #reach;
  #pacer;

  /**
   * @param {object} deps
   * @param {import('../../clock.js').systemClock} deps.clock
   * @param {import('../../logger.js').Logger} deps.logger
   */
  constructor({ clock, logger }) {
    super();
    this.#clock = clock;
    this.#log = logger;
    this.#pacer = new Pacer({
      gapMs: GAP_MS,
      clock,
      send: (key, change) => this.#send(key, change),
      cost: (key, change) => costOf(change),
      lane: (key) => key.split('/')[0],
    });
    // How a ping went is told to reach by #send.
    this.#reach = new ZigbeeReach({ clock, ping: (id) => this.#ask(id, 'state').catch(() => {}) });
    this.#reach.on('changed', (id) => this.#reachChanged(id));
  }

  get busy() {
    return this.#pacer.busy;
  }

  /** Takes up every device already on the stick's network, and reports each once it has been read. */
  async start(stack) {
    this.#stack = stack;
    for (const device of stack.controller.getDevicesIterator()) {
      if (device.type === 'Coordinator' || device.interviewState !== 'SUCCESSFUL') continue;
      await this.#adopt(device, { grace: true });
    }
    await Promise.all([...this.#devices.keys()].map((id) => this.#readState(id)));
  }

  /** Lets go of every device; whatever waits to be sent fails with this error. */
  clear(error) {
    this.#reach.stop();
    this.#devices.clear();
    this.#pacer.clear(error);
  }

  /** @param {import('../../change.js').Change} change */
  async set(id, change) {
    this.#need(id);
    await this.#pacer.enqueue(id, change);
  }

  /** Tells a device to leave the network. One that does not answer is forgotten all the same. */
  async remove(id) {
    const device = this.#need(id);
    this.#drop(id);
    await device.leave().catch((err) => {
      this.#log.warn('Device did not answer when told to leave', { device: id, error: err.message });
    });
  }

  // ---- what the stick says --------------------------------------------------------------------

  interviewed(status, device) {
    const fields = { device: device.ieeeAddr, model: device.modelID };
    if (status === 'started') return this.#log.info('Device is joining', fields);
    if (status === 'failed') return this.#log.warn('Device did not finish joining', fields);
    this.#log.info('Device joined', fields);
    this.#joined(device).catch((err) => {
      this.#log.error('Adding a device failed unexpectedly', { ...fields, error: err?.stack ?? String(err) });
    });
  }

  /** Its power came back, or it has just joined. */
  announced(id) {
    if (this.#devices.has(id)) this.#readState(id);
  }

  /** Any frame at all came from it. */
  heard(id) {
    this.#reach.heard(id);
  }

  /** @param {{type: string, cluster: string | number, data: object}} message */
  message(id, message) {
    if (this.#devices.get(id)?.take(message) && !this.#reads.has(id)) this.#report(id);
  }

  left(id) {
    if (!this.#devices.has(id)) return;
    this.#log.info('Device left the Zigbee network', { device: id });
    this.#drop(id);
    this.emit('gone', id);
  }

  // ---------------------------------------------------------------------------------------------

  async #joined(device) {
    const stack = this.#stack;
    const added = await this.#adopt(device);
    this.#reach.heard(added.nativeId);
    await this.#readState(added.nativeId);
    try {
      await added.configure(stack.controller.getDevicesByType('Coordinator')[0]?.getEndpoint(1));
    } catch (err) {
      this.#log.warn('Device could not be configured', { device: added.nativeId, error: err.message });
    }
  }

  async #adopt(device, { grace = false } = {}) {
    const definition = await this.#stack.findByDevice(device);
    const added = new ZigbeeDevice({ device, definition, clock: this.#clock });
    const id = added.nativeId;
    const { kind, dropped } = added.about;
    this.#log.debug('Zigbee device', { device: id, model: device.modelID, kind, dropped });
    this.#devices.set(id, added);
    if (added.canBeAsked) this.#reach.follow(id, { grace });
    return added;
  }

  #drop(id) {
    this.#devices.delete(id);
    this.#reach.forget(id);
  }

  #need(id) {
    const device = this.#devices.get(id);
    if (!device) throw new DeviceError('This device is no longer on the Zigbee network');
    return device;
  }

  #report(id) {
    const device = this.#devices.get(id);
    if (device) this.emit('device', device.sighting(this.#reach.reachable(id)));
  }

  #reachChanged(id) {
    if (this.#reach.reachable(id)) {
      this.#log.info('Device answers', { device: id });
      // It may have been without power: what it shows now is not what was last sent.
      this.#readState(id);
    } else {
      this.#log.warn('Device stopped answering', { device: id });
      this.#report(id);
    }
  }

  /** Reads all of a device's state, then reports it; a read already under way is shared. */
  #readState(id) {
    if (!this.#reads.has(id)) {
      const reading = this.#readKeys(id).finally(() => {
        this.#reads.delete(id);
        this.#report(id);
      });
      this.#reads.set(id, reading);
    }
    return this.#reads.get(id);
  }

  async #readKeys(id) {
    for (const key of this.#devices.get(id)?.keys ?? []) {
      try {
        await this.#ask(id, key);
      } catch (err) {
        this.#log.debug('Reading a device failed', { device: id, key, error: err.message });
        // Without power it answers nothing: it is read again when it is next heard.
        if (err instanceof UnreachableError) return;
      }
    }
  }

  /** A read waits its turn like a command, under a key of its own. */
  #ask(id, key) {
    return this.#pacer.enqueue(`${id}/${key}`, {});
  }

  async #send(pacerKey, change) {
    const [id, readKey] = pacerKey.split('/');
    const device = this.#need(id);
    for (;;) {
      try {
        await (readKey ? device.read(readKey) : device.send(change));
        return this.#reach.heard(id);
      } catch (err) {
        if (!(err instanceof UnreachableError)) throw err;
        if (!this.#reach.inGrace(id)) {
          this.#reach.failed(id);
          throw err;
        }
      }
      await new Promise((resolve) => this.#clock.setTimeout(resolve, GRACE_RETRY_MS));
      // The stick may have been lost, or the device removed, meanwhile.
      if (this.#devices.get(id) !== device) throw new UnreachableError('The device is gone.');
    }
  }
}
