import { ControlCard, writable } from './control-card.js';
import { h } from './dom.js';
import { EditableName } from './editable-name.js';
import { TileGrid } from './tile-grid.js';

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const BRIGHTNESS = { type: 'number', min: 1, max: 100, unit: '%' };

/**
 * A room or zone: one switch and brightness slider for all its lights. Groups have no state of
 * their own: the switch is on when any member is on, and the slider shows the mean brightness of
 * the members that are on. Rooms also show a tile for each light; zones are controls only (their
 * lights already appear under their rooms).
 */
export class RoomPanel extends ControlCard {
  #members = [];
  #name;
  #status = h('p', { class: 'room-status' });
  #grid = null;

  /**
   * @param {object} group a Group document
   * @param {object} options
   * @param {number} options.holdMs
   * @param {(change: object) => void} options.onChange the person changed the whole group
   * @param {(device: object, change: object) => void} options.onDeviceChange the person changed one light
   * @param {(name: string) => void} options.onRename the person renamed the group
   * @param {(device: object, name: string) => void} options.onDeviceRename the person renamed one light
   */
  constructor(group, { holdMs, onChange, onDeviceChange, onRename, onDeviceRename }) {
    super({
      // Always built, and hidden while no member can dim, so a light joining later needs no rebuild.
      capabilities: { brightness: BRIGHTNESS },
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
      this.sliders.brightness,
    ]);

    if (group.type === 'room') {
      this.#grid = new TileGrid({
        holdMs,
        onDeviceChange: (device, change) => {
          onDeviceChange(device, change);
          this.#syncFromMembers();
          this.paint();
        },
        onDeviceRename,
      });
      this.element.append(this.#grid.element);
    }
  }

  /**
   * @param {object} group
   * @param {object[]} members its member devices the page has, in display order
   * @param {(id: string) => object[]} partsOf
   */
  update(group, members, partsOf) {
    this.#members = members;
    this.#name.update(group.name);
    this.setLabels(this.#name.value);
    this.#grid?.update(members, partsOf);
    this.sliders.brightness.hidden = !members.some((device) => writable(device.capabilities.brightness));
    this.setDisabled(!members.some((device) => device.reachable));
    this.#syncFromMembers();
    this.paint();
  }

  /** @returns {import('./light-tile.js').LightTile[]} */
  get tiles() {
    return this.#grid?.tiles ?? [];
  }

  /** Re-reads the switch and slider from the tiles, after something else changed them. */
  refresh() {
    this.#syncFromMembers();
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

  /** Brightness of each member that is lit. A room follows its tiles, so it shows what was just touched. */
  #lit() {
    if (this.#grid) return this.#grid.tiles.filter((tile) => tile.isLit).map((tile) => tile.brightness);
    return this.#members
      .filter((device) => device.reachable && device.state.on)
      .map((device) => device.state.brightness);
  }

  #syncFromMembers() {
    const lit = this.#lit();
    this.inputs.on.sync(lit.length > 0);
    // With nothing lit, the mean of every member's last brightness: what switching the room on brings back.
    const source = lit.length > 0 ? lit : this.#members.map((device) => device.state.brightness);
    const levels = source.filter((level) => typeof level === 'number');
    if (levels.length > 0) {
      this.inputs.brightness.sync(Math.round(levels.reduce((sum, level) => sum + level, 0) / levels.length));
    }
  }

  #statusText() {
    const total = this.#members.length;
    if (!this.#grid) return `${this.isOn ? 'On' : 'Off'} · ${plural(total, 'light')}`;
    if (total === 0) return 'No lights';
    const lit = this.#lit().length;
    if (lit === 0) return 'All off';
    return lit === total ? `All ${total} on` : `${lit} of ${total} on`;
  }

  /**
   * A group command reaches every reachable light when it names `on`, and only the lights that are
   * on otherwise (the server skips the rest), so show exactly that on the tiles straight away.
   */
  #showOnTiles(change) {
    for (const tile of this.#grid?.tiles ?? []) {
      if (tile.reachable && ('on' in change || tile.isOn)) tile.applyChange(change);
    }
    this.paint();
  }
}
