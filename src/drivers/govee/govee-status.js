import { EventEmitter } from 'node:events';
import { statusMessage } from './govee-frames.js';

const POLL_MS = 15_000;
/** The lamp took about 3 s to show a command in devStatus: a reply sooner says what it was before. */
export const SETTLE_MS = 3000;
/** Unanswered status requests in a row after which a lamp counts as away. */
const MISSED_LIMIT = 3;

/**
 * Reads the lamps' power and brightness with devStatus every 15 s, and decides which reads to
 * believe and when a lamp is away. A reply is matched to a lamp by the address it came from.
 *
 * Events: 'report' (lamp) a reply was taken in; 'away' (lamp) the lamp stopped answering.
 */
export class GoveeStatus extends EventEmitter {
  #lan;
  #clock;
  #log;
  #lamps;
  /** device id -> {reachable, missed, awaiting, settleUntil, settleTimer, failing} */
  #live = new Map();
  #timer = null;

  /**
   * @param {object} deps
   * @param {import('./govee-lan.js').GoveeLan} deps.lan
   * @param {import('../../clock.js').systemClock} deps.clock
   * @param {import('../../logger.js').Logger} deps.logger
   * @param {Map<string, object>} deps.lamps the driver's lamp records, by device id
   */
  constructor({ lan, clock, logger, lamps }) {
    super();
    this.#lan = lan;
    this.#clock = clock;
    this.#log = logger;
    this.#lamps = lamps;
    lan.on('status', (report) => this.#reported(report));
  }

  /** Whether the lamp answered lately. */
  reachable(device) {
    return this.#of(device).reachable;
  }

  get anyReachable() {
    return [...this.#lamps.keys()].some((device) => this.reachable(device));
  }

  /** Polls now and every POLL_MS after. */
  start() {
    for (const [device, lamp] of this.#lamps) {
      const live = this.#of(device);
      if (live.awaiting && ++live.missed >= MISSED_LIMIT && !live.failing) {
        Object.assign(live, { failing: true, reachable: false });
        this.#log.warn('Lamp stopped answering', { device, address: lamp.ip });
        this.emit('away', lamp);
      }
      this.ask(lamp);
    }
    this.#timer = this.#clock.setTimeout(() => this.start(), POLL_MS);
  }

  stop() {
    this.#clock.clearTimeout(this.#timer);
    for (const live of this.#live.values()) this.#clock.clearTimeout(live.settleTimer);
  }

  forget(device) {
    this.#clock.clearTimeout(this.#live.get(device)?.settleTimer);
    this.#live.delete(device);
  }

  ask(lamp) {
    this.#of(lamp.device).awaiting = true;
    this.#lan
      .send(lamp.ip, statusMessage())
      .catch((err) => this.#log.debug('Status request failed', { error: err.message }));
  }

  /** A command went out: replies are held back while the lamp catches up, then it is asked once more. */
  settle(lamp) {
    const live = this.#of(lamp.device);
    live.settleUntil = this.#clock.now() + SETTLE_MS;
    this.#clock.clearTimeout(live.settleTimer);
    live.settleTimer = this.#clock.setTimeout(() => this.ask(lamp), SETTLE_MS);
  }

  #of(device) {
    if (!this.#live.has(device)) {
      this.#live.set(device, { reachable: false, missed: 0, awaiting: false, settleUntil: -Infinity });
    }
    return this.#live.get(device);
  }

  /** Power and brightness are believed, unless a command went out too recently; the colour never is. */
  #reported({ address, on, brightness }) {
    const lamp = [...this.#lamps.values()].find((each) => each.ip === address);
    if (!lamp) return this.#log.debug('Dropped a status from an unknown address', { address });
    const live = this.#of(lamp.device);
    if (live.failing) this.#log.info('Lamp answers again', { device: lamp.device });
    Object.assign(live, { awaiting: false, missed: 0, reachable: true, failing: false });
    if (this.#clock.now() >= live.settleUntil) Object.assign(lamp, { on, brightness });
    this.emit('report', lamp);
  }
}
