import https from 'node:https';
import {
  describeCertificate,
  identityCheck,
  isCertificateProblem,
  signifyRoots,
} from './bridge-certificate.js';
import { BridgeRequestError } from './bridge-request-error.js';
import { openEventStream } from './hue-events.js';

export { BridgeRequestError };

/** A bridge answers in well under a second; one that takes longer than this is treated as away. */
const REQUEST_TIMEOUT_MS = 5000;
/** Signify asks clients that get 429 or 503 to wait and try again; three tries 300 ms apart covers a busy moment. */
const BUSY_RETRIES = 3;
const BUSY_RETRY_DELAY_MS = 300;
const BUSY_STATUSES = new Set([429, 503]);
/** The whole v2 resource list of a large home is about 1 MB. Whatever answers at an address could send without end. */
const MAX_BODY_BYTES = 4 * 1024 * 1024;
/** Signify recommends at most three connections to a bridge: two here (a full read beside a command), and the event stream. */
const MAX_SOCKETS = 2;

/**
 * Talks to Hue bridges over HTTPS and believes an answer only from the bridge it expects: the
 * certificate must chain to one of Signify's roots and carry the bridge id as its common name.
 * That is exactly what Signify says to check; nothing else is (bridges are reissued certificates
 * with new serials and may later get an intermediate CA). Verification is never switched off.
 */
export class HueClient {
  #transport;
  #ca;
  #timeoutMs;
  #retryDelayMs;
  #agent;

  /**
   * @param {object} [options]
   * @param {typeof https} [options.transport] node:http reaches the plain-HTTP fake bridge in the demo and tests
   * @param {string[]} [options.ca] roots a bridge certificate must chain to
   * @param {number} [options.timeoutMs]
   * @param {number} [options.retryDelayMs]
   */
  constructor({
    transport = https,
    ca = signifyRoots(),
    timeoutMs = REQUEST_TIMEOUT_MS,
    retryDelayMs = BUSY_RETRY_DELAY_MS,
  } = {}) {
    this.#transport = transport;
    this.#ca = ca;
    this.#timeoutMs = timeoutMs;
    this.#retryDelayMs = retryDelayMs;
    this.#agent = new transport.Agent({ keepAlive: true, maxSockets: MAX_SOCKETS });
  }

