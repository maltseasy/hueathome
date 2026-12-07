import { automationUsing, checkAutomationInput, parseAutomation } from './automation.js';
import {
  checkGroupInput,
  checkSceneInput,
  parseDevicePatch,
  parseGroup,
  parseScene,
  tidyName,
} from './documents.js';
import { ConflictError, NotFoundError } from './errors.js';
import { ALL, captureStates, forgetDevices, groupMembers } from './scenes.js';
import { COLLECTIONS } from './store.js';

/** Every collection a client can read. */
export const SERVED = ['devices', 'groups', 'scenes', 'automations', 'people', 'integrations'];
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
 * lights from other rooms, a deleted device leaving its groups and scenes, a deleted group taking
 * its scenes, a scene captured from the lights, the bridge's rooms imported once, a delete refused
 * while an automation uses the thing. People are listed (empty) but cannot be saved until their
 * phase lands.
 */
export class Collections {
  #store;
  #hub;
  #newId;
  #log;
  #home;
  #automations;

  /**
   * @param {object} deps
   * @param {import('./store.js').Store} deps.store
   * @param {import('./device-hub.js').DeviceHub} deps.hub
   * @param {() => string} deps.newId
   * @param {import('./logger.js').Logger} deps.logger
   * @param {import('./home-settings.js').HomeSettings} deps.home
   * @param {object} deps.automations
   * @param {(automation: object) => object} deps.automations.serve adds lastRunAt and nextRunAt
   * @param {(body: object) => object[]} deps.automations.parseActions the engine's
   * @param {() => number} deps.automations.now
   */
  constructor({ store, hub, newId, logger, home, automations }) {
    this.#store = store;
    this.#hub = hub;
    this.#newId = newId;
    this.#log = logger;
    this.#home = home;
    this.#automations = automations;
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
    return this.#home.get();
  }

  updateHome(input) {
    return this.#home.update(input);
  }

  list(collection) {
    if (collection === 'devices') return this.#hub.devices();
    if (collection === 'integrations') return this.#hub.integrations();
    if (collection === 'automations') return this.#store.list(collection).map(this.#automations.serve);
    if (COLLECTIONS.includes(collection)) return this.#store.list(collection);
    throw new NotFoundError('Not found');
  }

  get(collection, id) {
    const doc = this.#find(collection, id);
    if (!doc) throw this.#missing(collection, id);
    return doc;
  }

  create(collection, input) {
    if (collection === 'automations') {
      checkAutomationInput(input);
      const automation = this.#saveAutomation({ ...input, id: this.#newId() }, true);
      this.#log.info('Created automation', { automation: automation.id, name: automation.name });
      return automation;
    }
    if (collection === 'scenes') {
      checkSceneInput(input);
      const scene = this.#saveScene({ ...input, id: this.#newId() });
      this.#log.info('Created scene', { scene: scene.id, name: scene.name, group: scene.groupId });
      return scene;
    }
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
    if (collection === 'scenes') {
      const scene = this.get('scenes', id);
      checkSceneInput(input);
      const saved = this.#saveScene({ ...scene, ...input }, scene.states);
      this.#log.info('Changed scene', { scene: id, fields: Object.keys(input).join(',') });
      return saved;
    }
    if (collection === 'automations') {
      this.get('automations', id);
      checkAutomationInput(input);
      const stored = this.#store.get('automations', id);
      const saved = this.#saveAutomation({ ...stored, ...input }, 'when' in input);
      this.#log.info('Changed automation', { automation: id, fields: Object.keys(input).join(',') });
      return saved;
    }
    if (collection !== 'groups') throw this.#missing(collection, id);
    const group = this.get('groups', id);
    checkGroupInput(input);
    const saved = this.#saveGroup({ ...group, ...input });
    this.#log.info('Changed group', { group: id, fields: Object.keys(input).join(',') });
    return saved;
  }

  async remove(collection, id) {
    if (collection === 'automations') {
      const automation = this.get('automations', id);
      this.#store.remove('automations', id);
      this.#log.info('Deleted automation', { automation: id, name: automation.name });
      return;
    }
    const user = automationUsing(this.#store, collection, id);
    if (user) {
      throw new ConflictError(
        `The automation "${user.name}" uses this. Change or delete that automation first.`,
      );
    }
    if (collection === 'devices') {
      this.get('devices', id);
      forgetDevices(this.#store, await this.#hub.remove(id));
      return;
    }
    if (collection === 'scenes') {
      const scene = this.get('scenes', id);
      this.#store.remove('scenes', id);
      this.#log.info('Deleted scene', { scene: id, name: scene.name });
      return;
    }
    if (collection !== 'groups') throw this.#missing(collection, id);
    const group = this.get('groups', id);
    for (const scene of this.#store.list('scenes')) {
      if (scene.groupId === id) this.#store.remove('scenes', scene.id);
    }
    this.#store.remove('groups', id);
    this.#log.info('Deleted group', { group: id, name: group.name });
  }

  /**
   * Validates and saves a scene. `"states": null`, or no states on a new scene, captures the group
   * as it is now; a light that does not answer keeps what `previous` held for it.
   */
  #saveScene(doc, previous = {}) {
    const groupExists = (groupId) => groupId === ALL || Boolean(this.#store.get('groups', groupId));
    let states = doc.states;
    if (states === undefined || states === null) {
      const members = groupExists(doc.groupId)
        ? groupMembers(doc.groupId, { store: this.#store, hub: this.#hub })
        : [];
      const partsOf = (id) => this.#hub.devices().filter((device) => device.parent === id);
      states = captureStates(members, partsOf, previous);
    }
    const scene = parseScene({ ...doc, states }, (id) => this.#hub.device(id), groupExists);
    this.#store.put('scenes', scene);
    return scene;
  }

  /** A field set to null in a PATCH is cleared. */
  #saveAutomation(doc, whenChanged) {
    const cleared = Object.fromEntries(Object.entries(doc).filter(([, value]) => value !== null));
    const automation = parseAutomation(cleared, {
      parseActions: this.#automations.parseActions,
      nowMs: this.#automations.now(),
      whenChanged,
    });
    this.#store.put('automations', automation);
    return this.#automations.serve(automation);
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
    if (collection === 'automations') {
      const automation = this.#store.get(collection, id);
      return automation && this.#automations.serve(automation);
    }
    if (COLLECTIONS.includes(collection)) return this.#store.get(collection, id);
    return undefined;
  }

  #missing(collection, id) {
    if (!SINGULAR[collection]) return new NotFoundError('Not found');
    return new NotFoundError(`There is no ${SINGULAR[collection]} "${id}"`);
  }
}
