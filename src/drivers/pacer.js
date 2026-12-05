import { mergeChange } from '../change.js';

/**
 * Spaces out the commands a driver sends, because a bridge or a radio takes only so many a second.
 * Sends start at least one gap apart, in the order their keys joined the queue, without waiting for
 * the one before to be answered: a light that does not answer delays nobody else. One Change waits
 * per key (a light, a bridge room); a newer one for the same key is merged into it, so a slider
 * drag never queues stale commands.
 */
export class Pacer {
  #gapMs;
  #clock;
  #send;
  #cost;
  /** key -> {change, waiters}, in the order the keys joined. */
  #queue = new Map();
  /** Clock time from which the next send may start. */
  #freeAt = -Infinity;
  #timer = null;

  /**
   * @param {object} options
   * @param {number} options.gapMs the least time between the starts of two sends
   * @param {import('../clock.js').systemClock} options.clock
   * @param {(key: string, change: import('../change.js').Change) => Promise<unknown>} options.send
   * @param {(key: string, change: import('../change.js').Change) => number} [options.cost] how many
   *   gaps a send holds the pacer for
   */
  constructor({ gapMs, clock, send, cost = () => 1 }) {
    this.#gapMs = gapMs;
    this.#clock = clock;
    this.#send = send;
    this.#cost = cost;
  }

  /** A send would have to wait: something is queued, or the gap since the last send has not passed. */
  get busy() {
    return this.#queue.size > 0 || this.#clock.now() < this.#freeAt;
  }

  /**
   * Queues a Change for a key, merged into one already waiting for it.
   * @returns {Promise<unknown>} settles as the send that carries it does
   */
  enqueue(key, change) {
    return new Promise((resolve, reject) => {
      const waiting = this.#queue.get(key);
      if (waiting) {
        waiting.change = mergeChange(waiting.change, change);
        waiting.waiters.push({ resolve, reject });
      } else {
        this.#queue.set(key, { change, waiters: [{ resolve, reject }] });
      }
      this.#pump();
    });
  }

  /** Drops whatever waits, failing it with this error, and stops the timer. */
  clear(error) {
    this.#clock.clearTimeout(this.#timer);
    this.#timer = null;
    for (const { waiters } of this.#queue.values()) for (const waiter of waiters) waiter.reject(error);
    this.#queue.clear();
  }

  #pump() {
    if (this.#timer !== null || this.#queue.size === 0) return;
    const now = this.#clock.now();
    if (now < this.#freeAt) {
      this.#timer = this.#clock.setTimeout(() => {
        this.#timer = null;
        this.#pump();
      }, this.#freeAt - now);
      return;
    }
    const [key, { change, waiters }] = this.#queue.entries().next().value;
    this.#queue.delete(key);
    this.#freeAt = now + this.#gapMs * this.#cost(key, change);
    let sent;
    try {
      sent = Promise.resolve(this.#send(key, change));
    } catch (error) {
      sent = Promise.reject(error);
    }
    sent.then(
      (value) => waiters.forEach((waiter) => waiter.resolve(value)),
      (error) => waiters.forEach((waiter) => waiter.reject(error)),
    );
    this.#pump();
  }
}
