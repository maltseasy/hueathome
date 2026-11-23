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

const WARM_WHITE = [255, 171, 94]; // ~2000K
const COOL_WHITE = [223, 234, 255]; // ~6500K
let nextId = 0;

/** Approximate on-screen colour for a white temperature, for instant feedback while dragging. */
function kelvinToCss(kelvin) {
  const t = Math.min(1, Math.max(0, (kelvin - 2000) / 4500));
  const [r, g, b] = WARM_WHITE.map((warm, i) => Math.round(warm + (COOL_WHITE[i] - warm) * t));
  return `rgb(${r} ${g} ${b})`;
}

/** One light: name, status, power, brightness, and (if supported) colour and temperature. */
export class LightTile extends ControlCard {
  #device;
  #name;
  #status = h('p', { class: 'tile-status' });
  #moreToggle = null;
  #presetButtons = [];
  /** Colour picked locally that the server has not confirmed yet. */
  #pendingColor = null;

  /**
   * @param {object} device see Device in src/drivers/driver.js
   * @param {object} options
   * @param {number} options.holdMs
   * @param {(change: object) => void} options.onChange
   * @param {(name: string) => void} options.onRename
   */
  constructor(device, { holdMs, onChange, onRename }) {
    super({ capabilities: device.capabilities, holdMs, onChange });
    this.#name = new EditableName({ tag: 'h3', className: 'tile-name', holdMs, onRename });
    this.element = h('article', { class: 'tile' }, [
      h('div', { class: 'tile-head' }, [
        h('span', { class: 'swatch', attrs: { 'aria-hidden': 'true' } }),
        h('div', { class: 'tile-text' }, [this.#name.element, this.#status]),
        this.switchElement(),
      ]),
    ]);
    if (this.inputs.brightness) this.element.append(this.inputs.brightness.element);
    if (this.inputs.kelvin || this.inputs.color) this.#buildMoreControls();
    this.update(device);
  }

  get reachable() {
    return this.#device.reachable;
  }

  /** Whether the light is actually giving light, as far as we know. */
  get isLit() {
    return this.reachable && this.isOn;
  }

  update(device) {
    this.#device = device;
    this.#name.update(device.name);
    this.setLabels(this.#name.value);
    this.syncInputs(device);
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

  setDisabled(disabled) {
    super.setDisabled(disabled);
    if (this.#moreToggle) this.#moreToggle.disabled = disabled;
    for (const button of this.#presetButtons) button.disabled = disabled;
  }

  paint() {
    this.element.classList.toggle('is-on', this.isLit);
    this.element.classList.toggle('is-unreachable', !this.reachable);
    this.element.style.setProperty('--light', this.#pendingColor ?? this.#device.color);
    this.#status.textContent = this.#statusText();
  }

  #statusText() {
    if (!this.reachable) return 'Unreachable';
    if (!this.isOn) return 'Off';
    return this.inputs.brightness ? `${this.inputs.brightness.value}%` : 'On';
  }

  #buildMoreControls() {
    const panel = h('div', { class: 'more', id: `more-${nextId++}`, hidden: true });
    if (this.inputs.kelvin) panel.append(this.inputs.kelvin.element);
    if (this.inputs.color) panel.append(this.#buildSwatches());

    const label = this.inputs.color ? 'Colour' : 'Temperature';
    this.#moreToggle = h('button', {
      type: 'button',
      class: 'more-toggle',
      textContent: label,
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