  /**
   * First contact with an address, before its bridge id is known. The certificate must chain to a
   * Signify root, and the bridge id the bridge reports must be the name on that certificate.
   * @param {string} address host or IP with an optional port
   * @returns {Promise<string>} the bridge id, in upper case as /api/config reports it
   */
  async identify(address) {
    let presented;
    const config = await this.#send(address, {
      path: '/api/config',
      agent: false,
      checkServerIdentity: (_host, cert) => {
        presented = cert;
      },
    });
    const bridgeId = typeof config?.bridgeid === 'string' ? config.bridgeid : '';
    if (!bridgeId) throw new BridgeRequestError('not-a-bridge', 'it did not answer like a Hue bridge');
    // Over plain HTTP (demo and tests) there is no certificate, so the reported id stands alone.
    if (presented && presented.subject?.CN?.toLowerCase() !== bridgeId.toLowerCase()) {
      throw new BridgeRequestError('identity', 'it did not prove it is a Hue bridge', {
        certificate: {
          subject: { ...presented.subject },
          issuer: { ...presented.issuer },
          fingerprint: presented.fingerprint256,
        },
      });
    }
    return bridgeId;
  }

  /**
   * One request to the bridge with this id. The key travels in the path (v1) or a header (v2),
   * and both are sent only after the certificate has passed.
   * @param {string} address
   * @param {string} bridgeId
   * @param {object} request
   * @param {string} request.path
   * @param {string} [request.method]
   * @param {unknown} [request.body] sent as JSON
   * @param {string} [request.key] sent as the v2 hue-application-key header
   * @returns {Promise<unknown>} the parsed JSON answer
   */
  async request(address, bridgeId, { path, method = 'GET', body, key }) {
    const options = {
      path,
      method,
      body,
      headers: key ? { 'hue-application-key': key } : {},
      agent: this.#agent,
      // Keeps sockets for one bridge apart from another's in the pool; a bridge ignores the name.
      servername: bridgeId.toLowerCase(),
      checkServerIdentity: identityCheck(bridgeId),
    };
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.#send(address, options);
      } catch (err) {
        if (!(await this.#shouldRetry(err, attempt))) throw err;
      }
    }
  }

  /**
   * Opens the bridge's event stream on a socket of its own, with the same certificate check and key.
   * @param {string} address
   * @param {string} bridgeId
   * @param {{path: string, key: string}} request
   * @param {Parameters<typeof openEventStream>[2]} handlers
   */
  stream(address, bridgeId, { path, key }, handlers) {
    const { hostname, port } = splitAddress(address);
    const options = {
      host: hostname,
      port,
      path,
      ca: this.#ca,
      headers: { 'hue-application-key': key, accept: 'text/event-stream' },
      servername: bridgeId.toLowerCase(),
      checkServerIdentity: identityCheck(bridgeId),
    };
    return openEventStream(this.#transport, options, handlers);
  }

  /** Closes kept-alive connections so a stopping server does not wait on them. */
  close() {
    this.#agent.destroy();
  }

  /** A bridge closes idle connections, so a reused one can fail once; a busy bridge asks to be asked again. */
  async #shouldRetry(err, attempt) {
    if (err.kind === 'busy') {
      if (attempt >= BUSY_RETRIES) return false;
      await new Promise((resolve) => setTimeout(resolve, this.#retryDelayMs));
      return true;
    }
    return attempt === 0 && err.cause?.code === 'ECONNRESET';
  }

  #send(address, { path, method = 'GET', body, headers = {}, ...connection }) {
    const { hostname, port } = splitAddress(address);
    const payload = body === undefined ? undefined : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const req = this.#transport.request(
        {
          host: hostname,
          port,
          path,
          method,
          ca: this.#ca,
          headers: payload ? { ...headers, 'content-type': 'application/json' } : headers,
          ...connection,
        },
        (res) => readJson(res).then(resolve, reject),
      );
      const timer = setTimeout(
        () => req.destroy(new BridgeRequestError('timeout', 'no response in time')),
        this.#timeoutMs,
      );
      req.once('close', () => clearTimeout(timer));
      req.once('error', (err) => {
        clearTimeout(timer);
        if (err instanceof BridgeRequestError) return reject(err);
        if (isCertificateProblem(err)) {
          return describeCertificate(hostname, port).then((certificate) =>
            reject(
              new BridgeRequestError('identity', 'it did not prove it is your Hue bridge', {
                cause: err,
                certificate,
              }),
            ),
          );
        }
        reject(new BridgeRequestError('connection', 'connection failed', { cause: err }));
      });
      req.end(payload);
    });
  }
}

/** Reads a whole answer as JSON, refusing redirects, endless bodies and anything that is not JSON. */
function readJson(res) {
  return new Promise((resolve, reject) => {
    if (BUSY_STATUSES.has(res.statusCode)) {
      res.resume();
      return reject(new BridgeRequestError('busy', 'the bridge is busy'));
    }
    // A bridge never redirects. Following one would let whatever answers at an address send this
    // server's requests, key included, to any URL it can reach.
    if (res.statusCode >= 300 && res.statusCode < 400) {
      res.resume();
      return reject(
        new BridgeRequestError('redirect', 'it answered with a redirect, which a bridge never does'),
      );
    }
    const chunks = [];
    let size = 0;
    res.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        res.destroy(new BridgeRequestError('too-large', 'its answer was far too large for a bridge'));
        return;
      }
      chunks.push(chunk);
    });
    res.once('error', (err) =>
      reject(
        err instanceof BridgeRequestError
          ? err
          : new BridgeRequestError('connection', 'connection failed', { cause: err }),
      ),
    );
    res.once('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (err) {
        reject(new BridgeRequestError('not-json', 'it did not answer like a Hue bridge', { cause: err }));
      }
    });
  });
}

/** "host", "host:port", "[v6]" or "[v6]:port" as the parts a request takes. */
function splitAddress(address) {
  const match = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(address);
  const hostname = match ? match[1].replace(/^\[|\]$/g, '') : address;
  return { hostname, port: match?.[2] ? Number(match[2]) : undefined };
}
