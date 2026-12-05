import { EventEmitter } from 'node:events';

/** The collections clients read and write as whole documents. Devices are kept apart: see DeviceHub. */
export const COLLECTIONS = ['groups', 'scenes', 'automations', 'people'];

/**
 * Everything the server owns, kept in data/home.json: home settings, devices as last seen, groups and
 * the rest, and `runtime` (what the server has done once and must not do again, like importing rooms).
 * Emits 'change' with `{type, id}` for each served document that changed, so listeners can send it on.
 */
export class Store extends EventEmitter {
  #file;

  /** @param {{file: import('./json-file.js').JsonFile}} deps */
  constructor({ file }) {
    super();
    this.#file = file;
  }

  /** @param {string} collection one of COLLECTIONS */
  list(collection) {
    return this.#file.get(collection) ?? [];
  }

  get(collection, id) {
    return this.list(collection).find((doc) => doc.id === id);
  }

  /** Inserts or replaces a document by its id. */
  put(collection, doc) {
    const docs = this.list(collection);
    const at = docs.findIndex((existing) => existing.id === doc.id);
    this.#file.set(collection, at === -1 ? [...docs, doc] : docs.with(at, doc));
    this.emit('change', { type: collection, id: doc.id });
  }

  remove(collection, id) {
    this.#file.set(
      collection,
      this.list(collection).filter((doc) => doc.id !== id),
    );
    this.emit('change', { type: collection, id });
  }

  /** The writable home settings as stored; HomeSettings adds defaults and computed fields. */
  get home() {
    return this.#file.get('home') ?? {};
  }

  set home(value) {
    this.#file.set('home', value);
    this.emit('change', { type: 'home' });
  }

  /** Devices as stored: what is needed to show and re-link them while their integration is away. */
  get devices() {
    return this.#file.get('devices') ?? [];
  }

  /** Saved without an event: the hub tells listeners about devices, with their live state. */
  set devices(value) {
    this.#file.set('devices', value);
  }

  get runtime() {
    return this.#file.get('runtime') ?? { imported: [] };
  }

  set runtime(value) {
    this.#file.set('runtime', value);
  }

  flush() {
    this.#file.flush();
  }
}
