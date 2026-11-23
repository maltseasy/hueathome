import { ControlCard } from './control-card.js';
import { h } from './dom.js';
import { TileGrid } from './tile-grid.js';

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/**
 * A room or zone: one switch and brightness slider for all its lights. Rooms
 * also show a tile for each light; zones are controls only (their lights
 * already appear under their rooms).
 */
export class RoomPanel extends ControlCard {
  #group;
  #name = h('h2', { class: 'room-name' });
  #status = h('p', { class: 'room-status' });
  #grid = null;

  /**
   * @param {object} group see Group in src/drivers/driver.js
   * @param {object[]} devices the group's member devices
   * @param {object} options
   * @param {number} options.holdMs
   * @param {(change: object) => void} options.onChange the person changed the whole group
   * @param {(device: object, change: object) => void} options.onDeviceChange the person changed one light
   */
  constructor(group, devices, { holdMs, onChange, onDeviceChange }) {
    super({
      capabilities: group.capabilities.filter((capability) => capability === 'brightness'),
      holdMs,
      onChange: (change) => {
        this.#showOnTiles(change);
        onChange(change);
      },
    });

    this.element = h('section', { class: 'room' }, [
      h('header', { class: 'room-head' }, [
        h('div', { class: 'room-text' }, [this.#name, this.#status]),
        this.switchElement(),
      ]),
    ]);
    if (this.inputs.brightness) this.element.append(this.inputs.brightness.element);

    if (group.type === 'room') {
      this.#grid = new TileGrid({
        holdMs,
        onDeviceChange: (device, change) => {
          onDeviceChange(device, change);
          // The room counts as on while any of its lights is.
          this.inputs.on.force(this.#grid.tiles.some((tile) => tile.isLit));
          this.paint();
        },
      });
      this.element.append(this.#grid.element);
    }
    this.update(group, devices);
  }

  update(group, devices) {
    this.#group = group;
    this.#name.textContent = group.name;
    this.#name.title = group.name;
    this.setLabels(group.name);
    this.syncInputs(group);
    this.#grid?.update(devices);
    this.paint();
  }

  release() {
    super.release();
    this.#grid?.release();
  }

  paint() {
    this.element.classList.toggle('is-on', this.isOn);
    this.#status.textContent = this.#statusText();
  }

  #statusText() {
    const total = this.#group.deviceIds.length;
    if (!this.#grid) return `${this.isOn ? 'On' : 'Off'} · ${plural(total, 'light')}`;
    const lit = this.#grid.tiles.filter((tile) => tile.isLit).length;
    if (lit === 0) return total === 0 ? 'No lights' : 'All off';
    return lit === total ? `All ${total} on` : `${lit} of ${total} on`;
  }

  /** A group command affects every light in it, so show that on the tiles straight away. */
  #showOnTiles(change) {
    for (const tile of this.#grid?.tiles ?? []) {
      if (tile.reachable) tile.applyChange(change);
    }
    this.paint();
  }
}
