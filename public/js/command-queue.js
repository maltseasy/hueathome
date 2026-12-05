/** Pause after each request, per kind. A Hue bridge handles about 10 light commands or 1 room command a second. */
const DEFAULT_GAP_MS = { device: 100, group: 500 };

/** Keys that are, or belong to, the one colour source a Change may name. */
const COLOR_KEYS = ['color', 'kelvin', 'gradient', 'gradientStyle', 'effect', 'loop'];

const namesColorSource = (change) =>
  'color' in change ||
  'kelvin' in change ||
  'gradient' in change ||
  ('effect' in change && change.effect !== 'none') ||
  ('loop' in change && change.loop !== null);

/**
 * Merges two Changes for one target that meet before either is sent: the newer keys win, and when
 * the newer one names a colour source, the older one's colour keys go, so a merged Change never
 * holds two colour sources. `transitionMs` is the newer one's or absent.
 */
export function mergeChange(older, newer) {
  const merged = { ...older };
  delete merged.transitionMs;
  if (namesColorSource(newer)) for (const key of COLOR_KEYS) delete merged[key];
  return { ...merged, ...newer };
}

/**
 * Sends changes without flooding the server while a slider is dragged. Per light or room: one
 * request at a time, a short gap between requests, and what arrives meanwhile is merged so only
 * the latest is sent.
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
   * @param {{device: number, group: number}} [options.gapMs]
   * @param {(error: Error) => void} options.onError
   * @param {() => void} [options.onIdle] called when a target has nothing left to send
   *
   * @typedef {{kind: 'device'|'group', id: string}} Target
   */
  constructor({ send, gapMs = DEFAULT_GAP_MS, onError, onIdle = () => {} }) {
    this.#send = send;
    this.#gapMs = gapMs;
    this.#onError = onError;
    this.#onIdle = onIdle;
  }

  /** @param {Target} target */
  push(target, change) {
    const key = `${target.kind}:${target.id}`;
    let queue = this.#queues.get(key);
    if (!queue) {
      queue = { pending: null, busy: false };
      this.#queues.set(key, queue);
    }
    queue.pending = queue.pending ? mergeChange(queue.pending, change) : change;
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
