const EVENTS_URL = '/api/v1/events';
/** How long to wait before reopening a stream the browser gave up on (it retries the others itself). */
const RETRY_MS = 5000;

/**
 * Keeps a copy of the server's state from its event stream: a `state` snapshot on every
 * connection, then `change` events with whole documents. The stream is closed while the page is
 * hidden (a phone in a pocket keeps no connection open) and reopened when shown, and that reopen is
 * the resync: the new connection starts with a fresh snapshot.
 */
export class LiveState {
  #EventSource;
  #document;
  #retryMs;
  #onUpdate;
  #onConnection;
  #source = null;
  #retryTimer = null;
  /** @type {object|null} the latest snapshot with every change since folded in */
  state = null;

  /**
   * @param {object} options
   * @param {typeof EventSource} options.EventSource
   * @param {Document} options.document
   * @param {(state: object) => void} options.onUpdate after the snapshot and after every change
   * @param {(online: boolean) => void} options.onConnection whether the stream is working
   * @param {number} [options.retryMs]
   */
  constructor({ EventSource, document, onUpdate, onConnection, retryMs = RETRY_MS }) {
    this.#EventSource = EventSource;
    this.#document = document;
    this.#onUpdate = onUpdate;
    this.#onConnection = onConnection;
    this.#retryMs = retryMs;
  }

  start() {
    this.#document.addEventListener('visibilitychange', this.#onVisibility);
    if (!this.#document.hidden) this.#open();
  }

  stop() {
    this.#document.removeEventListener('visibilitychange', this.#onVisibility);
    this.#close();
  }

  #onVisibility = () => {
    if (this.#document.hidden) this.#close();
    else if (!this.#source) this.#open();
  };

  #open() {
    const source = new this.#EventSource(EVENTS_URL);
    this.#source = source;
    source.addEventListener('state', (event) => {
      this.state = JSON.parse(event.data);
      this.#onConnection(true);
      this.#onUpdate(this.state);
    });
    source.addEventListener('change', (event) => {
      if (!this.state) return;
      applyChange(this.state, JSON.parse(event.data));
      this.#onUpdate(this.state);
    });
    source.addEventListener('error', () => {
      if (source !== this.#source) return;
      this.#onConnection(false);
      // CONNECTING means the browser is already retrying; CLOSED means it has given up.
      if (source.readyState === this.#EventSource.CLOSED) {
        this.#close();
        this.#retryTimer = setTimeout(() => this.#open(), this.#retryMs);
      }
    });
  }

  #close() {
    clearTimeout(this.#retryTimer);
    this.#source?.close();
    this.#source = null;
  }
}

/** Folds one `change` event into a snapshot. `value: null` removes; a type without ids is replaced. */
export function applyChange(state, { type, id, value }) {
  const list = state[type];
  if (!Array.isArray(list)) {
    state[type] = value;
    return;
  }
  const index = list.findIndex((item) => item.id === id);
  if (value === null) {
    if (index >= 0) list.splice(index, 1);
  } else if (index >= 0) {
    list[index] = value;
  } else {
    list.push(value);
  }
}
