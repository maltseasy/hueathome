import { Driver } from '../driver.js';
import { BridgeConnection, certificateFields } from './bridge-connection.js';
import { fromHueState, toHueState } from './hue-state.js';

/** Philips Hue, through the bridge's local HTTP API (v1) on the home network. */
export class HueDriver extends Driver {
  #bridge;
  #log;
  /** Whether the last listing worked, so a bridge that is down or refusing is logged once instead of on every poll. */
  #working = true;

  /**
   * @param {object} deps
   * @param {import('../../config-store.js').ConfigStore} deps.store
   * @param {import('../../logger.js').Logger} deps.logger
   * @param {import('./hue-client.js').HueClient} deps.client
   * @param {typeof fetch} [deps.fetch] only for the discovery lookup
   * @param {string} [deps.discoveryUrl]
   */
  constructor({ store, logger, client, fetch, discoveryUrl }) {
    super({ id: 'hue', name: 'Philips Hue' });
    this.#bridge = new BridgeConnection({ store, logger, client, fetch, discoveryUrl });
    this.#log = logger;
  }

  get actions() {
    return {
      pair: (body) => this.pair(body.ip),
      unpair: () => this.unpair(),
      search: () => this.search(),
    };
  }

  status() {
    const { ip, username } = this.#bridge.pairing;
    return { configured: Boolean(ip && username), ip: ip ?? null };
  }

  /** @param {string} [ip] bridge address; found automatically when blank */
  async pair(ip) {
    await this.#bridge.pair(ip);
    this.#working = true;
    return { ok: true };
  }

  async unpair() {
    this.#bridge.forget();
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
      await this.#bridge.request('/config', 'PUT', { touchlink: true });
    } catch (err) {
      this.#log.warn('Touchlink failed', { error: err.message });
    }
    await this.#bridge.request('/lights', 'POST');
    this.#log.info('Started search for new lights');
    return { ok: true };
  }

  async list() {
    let lights, groups;
    try {
      [lights, groups] = await Promise.all([
        this.#bridge.request('/lights'),
        this.#bridge.request('/groups'),
      ]);
    } catch (err) {
      if (this.#working) {
        this.#log.warn('Bridge requests started failing', { error: err.message, ...certificateFields(err) });
      }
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
    await this.#bridge.request(`/lights/${encodeURIComponent(id)}/state`, 'PUT', toHueState(change));
  }

  async setGroup(id, change) {
    await this.#bridge.request(`/groups/${encodeURIComponent(id)}/action`, 'PUT', toHueState(change));
  }

  /** Names live on the bridge, so a rename also shows up in the Hue app. */
  async renameDevice(id, name) {
    await this.#bridge.request(`/lights/${encodeURIComponent(id)}`, 'PUT', { name });
  }

  async renameGroup(id, name) {
    await this.#bridge.request(`/groups/${encodeURIComponent(id)}`, 'PUT', { name });
  }
}
