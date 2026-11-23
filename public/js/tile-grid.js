import { h, keyOf, reconcile } from './dom.js';
import { LightTile } from './light-tile.js';

/** A grid of light tiles that stays in step with a list of devices. */
export class TileGrid {
  element = h('div', { class: 'tiles' });
  #tiles = new Map();
  #holdMs;
  #onDeviceChange;

  /**
   * @param {object} options
   * @param {number} options.holdMs
   * @param {(device: object, change: object) => void} options.onDeviceChange
   */
  constructor({ holdMs, onDeviceChange }) {
    this.#holdMs = holdMs;
    this.#onDeviceChange = onDeviceChange;
  }

  /** @returns {LightTile[]} */
  get tiles() {
    return [...this.#tiles.values()];
  }

  update(devices) {
    reconcile(this.element, this.#tiles, devices, {
      keyOf,
      create: (device) =>
        new LightTile(device, {
          holdMs: this.#holdMs,
          onChange: (change) => this.#onDeviceChange(device, change),
        }),
      update: (tile, device) => tile.update(device),
    });
  }

  release() {
    for (const tile of this.tiles) tile.release();
  }
}
