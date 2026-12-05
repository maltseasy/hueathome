import { ControlCard } from './control-card.js';
import { h } from './dom.js';
import { EditableName } from './editable-name.js';

const PRESET_COLORS = [
  ['Red', '#ff5a4d'],
  ['Orange', '#ff9a3c'],
  ['Yellow', '#ffd23c'],
  ['Green', '#5bd66b'],
  ['Cyan', '#3cc8d8'],
  ['Blue', '#4d7cff'],
  ['Purple', '#9b5cff'],
  ['Pink', '#ff5cb8'],
];

// The same two whites the server uses (see kelvinToHex in src/color.js). Keep them in step, or a
// tile changes colour when the server's value replaces the preview.
const MIN_KELVIN = 2000;
const MAX_KELVIN = 6500;
const WARM_WHITE = [255, 171, 94]; // ~2000K
const COOL_WHITE = [223, 234, 255]; // ~6500K
let nextId = 0;

/** Approximate on-screen colour for a white temperature, for instant feedback while dragging. */
function kelvinToCss(kelvin) {
  const t = Math.min(1, Math.max(0, (kelvin - MIN_KELVIN) / (MAX_KELVIN - MIN_KELVIN)));
  const [r, g, b] = WARM_WHITE.map((warm, i) => Math.round(warm + (COOL_WHITE[i] - warm) * t));
  return `rgb(${r} ${g} ${b})`;
}

const capitalise = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * What a light shows, from its state alone: its gradient, else its colour, else (a lamp whose
 * parts differ) its lit parts' colours. Returns one colour for tinting and a fill for the swatch.
 */
function paintOf(state, parts) {
  let colors = state.gradient ?? (state.color ? [state.color] : null);
  if (!colors)
    colors = parts.filter((part) => part.state.on && part.state.color).map((part) => part.state.color);
  if (colors.length === 0) return { tint: null, fill: null };
  const fill = colors.length === 1 ? colors[0] : `linear-gradient(135deg, ${colors.join(', ')})`;
  return { tint: colors[0], fill };
}

/** One light or plug: name, status, power, brightness, and (if it has them) temperature and colour. */
export class LightTile extends ControlCard {
  #device;
  #parts = [];
  #name;
  #status = h('p', { class: 'tile-status' });
  #swatch = h('span', { class: 'swatch', attrs: { 'aria-hidden': 'true' } });
  #moreToggle = null;
  #presetButtons = [];
  /** Colour picked locally that the server has not confirmed yet. */
  #pendingColor = null;

  /**
   * @param {object} device a Device document
   * @param {object} options
   * @param {number} options.holdMs
   * @param {(change: object) => void} options.onChange
   * @param {(name: string) => void} options.onRename
   */
  constructor(device, { holdMs, onChange, onRename }) {
    super({ capabilities: device.capabilities, holdMs, onChange });
    this.#name = new EditableName({ tag: 'h3', className: 'tile-name', holdMs, onRename });
    const head = h('div', { class: 'tile-head' }, [
      this.#swatch,
      h('div', { class: 'tile-text' }, [this.#name.element, this.#status]),
      this.switchElement(),
    ]);
    // The whole top of the tile is a power button: a far bigger target than the switch alone.
    // (The switch handles its own taps; while renaming, a tap here is meant for the name.)
    head.addEventListener('click', (event) => {
      if (this.#name.editable || !this.reachable || event.target.closest('.switch')) return;
      this.commit({ on: !this.isOn });
    });
    this.element = h('article', { class: 'tile' }, [head]);
    this.element.classList.toggle('is-plug', device.kind === 'plug');
    if (this.sliders.brightness) this.element.append(this.sliders.brightness);
    if (this.inputs.kelvin || this.inputs.color) this.#buildMoreControls();
    this.update(device);
  }

  /** `light`, `plug` or `other`. */
  get kind() {
    return this.#device.kind;
  }

  get reachable() {
    return this.#device.reachable;
  }

  /** Whether the light is actually giving light, as far as we know. */
  get isLit() {
    return this.reachable && this.isOn;
  }

  /** The brightness shown, or undefined for a light without one. */
  get brightness() {
    return this.inputs.brightness?.value;
  }

  /** @param {object} device @param {object[]} [parts] the devices whose `parent` is this one */
  update(device, parts = []) {
    this.#device = device;
    this.#parts = parts;
    this.#name.update(device.name);
    this.setLabels(this.#name.value);
    this.syncInputs(device.state);
    this.setDisabled(!device.reachable);
    if (!this.inputs.color?.held && !this.inputs.kelvin?.held) this.#pendingColor = null;
    this.paint();
  }

  applyChange(change) {
    if (change.color) this.#pendingColor = change.color;
    else if (change.kelvin) this.#pendingColor = kelvinToCss(change.kelvin);
    super.applyChange(change);
  }

  release() {
    super.release();
    this.#name.release();
  }

  /** Switches renaming on or off (see EditableName). */
  setEditing(editing) {
    this.#name.setEditable(editing);
  }

  setDisabled(disabled) {
    super.setDisabled(disabled);
    if (this.#moreToggle) this.#moreToggle.disabled = disabled;
    for (const button of this.#presetButtons) button.disabled = disabled;
  }

  paint() {
    this.element.classList.toggle('is-on', this.isLit);
    this.element.classList.toggle('is-unreachable', !this.reachable);
    const { tint, fill } = this.#pendingColor
      ? { tint: this.#pendingColor, fill: this.#pendingColor }
      : paintOf(this.#device.state, this.#parts);
    if (tint) this.element.style.setProperty('--light', tint);
    else this.element.style.removeProperty('--light');
    if (fill) this.element.style.setProperty('--light-fill', fill);
    else this.element.style.removeProperty('--light-fill');
    this.#status.textContent = this.#statusText();
  }

  #statusText() {
    if (!this.reachable) return 'Unreachable';
    if (!this.isOn) return 'Off';
    const { loop, effect } = this.#device.state;
    return [
      this.inputs.brightness ? `${this.inputs.brightness.value}%` : 'On',
      loop ? 'Loop' : null,
      effect && effect !== 'none' ? capitalise(effect) : null,
    ]
      .filter(Boolean)
      .join(' · ');
  }

  #buildMoreControls() {
    const panel = h('div', { class: 'more', id: `more-${nextId++}`, hidden: true });
    if (this.sliders.kelvin) panel.append(this.sliders.kelvin);
    if (this.inputs.color) panel.append(this.#buildSwatches());

    this.#moreToggle = h('button', {
      type: 'button',
      class: 'more-toggle',
      textContent: this.inputs.color ? 'Colour' : 'Temperature',
      attrs: { 'aria-expanded': 'false', 'aria-controls': panel.id },
    });
    this.#moreToggle.addEventListener('click', () => {
      panel.hidden = !panel.hidden;
      this.#moreToggle.setAttribute('aria-expanded', String(!panel.hidden));
    });
    this.element.append(this.#moreToggle, panel);
  }

  #buildSwatches() {
    this.#presetButtons = PRESET_COLORS.map(([name, color]) => {
      const button = h('button', {
        type: 'button',
        class: 'swatch-button',
        title: name,
        attrs: { 'aria-label': name, 'data-color': color },
      });
      button.style.background = color;
      button.addEventListener('click', () => this.commit({ color }));
      return button;
    });
    const custom = h('label', { class: 'swatch-custom', title: 'Custom colour' }, [
      this.inputs.color.element,
    ]);
    return h('div', { class: 'swatches' }, [...this.#presetButtons, custom]);
  }
}
