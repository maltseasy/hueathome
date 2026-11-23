import { ControlCard } from './control-card.js';
import { h } from './dom.js';
import { EditableName } from './editable-name.js';
import { TileGrid } from './tile-grid.js';

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/**
 * A room or zone: one switch and brightness slider for all its lights. Rooms
 * also show a tile for each light; zones are controls only (their lights
 * already appear under their rooms).
 */
export class RoomPanel extends ControlCard {
  #group;
  #name;
  #status = h('p', { class: 'room-status' });
  #grid = null;

  /**
   * @param {object} group see Group in src/drivers/driver.js
   * @param {object[]} devices the group's member devices
   * @param {object} options
   * @param {number} options.holdMs
   * @param {(change: object) => void} options.onChange the person changed the whole group
   * @param {(device: object, change: object) => void} options.onDeviceChange the person changed one light
   * @param {(name: string) => void} options.onRename the person renamed the group
   * @param {(device: object, name: string) => void} options.onDeviceRename the person renamed one light
   */
  constructor(group, devices, { holdMs, onChange, onDeviceChange, onRename, onDeviceRename }) {
    super({
      capabilities: group.capabilities.filter((capability) => capability === 'brightness'),
      holdMs,
      onChange: (change) => {
        this.#showOnTiles(change);
        onChange(change);
      },
    });
    this.#name = new EditableName({ tag: 'h2', className: 'room-name', holdMs, onRename });

    this.element = h('section', { class: 'room' }, [
      h('header', { class: 'room-head' }, [
        h('div', { class: 'room-text' }, [this.#name.element, this.#status]),
        this.switchElement(),
      ]),
    ]);
    if (this.sliders.brightness) this.element.append(this.sliders.brightness);

    if (group.type === 'room') {
      this.#grid = new TileGrid({
        holdMs,
        onDeviceChange: (device, change) => {
          onDeviceChange(device, change);
          // The room counts as on while any of its lights is.
          this.inputs.on.force(this.#grid.tiles.some((tile) => tile.isLit));
          this.paint();
        },
        onDeviceRename,
      });
      this.element.append(this.#grid.element);
    }
    this.update(group, devices);
  }

  update(group, devices) {
    this.#group = group;
    this.#name.update(group.name);
    this.setLabels(this.#name.value);
    this.syncInputs(group);
    this.#grid?.update(devices);
    this.paint();
  }

  release() {
    super.release();
    this.#name.release();
    this.#grid?.release();
  }

  /** Switches renaming on or off for the group and its tiles. */
  setEditing(editing) {
    this.#name.setEditable(editing);
    this.#grid?.setEditing(editing);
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
