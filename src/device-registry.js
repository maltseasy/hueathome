import { EventEmitter } from 'node:events';
import { foldChange, withLoop } from './change.js';
import { tidyName } from './documents.js';
import { NotFoundError } from './errors.js';

/** The stored fields of a device; `state` and `reachable` live in memory only. */
const STORED = ['id', 'name', 'kind', 'integration', 'nativeId', 'address', 'parent', 'capabilities'];
/** Until a driver says otherwise, the server steps every transition itself. */
const NO_FADES = { color: false, gradient: false };

/**
 * Every device the server knows, kept in home.json, with what its integration last said about it.
 * A sighting is matched to a stored device by (integration, native id), then by hardware address,
 * so a device keeps its id, name and rooms when its native id or its integration changes.
 * Emits 'change' with `{type: 'devices', id}` when what a client is served changes, and 'reported'
 * with a device id when its integration has said something about it (not when a command was folded in).
 */
export class DeviceRegistry extends EventEmitter {
  #store;
  #newId;
  #log;
  #integrationOk;
  /** Device id -> {state, reachable, listed, fades, loop}. `loop` is the animator's, not the driver's. */
  #live = new Map();
  /** Device id -> the JSON last announced, so a report that changes nothing is not passed on. */
  #announced = new Map();
  /** Sightings that match a device another integration still reaches; looked at again later. */
  #waiting = new Map();

  /**
   * @param {object} deps
   * @param {import('./store.js').Store} deps.store
   * @param {() => string} deps.newId
   * @param {import('./logger.js').Logger} deps.logger
   * @param {(integration: string) => boolean} deps.integrationOk while false, its devices read unreachable
   */
  constructor({ store, newId, logger, integrationOk }) {
    super();
    this.#store = store;
    this.#newId = newId;
    this.#log = logger;
    this.#integrationOk = integrationOk;
  }

  /** Devices as a client is served them. */
  list() {
    return this.#store.devices.map((stored) => this.#serve(stored));
  }

  get(id) {
    const stored = this.stored(id);
    return stored && this.#serve(stored);
  }

  /** The stored document, native id and address included. */
  stored(id) {
    return this.#store.devices.find((d) => d.id === id);
  }

  need(id) {
    const stored = this.stored(id);
    if (!stored) throw new NotFoundError(`There is no device "${id}"`);
    return stored;
  }

