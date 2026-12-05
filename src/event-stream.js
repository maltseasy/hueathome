/** A comment line this often keeps idle streams open: iOS drops a stream silent for 60 s. */
const PING_MS = 15_000;

/**
 * Server-Sent Events on GET /api/v1/events. Each connection gets the whole snapshot first as a
 * `state` event, then a `change` event `{type, id, value}` for every document that changes
 * (`value: null` when it is gone). Every `data` is one line of JSON.
 */
export class EventStream {
  #collections;
  #clock;
  #log;
  #clients = new Set();
  #pinger = null;

  /**
   * @param {object} deps
   * @param {import('./collections.js').Collections} deps.collections
   * @param {import('node:events').EventEmitter[]} deps.sources emit 'change' with `{type, id}`
   * @param {import('./clock.js').systemClock} deps.clock
   * @param {import('./logger.js').Logger} deps.logger
   */
  constructor({ collections, sources, clock, logger }) {
    this.#collections = collections;
    this.#clock = clock;
    this.#log = logger;
    for (const source of sources) source.on('change', (change) => this.#broadcast(change));
  }

  /** Takes over a request: answers with the snapshot and keeps the connection for changes. */
  open(req, res, headers) {
    res.writeHead(200, { ...headers, 'content-type': 'text/event-stream; charset=utf-8' });
    res.write(frame('state', this.#collections.snapshot()));
    this.#clients.add(res);
    this.#log.debug('Stream opened', { clients: this.#clients.size });
    req.on('close', () => {
      this.#clients.delete(res);
      this.#log.debug('Stream closed', { clients: this.#clients.size });
    });
    this.#schedulePing();
  }

  /** Ends every stream, so a stopping server does not wait on them. */
  close() {
    this.#clock.clearTimeout(this.#pinger);
    this.#pinger = null;
    for (const res of this.#clients) res.end();
    this.#clients.clear();
  }

  #broadcast({ type, id }) {
    if (this.#clients.size === 0) return;
    const value = this.#collections.document(type, id);
    const data = type === 'home' ? { type, value } : { type, id, value };
    const text = frame('change', data);
    for (const res of this.#clients) res.write(text);
  }

  #schedulePing() {
    if (this.#pinger !== null) return;
    this.#pinger = this.#clock.setTimeout(() => {
      this.#pinger = null;
      if (this.#clients.size === 0) return;
      for (const res of this.#clients) res.write(': ping\n\n');
      this.#schedulePing();
    }, PING_MS);
  }
}

function frame(event, data) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}
