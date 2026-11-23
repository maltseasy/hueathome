import { h, keyOf, reconcile } from './dom.js';
import { LightTile } from './light-tile.js';

/** A grid of light tiles that stays in step with a list of devices. */
export class TileGrid {
  element = h('div', { class: 'tiles' });
  #tiles = new Map();
  #holdMs;
  #onDeviceChange;
  #onDeviceRename;
  #editing = false;

  /**
   * @param {object} options
   * @param {number} options.holdMs
   * @param {(device: object, change: object) => void} options.onDeviceChange
   * @param {(device: object, name: string) => void} options.onDeviceRename
   */
  constructor({ holdMs, onDeviceChange, onDeviceRename }) {
    this.#holdMs = holdMs;
    this.#onDeviceChange = onDeviceChange;
    this.#onDeviceRename = onDeviceRename;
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
          onRename: (name) => this.#onDeviceRename(device, name),
        }),
      update: (tile, device) => tile.update(device),
    });
    this.setEditing(this.#editing);
  }

  /** Switches renaming on or off for every tile, including ones added later. */
  setEditing(editing) {
    this.#editing = editing;
    for (const tile of this.tiles) tile.setEditing(editing);
  }

  release() {
    for (const tile of this.tiles) tile.release();
  }
}
