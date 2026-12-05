import { DeviceError, ValidationError } from '../../errors.js';
import { Driver } from '../driver.js';
import { fromHueState, toHueState } from './hue-state.js';

const REQUEST_TIMEOUT_MS = 5000;
const DISCOVERY_URL = 'https://discovery.meethue.com';
const ERROR_LINK_BUTTON_NOT_PRESSED = 101;
const STORE_KEY = 'hue';
/**
 * Host or IP with an optional port. No scheme, path or credentials fit, so the only URL pairing
 * can ask for is http://<address>/api. No host name is longer than 253 characters, and the address
 * is saved, sent with every poll and written to the log.
 */
const BRIDGE_ADDRESS = /^[a-z0-9.-]{1,253}(:\d{1,5})?$/i;
/**
 * As much of a text from outside as is shown and logged: its first 200 characters. A bridge
 * explains an error in one short sentence, but whatever answers at an address could send megabytes.
 * The "u" flag counts an emoji as one character, so the cut never leaves half of one; "s" lets a
 * line break be one of the characters.
 */
const START_OF_TEXT = /^.{0,200}/su;
/** A bridge's key is about 40 characters. The limit stops another device having any amount of text saved. */
const MAX_KEY_CHARS = 128;
/** As a key these would be read as "this folder" and "the one above", moving requests out of /api/<key>. */
const DOT_SEGMENTS = ['.', '..'];

/** Philips Hue, through the bridge's local HTTP API (v1) on the home network. */
export class HueDriver extends Driver {
  #store;
  #log;
  #fetch;
  #discoveryUrl;
  /** Whether the last listing worked, so a bridge that is down or refusing is logged once instead of on every poll. */
  #working = true;

  /**
   * @param {object} deps
   * @param {import('../../config-store.js').ConfigStore} deps.store
   * @param {import('../../logger.js').Logger} deps.logger
   * @param {typeof fetch} [deps.fetch]
   * @param {string} [deps.discoveryUrl]
   */
  constructor({ store, logger, fetch = globalThis.fetch, discoveryUrl = DISCOVERY_URL }) {
    super({ id: 'hue', name: 'Philips Hue' });
    this.#store = store;
    this.#log = logger;
    this.#fetch = fetch;
    this.#discoveryUrl = discoveryUrl;
  }

  get actions() {
    return {
      pair: (body) => this.pair(body.ip),
      unpair: () => this.unpair(),
      search: () => this.search(),
    };
  }

  status() {
    const { ip, username } = this.#pairing;
    return { configured: Boolean(ip && username), ip: ip ?? null };
  }

