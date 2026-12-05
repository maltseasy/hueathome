import { ColorRow } from './color-row.js';
import { ColorWheel } from './color-wheel.js';
import { buildControl, field, writable } from './controls.js';
import { h } from './dom.js';

/** Used when a light showing white gets its first gradient: both stops start as what it shows. */
const FALLBACK_COLOR = '#ffffff';

/**
 * The colour part of a light sheet: Colour and White tabs (when the target has both), the wheel
 * with its presets, the white temperature slider, and, for a gradient lamp, a row of stops. The
 * selected stop is what the wheel edits; "All" makes the whole lamp one colour.
 */
export class ColorPanel {
  #onChange;
  #holdMs;
  #model = null;
  #tabs;
  #tabButtons;
  #panes;
  #wheel;
  #wheelField;
  #white = null;
  #stops = null;
  #add;
  #remove;
  #stopColors = [];
  #stopsHeldUntil = 0;
  #gradient;

  /**
   * @param {object} options
   * @param {object} options.capabilities descriptors of everything this panel may edit
   * @param {number} options.holdMs
   * @param {(change: object) => void} options.onChange
   * @param {string} options.spokenName
   */
  constructor({ capabilities, holdMs, onChange, spokenName }) {
    this.#onChange = onChange;
    this.#holdMs = holdMs;
    this.#gradient = writable(capabilities.gradient) ? capabilities.gradient : null;
    this.#wheel = new ColorWheel({
      holdMs,
      onPick: (hex) => this.#picked(hex),
      label: `${spokenName} colour`,
    });
    this.#wheelField = field('', capabilities.color, this.#wheel.element);
    const colour = h('div', { class: 'tab-pane', id: 'sheet-colour', attrs: { role: 'tabpanel' } });
    const white = h('div', { class: 'tab-pane', id: 'sheet-white', attrs: { role: 'tabpanel' } });
    this.#panes = { colour, white };

    if (this.#gradient) colour.append(this.#buildStops());
    colour.append(this.#wheelField);
    if (writable(capabilities.kelvin)) {
      this.#white = buildControl('kelvin', capabilities.kelvin, { holdMs, onChange, spokenName });
      white.append(this.#white.element);
    }
    this.#tabButtons = {
      colour: this.#tab('colour', 'Colour'),
      white: this.#tab('white', 'White'),
    };
    this.#tabs = h('div', { class: 'tabs', attrs: { role: 'tablist', 'aria-label': 'Colour or white' } }, [
      this.#tabButtons.colour,
      this.#tabButtons.white,
    ]);
    this.element = h('div', { class: 'color-panel' }, [this.#tabs, colour, white]);
  }

  /** Shows what `model` has, on the tab that matches what it shows now, with nothing held. */
  reset(model) {
    this.#model = model;
    const caps = model.capabilities;
    const colour = writable(caps.color);
    const white = Boolean(this.#white) && writable(caps.kelvin);
    this.element.hidden = !colour && !white;
    this.#tabs.hidden = !(colour && white);
    // A room has no gradient of its own to show, so its stops are edited light by light.
    const stops = this.#stops?.element.closest('.sheet-field');
    if (stops) stops.hidden = model.kind !== 'device' || !writable(caps.gradient);
    this.#show(white && (!colour || (model.state.kelvin ?? null) !== null) ? 'white' : 'colour');
    this.#stopsHeldUntil = 0;
    this.#stops?.select('all');
    this.#wheel.release();
    this.#white?.reset(model.state.kelvin);
    this.sync(model);
  }

  /** Follows the server, except where the person is working. */
  sync(model) {
    this.#model = model;
    if (this.#stops && Date.now() >= this.#stopsHeldUntil)
      this.#stopColors = [...(model.state.gradient ?? [])];
    this.#paintStops();
    this.#wheel.sync(this.#wheelColor());
    this.#white?.sync(model.state.kelvin);
    this.setDisabled(!model.reachable);
  }

  release() {
    this.#stopsHeldUntil = 0;
    this.#wheel.release();
    this.#white?.input.release();
  }

  setDisabled(disabled) {
    this.#wheel.setDisabled(disabled);
    if (this.#white) this.#white.input.element.disabled = disabled;
  }

  #tab(name, label) {
    const button = h('button', {
      type: 'button',
      class: 'tab',
      textContent: label,
      attrs: { role: 'tab', 'aria-controls': `sheet-${name}`, 'aria-selected': 'false' },
    });
    button.addEventListener('click', () => this.#show(name));
    return button;
  }

  #show(name) {
    for (const [each, pane] of Object.entries(this.#panes)) {
      pane.hidden = each !== name;
      this.#tabButtons?.[each].setAttribute('aria-selected', String(each === name));
    }
  }

  #buildStops() {
    this.#add = h('button', {
      type: 'button',
      class: 'chip chip-action',
      textContent: '+',
      attrs: { 'aria-label': 'Add a colour' },
    });
    this.#remove = h('button', {
      type: 'button',
      class: 'chip chip-action',
      textContent: '−',
      attrs: { 'aria-label': 'Remove this colour' },
    });
    this.#add.addEventListener('click', () => this.#addStop());
    this.#remove.addEventListener('click', () => this.#removeStop());
    this.#stops = new ColorRow({
      label: 'Gradient colours',
      onSelect: () => {
        this.#wheel.reset(this.#wheelColor());
        this.#paintStops();
      },
      extra: [this.#add, this.#remove],
    });
    return field('Gradient', this.#gradient, this.#stops.element);
  }

  /** The selected stop's index, or -1 for "All". */
  get #stopIndex() {
    const key = this.#stops?.selected;
    return key && key !== 'all' ? Number(key) : -1;
  }

  #wheelColor() {
    const index = this.#stopIndex;
    return index >= 0 ? this.#stopColors[index] : this.#model?.state.color;
  }

  #paintStops() {
    if (!this.#stops) return;
    const colors = this.#stopColors;
    this.#stops.update([
      {
        key: 'all',
        label: 'All',
        color: colors.length > 1 ? `linear-gradient(90deg, ${colors.join(', ')})` : null,
      },
      ...colors.map((color, index) => ({ key: String(index), label: String(index + 1), color })),
    ]);
    this.#add.disabled = colors.length >= this.#gradient.max;
    this.#remove.hidden = this.#stopIndex < 0 || colors.length <= this.#gradient.min;
  }

  #picked(hex) {
    const index = this.#stopIndex;
    if (index < 0) return this.#onChange({ color: hex });
    this.#stopColors[index] = hex;
    this.#sendStops();
  }

  #addStop() {
    const colors = this.#stopColors;
    if (colors.length === 0) colors.push(this.#model?.state.color ?? FALLBACK_COLOR);
    colors.push(colors.at(-1));
    this.#sendStops();
    this.#stops.select(String(colors.length - 1));
    this.#paintStops();
    this.#wheel.reset(this.#wheelColor());
  }

  #removeStop() {
    const index = this.#stopIndex;
    if (index < 0) return;
    this.#stopColors.splice(index, 1);
    this.#stops.select(String(Math.max(0, index - 1)));
    this.#sendStops();
    this.#wheel.reset(this.#wheelColor());
  }

  #sendStops() {
    this.#stopsHeldUntil = Date.now() + this.#holdMs;
    this.#paintStops();
    this.#onChange({ gradient: [...this.#stopColors] });
  }
}