  /** Whether the integration listed the device in its last report. */
  listed(id) {
    return Boolean(this.#live.get(id)?.listed);
  }

  /** @param {import('./drivers/driver.js').DriverDevice} sighting */
  sighted(integration, sighting) {
    const devices = this.#store.devices;
    const byAddress = (d) => sighting.address && d.address === sighting.address;
    let stored =
      devices.find((d) => d.integration === integration && d.nativeId === sighting.nativeId) ??
      devices.find((d) => d.integration === integration && byAddress(d));
    const elsewhere = !stored && devices.find((d) => d.integration !== integration && byAddress(d));
    const key = `${integration}\0${sighting.nativeId}`;
    if (elsewhere) {
      // A bulb is on one network at a time, and a bridge goes on listing a bulb that has left.
      if (!sighting.reachable || this.get(elsewhere.id).reachable) {
        this.#waiting.set(key, { integration, sighting });
        return;
      }
      this.#log.info('Device moved to another integration', {
        device: elsewhere.id,
        from: elsewhere.integration,
        to: integration,
      });
      stored = elsewhere;
    }
    this.#waiting.delete(key);
    const parent = sighting.parent
      ? (devices.find((d) => d.integration === integration && d.nativeId === sighting.parent)?.id ?? null)
      : null;
    const id = stored?.id ?? this.#newId();
    if (!stored) this.#log.info('Found device', { device: id, integration, name: sighting.name });
    this.#save({
      id,
      name: stored?.name ?? tidyName(sighting.name, `Light ${sighting.nativeId}`),
      kind: sighting.kind,
      integration,
      nativeId: sighting.nativeId,
      address: sighting.address ?? null,
      parent,
      capabilities: sighting.capabilities,
    });
    Object.assign(this.#liveOf(id), {
      state: sighting.state,
      reachable: sighting.reachable,
      listed: true,
      fades: sighting.fades ?? NO_FADES,
    });
    this.announce(id);
    this.emit('reported', id);
  }

  gone(integration, nativeId) {
    this.#waiting.delete(`${integration}\0${nativeId}`);
    const stored = this.#store.devices.find((d) => d.integration === integration && d.nativeId === nativeId);
    if (!stored) return;
    this.#liveOf(stored.id).listed = false;
    this.announce(stored.id);
    this.emit('reported', stored.id);
  }

  /** Whether the lamp itself runs a transition of colour, and of a gradient. */
  fades(id) {
    return this.#live.get(id)?.fades ?? NO_FADES;
  }

  /** Records the loop the animator runs on a device, which its state then shows. */
  setLoop(id, loop) {
    this.#liveOf(id).loop = loop;
    this.announce(id);
  }

  /** Folds an accepted Change into the device's state. */
  fold(id, change) {
    const live = this.#liveOf(id);
    live.state = foldChange(live.state, change);
    this.announce(id);
  }

  /** @param {string} name already valid */
  rename(id, name) {
    this.#save({ ...this.need(id), name });
    this.#log.info('Renamed device', { device: id, name });
    this.announce(id);
  }

  /**
   * Forgets a device and its parts.
   * @returns {string[]} the ids forgotten
   */
  forget(id) {
    const gone = [id, ...this.#store.devices.filter((d) => d.parent === id).map((d) => d.id)];
    this.#store.devices = this.#store.devices.filter((d) => !gone.includes(d.id));
    for (const goneId of gone) {
      this.#live.delete(goneId);
      this.announce(goneId);
    }
    return gone;
  }

  /** Tells listeners about a device if what a client is served has changed (or it is gone). */
  announce(id) {
    const before = this.#announced.get(id);
    const stored = this.stored(id);
    const served = stored && this.#serve(stored);
    const json = served ? JSON.stringify(served) : undefined;
    if (before === json) return;
    if (json === undefined) this.#announced.delete(id);
    else this.#announced.set(id, json);
    this.emit('change', { type: 'devices', id });
    // A device another integration was waiting to take over may be free now.
    if (before && JSON.parse(before).reachable && !served?.reachable) this.#retryWaiting();
  }

  #serve(stored) {
    const live = this.#live.get(stored.id);
    const capabilities = withLoop(stored.capabilities);
    const state = live?.state ?? {};
    return {
      id: stored.id,
      name: stored.name,
      kind: stored.kind,
      integration: stored.integration,
      parent: stored.parent ?? null,
      reachable: Boolean(this.#integrationOk(stored.integration) && live?.listed && live.reachable),
      capabilities,
      // Until the first report there is no state at all, loop included.
      state:
        capabilities.loop && Object.keys(state).length > 0 ? { ...state, loop: live.loop ?? null } : state,
    };
  }

  #liveOf(id) {
    if (!this.#live.has(id)) {
      this.#live.set(id, { state: {}, reachable: false, listed: false, fades: NO_FADES, loop: null });
    }
    return this.#live.get(id);
  }

  #save(device) {
    const devices = this.#store.devices;
    const at = devices.findIndex((d) => d.id === device.id);
    const next = Object.fromEntries(STORED.map((key) => [key, device[key] ?? null]));
    if (at !== -1 && JSON.stringify(devices[at]) === JSON.stringify(next)) return;
    this.#store.devices = at === -1 ? [...devices, next] : devices.with(at, next);
  }

  #retryWaiting() {
    for (const { integration, sighting } of [...this.#waiting.values()]) this.sighted(integration, sighting);
  }
}
