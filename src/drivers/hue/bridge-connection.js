import { ConflictError, DeviceError, UnreachableError, ValidationError } from '../../errors.js';
import { BridgeRequestError } from './bridge-request-error.js';
import { certificateFields, errorText, isUsableKey, START_OF_TEXT } from './bridge-text.js';

const ERROR_LINK_BUTTON_NOT_PRESSED = 101;
const STORE_KEY = 'hue';
/** How a request can fail without the bridge answering at all; every other failure is a refusal. */
const UNANSWERED = new Set(['timeout', 'connection', 'busy']);
/**
 * Host or IP with an optional port. No scheme, path or credentials fit, so the only URL pairing
 * can ask for is <address>/api. No host name is longer than 253 characters, and the address
 * is saved, sent with every request and written to the log.
 */
const BRIDGE_ADDRESS = /^[a-z0-9.-]{1,253}(:\d{1,5})?$/i;

/**
 * The paired Hue bridge: pairing with it, remembering it, and the one way to send it a request.
 * A bridge is known by its id as well as its address, and every request must reach that bridge.
 */
export class BridgeConnection {
  #store;
  #log;
  #client;
  /** While an older pairing's bridge id is being learned, so requests side by side share one lookup. */
  #learning;

  /**
   * @param {object} deps
   * @param {import('../../json-file.js').JsonFile} deps.store
   * @param {import('../../logger.js').Logger} deps.logger
   * @param {import('./hue-client.js').HueClient} deps.client
   */
  constructor({ store, logger, client }) {
    this.#store = store;
    this.#log = logger;
    this.#client = client;
  }

  /** What is saved about the paired bridge; empty when there is none. */
  get pairing() {
    return this.#store.get(STORE_KEY) ?? {};
  }

  /**
   * Registers this app with the bridge. The bridge only agrees for 30 seconds after its link
   * button is pressed. With a bridge already paired, only moves it to this address, if the bridge
   * there proves it is that one: how a bridge is found again after the router gives it a new address.
   * @param {unknown} ip bridge address, as a person typed it
   */
  async pair(ip) {
    const address = typeof ip === 'string' ? ip.trim() : '';
    if (!address) {
      // Where the app keeps it has moved between versions; "settings" and "details" have stayed.
      throw new ValidationError(
        "Enter the bridge's IP address. The Hue app shows it in its settings, with your bridge's details",
      );
    }
    if (!BRIDGE_ADDRESS.test(address)) {
      // Only the start of a long address is repeated back.
      const shown = address.match(START_OF_TEXT)[0];
      throw new ValidationError(`"${shown}" is not a valid address. Use something like 192.168.1.20`);
    }

    const reach = (send) => this.#reach(send, address, 'a');
    const bridgeId = await reach(() => this.#client.identify(address));
    const paired = this.pairing;
    // A pairing saved before ids were kept cannot tell its bridge from another, so it pairs afresh.
    if (paired.username && paired.bridgeId) return this.#move(paired, address, bridgeId);

    const reply = await reach(() =>
      this.#client.request(address, bridgeId, {
        path: '/api',
        method: 'POST',
        body: { devicetype: 'hueathome#server' },
      }),
    );
    // A bridge answers with a one-item list; anything else is some other device.
    const result = Array.isArray(reply) ? reply[0] : undefined;
    if (result?.error?.type === ERROR_LINK_BUTTON_NOT_PRESSED) {
      throw new DeviceError('Press the round link button on the bridge, then try again within 30 seconds');
    }
    const username = result?.success?.username;
    // The key is saved and becomes one part of the URL of every later request.
    if (!isUsableKey(username)) {
      throw new DeviceError(
        errorText(result?.error) ?? `The device at ${address} did not respond like a Hue bridge`,
      );
    }