  /**
   * Registers this app with the bridge. The bridge only agrees for 30 seconds
   * after its link button is pressed.
   * @param {string} [ip] bridge address; found automatically when blank
   */
  async pair(ip) {
    const address = typeof ip === 'string' && ip.trim() ? ip.trim() : await this.#discover();
    if (!BRIDGE_ADDRESS.test(address)) {
      // What discovery found need not be text, and only the start of a long address is repeated back.
      const shown = String(address).match(START_OF_TEXT)[0];
      throw new ValidationError(`"${shown}" is not a valid address. Use something like 192.168.1.20`);
    }

    const reply = await this.#requestJson(`http://${address}/api`, {
      method: 'POST',
      body: JSON.stringify({ devicetype: 'hueathome#server' }),
      unreachable: `Couldn't reach a Hue bridge at ${address}`,
    });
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

    this.#store.set(STORE_KEY, { ip: address, username });
    this.#working = true;
    this.#log.info('Paired with bridge', { ip: address });
    return { ok: true };
  }

  async unpair() {
    this.#store.delete(STORE_KEY);
    this.#log.info('Forgot bridge pairing');
    return { ok: true };
  }

  /**
   * Asks the bridge to look for bulbs that are not paired yet. It keeps looking for
   * about 40 seconds; whatever it finds simply appears in list().
   */
  async search() {
    try {
      // Touchlink pulls in the bulb closest to the bridge. Bulbs from other makers often
      // join no other way; Hue's own bulbs are found by the plain search that follows.
      await this.#api('/config', 'PUT', { touchlink: true });
    } catch (err) {
      this.#log.warn('Touchlink failed', { error: err.message });
    }
    await this.#api('/lights', 'POST');
    this.#log.info('Started search for new lights');
    return { ok: true };
  }

  async list() {
    let lights, groups;
    try {
      [lights, groups] = await Promise.all([this.#api('/lights'), this.#api('/groups')]);
    } catch (err) {
      if (this.#working) this.#log.warn('Bridge requests started failing', { error: err.message });
      this.#working = false;
      throw err;
    }
    if (!this.#working) this.#log.info('Bridge requests work again');
    this.#working = true;

    const devices = Object.entries(lights).map(([id, light]) => ({
      driver: this.id,
      id,
      // A bridge always names its lights and rooms; another device at the address may not.
      name: String(light.name ?? id),
      reachable: light.state.reachable !== false,
      ...fromHueState(light.state),
    }));

    const rooms = Object.entries(groups)
      .filter(([, group]) => group.type === 'Room' || group.type === 'Zone')
      .map(([id, group]) => ({
        driver: this.id,
        id,
        name: String(group.name ?? id),
        type: group.type.toLowerCase(),
        deviceIds: Array.isArray(group.lights) ? group.lights.map(String) : [],
        ...fromHueState(group.action),
        // "action" only remembers the last command sent to the group; "state" reflects the actual lights.
        on: Boolean(group.state?.any_on),
      }));

    return { devices, groups: rooms };
  }

  async setDevice(id, change) {
    await this.#api(`/lights/${encodeURIComponent(id)}/state`, 'PUT', toHueState(change));
  }

  async setGroup(id, change) {
    await this.#api(`/groups/${encodeURIComponent(id)}/action`, 'PUT', toHueState(change));
  }

  /** Names live on the bridge, so a rename also shows up in the Hue app. */
  async renameDevice(id, name) {
    await this.#api(`/lights/${encodeURIComponent(id)}`, 'PUT', { name });
  }

  async renameGroup(id, name) {
    await this.#api(`/groups/${encodeURIComponent(id)}`, 'PUT', { name });
  }

  get #pairing() {
    return this.#store.get(STORE_KEY) ?? {};
  }

  async #discover() {
    let bridges = [];
    try {
      // Philips' own service, at an address no request can choose, so it may send us on.
      bridges = await this.#requestJson(this.#discoveryUrl, { redirect: 'follow' });
    } catch (err) {
      this.#log.warn('Bridge discovery failed', { error: err.message });
    }
    const ip = Array.isArray(bridges) ? bridges[0]?.internalipaddress : undefined;
    if (!ip) {
      throw new DeviceError("Couldn't find a bridge automatically. Enter its IP address and try again");
    }
    this.#log.info('Discovered bridge', { ip });
    return ip;
  }

  /** Calls the paired bridge's API and turns bridge-reported errors into exceptions. */
  async #api(path, method = 'GET', body) {
    const { ip, username } = this.#pairing;
    if (!ip || !username) throw new DeviceError('The Hue bridge is not paired yet');

    const data = await this.#requestJson(`http://${ip}/api/${encodeURIComponent(username)}${path}`, {
      method,
      body: body && JSON.stringify(body),
      unreachable: `Couldn't reach the Hue bridge at ${ip}`,
    });
    // The bridge answers 200 with a list of per-field results; none succeeding means the command failed.
    if (Array.isArray(data) && data.length > 0 && !data.some((item) => item?.success)) {
      throw new DeviceError(`The bridge refused: ${errorText(data[0]?.error) ?? 'no reason given'}`);
    }
    return data;
  }

  async #requestJson(url, { unreachable = 'Request failed', ...options }) {
    try {
      const response = await this.#fetch(url, {
        // A bridge never redirects. Following one would let whatever answers at a pairing
        // address send this server's requests to any URL it can reach.
        redirect: 'error',
        ...options,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      return await response.json();
    } catch (err) {
      const reason = err.name === 'TimeoutError' ? 'no response in time' : 'connection failed';
      throw new DeviceError(`${unreachable} (${reason})`, { cause: err });
    }
  }
}

/** Whether the key in a pairing reply is text that can be saved and can name one folder in a URL. */
function isUsableKey(key) {
  if (typeof key !== 'string' || !key.isWellFormed()) return false;
  return key.length > 0 && key.length <= MAX_KEY_CHARS && !DOT_SEGMENTS.includes(key);
}

/** The explanation a device gave for an error, cut to a length fit to show and to log, if it gave one. */
function errorText(error) {
  const text = error?.description;
  return typeof text === 'string' && text ? text.match(START_OF_TEXT)[0] : undefined;
}
