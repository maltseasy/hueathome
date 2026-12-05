import { ControlCard } from './control-card.js';
import { capitalise } from './controls.js';
import { h } from './dom.js';
import { playMark } from './scene-chips.js';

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

/**
 * One light or plug: its top is the power button, then brightness, and "…" opens the sheet with
 * colour, white, effects and its name.
 */
export class LightTile extends ControlCard {
  #device;
  #parts = [];
  #name = h('h3', { class: 'tile-name' });
  #status = h('p', { class: 'tile-status' });
  #swatch = h('span', { class: 'swatch', attrs: { 'aria-hidden': 'true' } });
  #playing = playMark();

  /**
   * @param {object} device a Device document
   * @param {object} options
   * @param {number} options.holdMs
   * @param {(change: object) => void} options.onChange
   * @param {() => void} options.onOpen
   */
  constructor(device, { holdMs, onChange, onOpen }) {
    super({ capabilities: device.capabilities, holdMs, onChange, onOpen });
    const head = h('div', { class: 'tile-head' }, [
      this.#swatch,
      // "…" sits beside the name, so the brightness bar keeps the tile's whole width.
      h('div', { class: 'tile-text' }, [
        h('div', { class: 'tile-label' }, [
          h('div', { class: 'tile-title' }, [this.#name, this.#playing]),
          this.#status,
        ]),
        this.moreButton,
      ]),
      this.switchElement(),
    ]);
    // The whole top of the tile is a power button: a far bigger target than the switch alone.
    head.addEventListener('click', (event) => {
      if (!this.reachable || event.target.closest('.switch, .more-button')) return;
      this.commit({ on: !this.isOn });
    });
    this.element = h('article', { class: 'tile' }, [head]);
    this.element.classList.toggle('is-plug', device.kind === 'plug');
    if (this.sliders.brightness) this.element.append(this.sliders.brightness);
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
    this.#name.textContent = device.name;
    this.#name.title = device.name;
    this.setLabels(device.name);
    this.syncInputs(device.state);
    this.setDisabled(!device.reachable);
    this.paint();
  }

  paint() {
    this.element.classList.toggle('is-on', this.isLit);
    this.element.classList.toggle('is-unreachable', !this.reachable);
    const { tint, fill } = paintOf(this.#device.state, this.#parts);
    if (tint) this.element.style.setProperty('--light', tint);
    else this.element.style.removeProperty('--light');
    if (fill) this.element.style.setProperty('--light-fill', fill);
    else this.element.style.removeProperty('--light-fill');
    this.#status.textContent = this.#statusText();
    // The play mark shows while the light's colours move.
    this.#playing.hidden = !(this.isLit && this.#device.state.loop);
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
}
