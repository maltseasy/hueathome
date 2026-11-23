const DEFAULT_GAP_MS = { devices: 100, groups: 500 };

/**
 * Sends changes to the server without flooding it while a slider is dragged.
 *
 * Per light or room: one request at a time, a short gap between requests, and
 * values that arrive in the meantime are merged so only the latest is sent.
 */
export class CommandQueue {
  #queues = new Map();
  #send;
  #gapMs;
  #onError;
  #onIdle;

  /**
   * @param {object} options
   * @param {(target: Target, change: object) => Promise<void>} options.send
   * @param {{devices: number, groups: number}} [options.gapMs] pause after each request, per kind.
   *   A Hue bridge handles about 10 light commands or 1 room command per second.
   * @param {(error: Error) => void} options.onError
   * @param {() => void} options.onIdle called when a target has nothing left to send
   *
   * @typedef {{kind: 'devices'|'groups', driver: string, id: string}} Target
   */
  constructor({ send, gapMs = DEFAULT_GAP_MS, onError, onIdle }) {
    this.#send = send;
    this.#gapMs = gapMs;
    this.#onError = onError;
    this.#onIdle = onIdle;
  }

  /** @param {Target} target */
  push(target, change) {
    const key = `${target.kind}/${target.driver}/${target.id}`;
    let queue = this.#queues.get(key);
    if (!queue) {
      queue = { pending: null, busy: false };
      this.#queues.set(key, queue);
    }
    queue.pending = { ...queue.pending, ...change };
    if (!queue.busy) this.#drain(queue, target);
  }

  async #drain(queue, target) {
    queue.busy = true;
    while (queue.pending) {
      const change = queue.pending;
      queue.pending = null;
      try {
        await this.#send(target, change);
      } catch (err) {
        this.#onError(err);
      }
      await new Promise((resolve) => setTimeout(resolve, this.#gapMs[target.kind]));
    }
    queue.busy = false;
    this.#onIdle();
  }
}
