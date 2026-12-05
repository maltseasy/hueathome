import { checkGroupInput, parseDevicePatch, parseGroup, parseHomePatch, tidyName } from './documents.js';
import { NotFoundError } from './errors.js';
import { COLLECTIONS } from './store.js';

/** Every collection a client can read. */
export const SERVED = ['devices', 'groups', 'scenes', 'automations', 'people', 'integrations'];
/** Until a person sets one, the home is assumed to leave the house empty for three minutes. */
const DEFAULT_AWAY_DELAY_MS = 180_000;
const SINGULAR = {
  devices: 'device',
  groups: 'group',
  scenes: 'scene',
  automations: 'automation',
  people: 'person',
  integrations: 'integration',
};

/**
 * What reading, saving or deleting a document means, including what it also does: a room taking its
 * lights from other rooms, a deleted device leaving its groups, the bridge's rooms imported once.
 * Scenes, automations and people are listed (empty) but cannot be saved until their phase lands.
 */
export class Collections {
  #store;
  #hub;
  #newId;
  #log;
  #about;

  /**
   * @param {object} deps
   * @param {import('./store.js').Store} deps.store
   * @param {import('./device-hub.js').DeviceHub} deps.hub
   * @param {() => string} deps.newId
   * @param {import('./logger.js').Logger} deps.logger
   * @param {{version: string, tailnetUrl: string | null, timeZone: string}} deps.about what home reports
   *   that is not stored, and the Mac's own time zone
   */
  constructor({ store, hub, newId, logger, about }) {
    this.#store = store;
    this.#hub = hub;
    this.#newId = newId;
    this.#log = logger;
    this.#about = about;
  }

  /** Everything a client needs, as the first event of the stream and GET /state send it. */
  snapshot() {
    const snapshot = { home: this.home() };
    for (const collection of SERVED) snapshot[collection] = this.list(collection);
    return snapshot;
  }

  /** The document a change event carries: null when it is gone. */
  document(type, id) {
    if (type === 'home') return this.home();
    return this.#find(type, id) ?? null;
  }

  home() {
    const stored = this.#store.home;
    return {
      latitude: stored.latitude ?? null,
      longitude: stored.longitude ?? null,
      timeZone: stored.timeZone ?? this.#about.timeZone,
      awayDelayMs: stored.awayDelayMs ?? DEFAULT_AWAY_DELAY_MS,
      // Nothing reports presence or works out sun times yet.
      occupied: null,
      sunriseAt: null,
      sunsetAt: null,
      tailnetUrl: this.#about.tailnetUrl,
      version: this.#about.version,
    };
  }

  updateHome(input) {
    this.#store.home = parseHomePatch(this.#store.home, input);
    this.#log.info('Changed home settings', { fields: Object.keys(input).join(',') });
    return this.home();
  }

  list(collection) {
    if (collection === 'devices') return this.#hub.devices();
    if (collection === 'integrations') return this.#hub.integrations();
    if (COLLECTIONS.includes(collection)) return this.#store.list(collection);
    throw new NotFoundError('Not found');
  }

  get(collection, id) {
    const doc = this.#find(collection, id);
    if (!doc) throw this.#missing(collection, id);
    return doc;
  }

  create(collection, input) {
    if (collection !== 'groups') throw new NotFoundError(`${collection} cannot be created here`);
    checkGroupInput(input);
    const group = this.#saveGroup({ ...input, id: this.#newId() });
    this.#log.info('Created group', { group: group.id, name: group.name, type: group.type });
    return group;
  }

  update(collection, id, input) {
    if (collection === 'devices') {
      this.get('devices', id);
      this.#hub.rename(id, parseDevicePatch(input).name);
      return this.#hub.device(id);
    }
    if (collection !== 'groups') throw this.#missing(collection, id);
    const group = this.get('groups', id);
    checkGroupInput(input);
    const saved = this.#saveGroup({ ...group, ...input });
    this.#log.info('Changed group', { group: id, fields: Object.keys(input).join(',') });
    return saved;
  }

  async remove(collection, id) {
    if (collection === 'devices') {
      this.get('devices', id);
      const gone = await this.#hub.remove(id);
      for (const group of this.#store.list('groups')) {
        if (group.deviceIds.some((member) => gone.includes(member))) {
          this.#store.put('groups', {
            ...group,
            deviceIds: group.deviceIds.filter((m) => !gone.includes(m)),
          });
        }
      }
      return;
    }
    if (collection !== 'groups') throw this.#missing(collection, id);
    const group = this.get('groups', id);
    this.#store.remove('groups', id);
    this.#log.info('Deleted group', { group: id, name: group.name });
  }

  /** Copies an integration's own rooms and zones in, the first time it reports. Never again after. */
  importRooms(integration) {
    const runtime = this.#store.runtime;
    if (runtime.imported?.includes(integration)) return;
    const rooms = this.#hub.rooms(integration);
    for (const room of rooms) {
      this.#saveGroup({
        id: this.#newId(),
        name: tidyName(room.name, room.type === 'room' ? 'Room' : 'Zone'),
        type: room.type,
        deviceIds: room.deviceIds,
      });
    }
    this.#store.runtime = { ...runtime, imported: [...(runtime.imported ?? []), integration] };
    this.#log.info('Imported rooms', { integration, groups: rooms.length });
  }

  /** Validates and saves a group; a room takes its devices out of every other room. */
  #saveGroup(doc) {
    const group = parseGroup(doc, (deviceId) => this.#hub.device(deviceId));
    if (group.type === 'room') {
      for (const other of this.#store.list('groups')) {
        if (other.id === group.id || other.type !== 'room') continue;
        const kept = other.deviceIds.filter((member) => !group.deviceIds.includes(member));
        if (kept.length !== other.deviceIds.length) this.#store.put('groups', { ...other, deviceIds: kept });
      }
    }
    this.#store.put('groups', group);
    return group;
  }

  #find(collection, id) {
    if (collection === 'devices') return this.#hub.device(id);
    if (collection === 'integrations') return this.#hub.integration(id);
    if (COLLECTIONS.includes(collection)) return this.#store.get(collection, id);
    return undefined;
  }

  #missing(collection, id) {
    if (!SINGULAR[collection]) return new NotFoundError('Not found');
    return new NotFoundError(`There is no ${SINGULAR[collection]} "${id}"`);
  }
}
