import { DeviceError } from '../../errors.js';
import { Pacer } from '../pacer.js';
import { describeLight, fitsGroup, groupBody, groups, lightBody, wholeBridge } from './hue-map.js';

/** Signify: about ten light commands a second, and one room command a second, keep a bridge happy. */
const LIGHT_GAP_MS = 100;
const ROOM_GAP_MS = 1000;
export const NOT_LISTED = 'The Hue bridge no longer lists this light';

/**
 * Sends Changes to a Hue bridge over v2, through two pacers: one for lights, one for bridge rooms.
 * Every light written to is marked in the cache, so an older full read cannot undo the command.
 */
export class HueWriter {
  #bridge;
  #cache;
  #lights;
  #rooms;

  /**
   * @param {object} deps
   * @param {import('./bridge-connection.js').BridgeConnection} deps.bridge
   * @param {import('./hue-cache.js').HueCache} deps.cache
   * @param {import('../../clock.js').systemClock} deps.clock
   */
  constructor({ bridge, cache, clock }) {
    this.#bridge = bridge;
    this.#cache = cache;
    const send = (type) => (id, change) => {
      const body = type === 'light' ? lightBody(change, cache.resources.get(id) ?? {}) : groupBody(change);
      return this.#bridge.v2(`/${type}/${encodeURIComponent(id)}`, 'PUT', body);
    };
    this.#lights = new Pacer({ gapMs: LIGHT_GAP_MS, clock, send: send('light') });
    this.#rooms = new Pacer({ gapMs: ROOM_GAP_MS, clock, send: send('grouped_light') });
  }

  get busy() {
    return this.#lights.busy || this.#rooms.busy;
  }

  /** Fails whatever still waits to be sent. */
  clear(error) {
    this.#lights.clear(error);
    this.#rooms.clear(error);
  }

  /**
   * One grouped_light command when the lights are all the reachable lights of a bridge room, zone
   * or the whole bridge and the Change is one a room can take; otherwise light by light.
   * @returns {Promise<Array<{nativeId: string, error: Error}>>} failures only
   */
  async set(nativeIds, change) {
    const group = fitsGroup(change) && nativeIds.length > 1 && this.#groupFor(nativeIds);
    if (group) {
      for (const id of nativeIds) this.#cache.touch(id);
      try {
        await this.#rooms.enqueue(group, change);
        return [];
      } catch (error) {
        return nativeIds.map((nativeId) => ({ nativeId, error }));
      }
    }
    const failures = [];
    await Promise.all(
      nativeIds.map(async (nativeId) => {
        try {
          // Ids come from the stored device; only a light the bridge lists is put in a path.
          if (this.#cache.resources.get(nativeId)?.type !== 'light') throw new DeviceError(NOT_LISTED);
          this.#cache.touch(nativeId);
          await this.#lights.enqueue(nativeId, change);
        } catch (error) {
          failures.push({ nativeId, error });
        }
      }),
    );
    return failures;
  }

  /** The grouped_light whose reachable lights are exactly these, if there is one. */
  #groupFor(nativeIds) {
    const resources = this.#cache.resources;
    const wanted = new Set(nativeIds);
    const reachable = (id) => describeLight(resources.get(id), resources).reachable;
    const candidates = [...groups(resources), wholeBridge(resources)];
    const match = candidates.find(({ nativeIds: members, groupedLight }) => {
      const answering = members.filter(reachable);
      return groupedLight && answering.length === wanted.size && answering.every((id) => wanted.has(id));
    });
    return match?.groupedLight;
  }
}
