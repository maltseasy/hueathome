import { EventEmitter } from 'node:events';
import { lightsAffected } from './hue-map.js';

/** A bridge's state is read in full this often too, in case the stream missed something. */
export const FULL_READ_MS = 5 * 60_000;
/** After the event stream drops, it is opened again after 2 s, then 4, 8... at most a minute apart. */
export const FIRST_RETRY_MS = 2000;
export const LAST_RETRY_MS = 60_000;

/**
 * What the bridge has, as v2 resources: read in full at start, after every reconnect of the event
 * stream and every five minutes, and kept up to date by the stream in between.
 *
 * A full read never overwrites a resource written to, or reported by the stream, after that read
 * was requested: the read may hold it as it was before. That is how the driver keeps the rule
 * that no report is older than the last command.
 *
 * Events:
 *   'read'    ({fresh: Set<string>}) a full read worked; `fresh` are the lights it may report
 *   'failed'  (error)                a full read failed
 *   'changed' ({lights: string[], gone: string[]}) the stream changed or removed these lights
 */
export class HueCache extends EventEmitter {
  #bridge;
  #clock;
  #log;
  /** id -> resource. */
  #resources = new Map();
  /** id -> clock time it was last written to or reported by the stream. */
  #touchedAt = new Map();
  #stream = null;
  #opened = false;
  #retryMs = FIRST_RETRY_MS;
  #retryTimer = null;
  #readTimer = null;
  #reading = null;
  #running = false;

  /**
   * @param {object} deps
   * @param {import('./bridge-connection.js').BridgeConnection} deps.bridge
   * @param {import('../../clock.js').systemClock} deps.clock
   * @param {import('../../logger.js').Logger} deps.logger
   */
  constructor({ bridge, clock, logger }) {
    super();
    this.#bridge = bridge;
    this.#clock = clock;
    this.#log = logger;
  }

  /** id -> resource, as the bridge has them. Read only. */
  get resources() {
    return this.#resources;
  }

  /** Opens the event stream and reads in full; neither is waited for. */
  start() {
    this.#running = true;
    this.#connect();
    this.read();
  }

  stop() {
    this.#running = false;
    this.#closeStream();
    this.#clock.clearTimeout(this.#retryTimer);
    this.#clock.clearTimeout(this.#readTimer);
    this.#retryTimer = this.#readTimer = null;
  }

  /** Forgets everything, for an unpaired bridge. */
  clear() {
    this.#resources = new Map();
    this.#touchedAt.clear();
  }

  /** Opens the stream again now, as after a new address: the old one leads nowhere. */
  reconnect() {
    this.#closeStream();
    this.#clock.clearTimeout(this.#retryTimer);
    this.#retryTimer = null;
    this.#retryMs = FIRST_RETRY_MS;
    if (this.#running) this.#connect();
  }

  /** A command is about to go to this resource: an older read must not undo it. */
  touch(id) {
    this.#touchedAt.set(id, this.#clock.now());
  }

  /** Reads the bridge in full now. Reads already under way are shared. */
  read() {
    this.#reading ??= this.#readNow().finally(() => {
      this.#reading = null;
      this.#clock.clearTimeout(this.#readTimer);
      if (this.#running) this.#readTimer = this.#clock.setTimeout(() => this.read(), FULL_READ_MS);
    });
    return this.#reading;
  }

  async #readNow() {
    const requestedAt = this.#clock.now();
    let list;
    try {
      list = await this.#bridge.v2('');
    } catch (err) {
      this.emit('failed', err);
      return;
    }
    const newer = (id) => (this.#touchedAt.get(id) ?? -Infinity) >= requestedAt;
    const next = new Map();
    for (const resource of list) {
      if (typeof resource?.id !== 'string') continue;
      next.set(resource.id, newer(resource.id) ? (this.#resources.get(resource.id) ?? resource) : resource);
    }
    this.#resources = next;
    const fresh = new Set();
    for (const resource of next.values()) {
      if (resource.type === 'light' && !newer(resource.id)) fresh.add(resource.id);
    }
    this.emit('read', { fresh });
  }

  #connect() {
    this.#stream = this.#bridge.events({
      onOpen: () => {
        this.#retryMs = FIRST_RETRY_MS;
        // The first opening comes with the start's own read; after a drop, what was missed is read.
        if (this.#opened) this.read();
        this.#opened = true;
        this.#log.debug('Event stream open');
      },
      onEvent: (messages) => this.#apply(messages),
      onClose: (err) => {
        this.#stream = null;
        if (!this.#running) return;
        this.#log.debug('Event stream closed', { error: err?.message, retryMs: this.#retryMs });
        this.#retryTimer = this.#clock.setTimeout(() => {
          this.#retryTimer = null;
          this.#connect();
        }, this.#retryMs);
        this.#retryMs = Math.min(this.#retryMs * 2, LAST_RETRY_MS);
        // A stream that drops may mean the bridge is away: a read finds out, and says so.
        this.read();
      },
    });
  }

  #closeStream() {
    this.#stream?.close();
    this.#stream = null;
  }

  /** Merges stream events into the resources. Unknown types are kept but nothing reads them. */
  #apply(messages) {
    const lights = new Set();
    const gone = new Set();
    for (const message of messages) {
      for (const item of Array.isArray(message?.data) ? message.data : []) {
        if (typeof item?.id !== 'string') continue;
        const known = this.#resources.get(item.id);
        if (message.type === 'delete') {
          if (known?.type === 'light') gone.add(item.id);
          this.#resources.delete(item.id);
          continue;
        }
        if (message.type === 'add') this.#resources.set(item.id, item);
        else if (message.type === 'update' && known) merge(known, item);
        else continue;
        this.touch(item.id);
        for (const id of lightsAffected(this.#resources.get(item.id), this.#resources)) lights.add(id);
      }
    }
    for (const id of gone) lights.delete(id);
    if (lights.size || gone.size) this.emit('changed', { lights: [...lights], gone: [...gone] });
  }
}

/** Deep-merges a partial resource from an update event into the one held. Lists are replaced. */
function merge(target, patch) {
  for (const [key, value] of Object.entries(patch)) {
    const both = value && typeof value === 'object' && !Array.isArray(value);
    if (both && target[key] && typeof target[key] === 'object') merge(target[key], value);
    else target[key] = value;
  }
}