    this.#store.set(STORE_KEY, { ip: address, username, bridgeId });
    this.#log.info('Paired with bridge', { ip: address, bridgeId });
  }

  #move(paired, address, bridgeId) {
    if (bridgeId.toLowerCase() !== paired.bridgeId.toLowerCase()) {
      throw new ConflictError('That is a different bridge. Unpair first, then pair with it.');
    }
    if (address === paired.ip) return;
    this.#store.set(STORE_KEY, { ...paired, ip: address });
    this.#log.info('Bridge has a new address', { from: paired.ip, ip: address, bridgeId: paired.bridgeId });
  }

  forget() {
    this.#store.delete(STORE_KEY);
  }

  /** Closes kept-alive connections so a stopping server does not wait on them. */
  close() {
    this.#client.close();
  }

  /**
   * Calls the paired bridge's v1 API (pairing aside, only touchlink still needs it) and turns
   * bridge-reported errors into exceptions.
   */
  v1(path, method = 'GET', body) {
    const send = (ip, bridgeId, username) =>
      this.#client.request(ip, bridgeId, {
        path: `/api/${encodeURIComponent(username)}${path}`,
        method,
        body,
      });
    return this.#authorised(send, (data) => {
      // The bridge answers 200 with a list of per-field results; none succeeding means the command failed.
      if (Array.isArray(data) && data.length > 0 && !data.some((item) => item?.success)) {
        throw new DeviceError(`The bridge refused: ${errorText(data[0]?.error) ?? 'no reason given'}`);
      }
      return data;
    });
  }

  /**
   * Calls the paired bridge's v2 API under /clip/v2/resource, the key in a header.
   * @returns {Promise<object[]>} the answer's `data`
   */
  v2(path, method = 'GET', body) {
    const send = (ip, bridgeId, key) =>
      this.#client.request(ip, bridgeId, { path: `/clip/v2/resource${path}`, method, body, key });
    return this.#authorised(send, (answer, ip) => {
      const errors = Array.isArray(answer?.errors) ? answer.errors : [];
      const data = Array.isArray(answer?.data) ? answer.data : undefined;
      if (errors.length > 0 && !data?.length) {
        throw new DeviceError(`The bridge refused: ${errorText(errors[0]) ?? 'no reason given'}`);
      }
      if (!data) throw new DeviceError(`The device at ${ip} did not respond like a Hue bridge`);
      return data;
    });
  }

  /**
   * Opens the paired bridge's event stream. Failures, the bridge being away included, end in
   * `onClose`, never in an exception.
   * @param {Parameters<import('./hue-client.js').HueClient['stream']>[3]} handlers
   * @returns {{close: () => void}}
   */
  events(handlers) {
    let stream;
    let closed = false;
    const { ip, username } = this.pairing;
    Promise.resolve(ip && username ? this.#bridgeId() : Promise.reject(new DeviceError('not paired')))
      .then((bridgeId) => {
        if (closed) return;
        stream = this.#client.stream(ip, bridgeId, { path: '/eventstream/clip/v2', key: username }, handlers);
      })
      .catch((err) => {
        if (!closed) handlers.onClose(err);
      });
    return {
      close() {
        closed = true;
        stream?.close();
      },
    };
  }

  /**
   * Runs a request to the paired bridge with its key, and keeps a learned bridge id once `check`
   * has accepted the answer: a bridge that refuses the key has not proved it is ours.
   */
  async #authorised(send, check) {
    const { ip, username } = this.pairing;
    if (!ip || !username) throw new DeviceError('The Hue bridge is not paired yet');
    let bridgeId;
    const data = await this.#reach(
      async () => {
        bridgeId = await this.#bridgeId();
        return send(ip, bridgeId, username);
      },
      ip,
      'the',
    );
    const accepted = check(data, ip);
    this.#keepBridgeId(ip, username, bridgeId);
    return accepted;
  }

  /**
   * The paired bridge's id. A pairing saved before ids were kept asks the bridge, through the same
   * check a new pairing makes, until a request with that id has worked (see #keepBridgeId).
   */
  #bridgeId() {
    const { ip, bridgeId } = this.pairing;
    if (bridgeId) return bridgeId;
    this.#learning ??= this.#client.identify(ip).finally(() => (this.#learning = undefined));
    return this.#learning;
  }

  /**
   * Saves an older pairing's learned id once the bridge has accepted the key. Another bridge at the
   * old address proves only that it is a Hue bridge: keeping its id would refuse the real one with 409.
   */
  #keepBridgeId(ip, username, learned) {
    const now = this.pairing;
    // Unpaired or paired anew while the bridge was being asked: that pairing is not this one.
    if (now.bridgeId || now.ip !== ip || now.username !== username) return;
    this.#store.set(STORE_KEY, { ...now, bridgeId: learned });
    this.#log.info('Learned the bridge id', { ip, bridgeId: learned });
  }

  /**
   * Runs a request to the bridge at this address, turning how it failed into words for a person.
   * @param {'the' | 'a'} which "the" paired bridge or "a" bridge that is being paired with
   */
  async #reach(send, address, which) {
    try {
      return await send();
    } catch (err) {
      if (!(err instanceof BridgeRequestError)) throw err;
      if (err.kind === 'not-a-bridge') {
        throw new DeviceError(`The device at ${address} did not respond like a Hue bridge`, { cause: err });
      }
      if (err.kind === 'identity') {
        // A paired bridge's refusal is logged by the driver, once, when requests start failing.
        if (which === 'a')
          this.#log.warn('Refused a certificate', { ip: address, ...certificateFields(err) });
        throw new DeviceError(
          `The device at ${address} did not prove it is your Hue bridge. If the bridge is old, update it in the Hue app.`,
          { cause: err },
        );
      }
      const Failure = UNANSWERED.has(err.kind) ? UnreachableError : DeviceError;
      throw new Failure(`Couldn't reach ${which} Hue bridge at ${address} (${err.reason})`, { cause: err });
    }
  }
}
