import { isCertificateProblem } from './bridge-certificate.js';
import { BridgeRequestError } from './bridge-request-error.js';

/**
 * TCP keep-alive on the event stream: a bridge that lost power sends no FIN, and without probes
 * the socket would wait for it for hours. Signify suggests about this often.
 */
const KEEP_ALIVE_MS = 30_000;
/** An event is a few kilobytes. Text that never reaches the end of one is not a bridge talking. */
const MAX_PENDING_CHARS = 1024 * 1024;
const END_OF_EVENT = /\r?\n\r?\n/;

/**
 * Reads a bridge's server-sent events (GET /eventstream/clip/v2) on a socket of its own. Each event's
 * data is a JSON list of {type: 'add' | 'update' | 'delete' | 'error', data: [resources]}.
 * The socket does not keep the process alive, so a server that is stopping is never held by it.
 *
 * @param {typeof import('node:https')} transport
 * @param {object} options request options, certificate checks included
 * @param {object} handlers
 * @param {() => void} handlers.onOpen the bridge accepted the stream
 * @param {(messages: object[]) => void} handlers.onEvent
 * @param {(error: BridgeRequestError) => void} handlers.onClose called once, however it ends,
 *   except after close()
 * @returns {{close: () => void}}
 */
export function openEventStream(transport, options, { onOpen, onEvent, onClose }) {
  let closed = false;
  const finish = (error) => {
    if (closed) return;
    closed = true;
    req.destroy();
    onClose(error);
  };
  const req = transport.request({ ...options, method: 'GET', agent: false }, (res) => {
    if (res.statusCode !== 200) {
      res.resume();
      const kind = res.statusCode >= 300 && res.statusCode < 400 ? 'redirect' : 'refused';
      return finish(new BridgeRequestError(kind, `it refused the event stream (HTTP ${res.statusCode})`));
    }
    onOpen();
    res.setEncoding('utf8');
    let pending = '';
    res.on('data', (chunk) => {
      pending += chunk;
      let end;
      while ((end = pending.search(END_OF_EVENT)) !== -1) {
        const block = pending.slice(0, end);
        pending = pending.slice(end).replace(/^\r?\n\r?\n/, '');
        const messages = parseBlock(block);
        if (messages && !closed) onEvent(messages);
      }
      if (pending.length > MAX_PENDING_CHARS) {
        finish(new BridgeRequestError('too-large', 'its event stream sent far too much at once'));
      }
    });
    res.once('end', () => finish(new BridgeRequestError('connection', 'the event stream ended')));
    res.once('error', (cause) =>
      finish(new BridgeRequestError('connection', 'the event stream broke', { cause })),
    );
  });
  req.once('socket', (socket) => {
    socket.setKeepAlive(true, KEEP_ALIVE_MS);
    socket.unref();
  });
  req.once('error', (cause) => {
    if (cause instanceof BridgeRequestError) return finish(cause);
    // Which certificate was presented is logged by the full read that fails the same way.
    if (isCertificateProblem(cause)) {
      return finish(new BridgeRequestError('identity', 'it did not prove it is your Hue bridge', { cause }));
    }
    finish(new BridgeRequestError('connection', 'connection failed', { cause }));
  });
  req.end();
  return {
    close() {
      closed = true;
      req.destroy();
    },
  };
}

/** The JSON in an event's data lines; undefined for a comment ("hi") or anything that is not JSON. */
function parseBlock(block) {
  const data = block
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trimStart())
    .join('\n');
  if (!data) return undefined;
  try {
    const parsed = JSON.parse(data);
    return Array.isArray(parsed) ? parsed : undefined;
  } catch {
    // A garbled event is dropped; the next full read puts right whatever it held.
    return undefined;
  }
}
