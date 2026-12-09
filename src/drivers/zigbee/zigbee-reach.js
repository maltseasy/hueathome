import { EventEmitter } from 'node:events';

/** One lost command is ordinary on a radio; two in a row is a bulb without power. */
export const FAILS_BEFORE_UNREACHABLE = 2;
/** A device that answers is asked again this often, and one that does not no less often than this. */
const PING_MS = 10 * 60_000;
/** A device that has just failed to answer is asked again after this, then at doubling intervals. */
const FIRST_RETRY_MS = 30_000;
/**
 * After the stick has started, a bulb with power may still answer nothing for 12 to 16 seconds
 * (seen on the real stick). Until this has passed, or a frame comes, that is not held against it.
 */
export const START_GRACE_MS = 20_000;

/**
 * Which devices answer. It asks each of them now and then, so a bulb switched off at the wall shows
 * as unreachable, and one that comes back is noticed.
 *
 * Events: 'changed' (id) reachable(id) would now answer differently.
 */
export class ZigbeeReach extends EventEmitter {
  #clock;
  #ping;
  /** id -> {reachable, fails, retryMs, timer, graceUntil} */
  #devices = new Map();

  /**
   * @param {object} deps
   * @param {import('../../clock.js').systemClock} deps.clock
   * @param {(id: string) => void} deps.ping asks a device; heard() or failed() is called with how it went
   */
  constructor({ clock, ping }) {
    super();
    this.#clock = clock;
    this.#ping = ping;
  }

  /**
   * Follows a device, taken as unreachable until it is heard.
   * @param {{grace: boolean}} options whether the stick has only just started
   */
  follow(id, { grace }) {
    this.forget(id);
    const graceUntil = grace ? this.#clock.now() + START_GRACE_MS : -Infinity;
    this.#devices.set(id, { reachable: false, fails: 0, retryMs: FIRST_RETRY_MS, timer: null, graceUntil });
  }

  /** Whether the device may yet answer, so trying again beats counting a failure. */
  inGrace(id) {
    return this.#clock.now() < (this.#devices.get(id)?.graceUntil ?? -Infinity);
  }

  forget(id) {
    this.#clock.clearTimeout(this.#devices.get(id)?.timer);
    this.#devices.delete(id);
  }

  stop() {
    for (const id of [...this.#devices.keys()]) this.forget(id);
  }

  /** A device that is not followed is never asked, so it is taken to be there. */
  reachable(id) {
    return this.#devices.get(id)?.reachable ?? true;
  }

  /** A frame came from the device. */
  heard(id) {
    const device = this.#devices.get(id);
    if (!device) return;
    const before = device.reachable;
    Object.assign(device, { reachable: true, fails: 0, retryMs: FIRST_RETRY_MS, graceUntil: -Infinity });
    this.#pingIn(id, PING_MS);
    if (!before) this.emit('changed', id);
  }

  /** The device left a command or a ping unanswered. */
  failed(id) {
    const device = this.#devices.get(id);
    if (!device) return;
    device.fails++;
    this.#pingIn(id, device.retryMs);
    device.retryMs = Math.min(device.retryMs * 2, PING_MS);
    if (!device.reachable || device.fails < FAILS_BEFORE_UNREACHABLE) return;
    device.reachable = false;
    this.emit('changed', id);
  }

  #pingIn(id, ms) {
    const device = this.#devices.get(id);
    this.#clock.clearTimeout(device.timer);
    device.timer = this.#clock.setTimeout(() => this.#ping(id), ms);
  }
}
