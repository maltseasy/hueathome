import { h } from './dom.js';
import { HeldInput } from './held-input.js';
import { touchSlider } from './touch-slider.js';

export const MIN_KELVIN = 2000;
export const MAX_KELVIN = 6500;

function rangeInput(className, min, max, step) {
  return h('input', { type: 'range', class: `slider ${className}`, min, max, step });
}

/**
 * Shared behaviour for anything with a power switch and optional brightness,
 * temperature and colour controls. LightTile and RoomPanel extend this and
 * decide how it looks.
 */
export class ControlCard {
  /** @type {{on: HeldInput, brightness?: HeldInput, kelvin?: HeldInput, color?: HeldInput}} */
  inputs = {};
  /**
   * The elements to put on the page for the sliders (each wraps its input, see touchSlider).
   * @type {{brightness?: HTMLElement, kelvin?: HTMLElement}}
   */
  sliders = {};
  #onChange;

  /**
   * @param {object} options
   * @param {string[]} options.capabilities which optional controls to create
   * @param {number} options.holdMs see HeldInput
   * @param {(change: object) => void} options.onChange called when the person changes something
   */
  constructor({ capabilities, holdMs, onChange }) {
    this.#onChange = onChange;
    const bind = (prop, element) =>
      new HeldInput(element, { holdMs, onInput: (value) => this.commit({ [prop]: value }) });

    this.inputs.on = bind(
      'on',
      h('input', { type: 'checkbox', class: 'switch-input', attrs: { role: 'switch' } }),
    );
    if (capabilities.includes('brightness')) {
      this.inputs.brightness = bind('brightness', rangeInput('slider-brightness', 1, 100, 1));
      this.sliders.brightness = touchSlider(this.inputs.brightness.element);
    }
    if (capabilities.includes('kelvin')) {
      this.inputs.kelvin = bind('kelvin', rangeInput('slider-temperature', MIN_KELVIN, MAX_KELVIN, 100));
      this.sliders.kelvin = touchSlider(this.inputs.kelvin.element);
    }
    if (capabilities.includes('color')) {
      this.inputs.color = bind('color', h('input', { type: 'color', class: 'color-input' }));
    }
  }

  get isOn() {
    return this.inputs.on.value;
  }

  /** A change made by the person: show it immediately and send it. */
  commit(change) {
    this.applyChange(change);
    this.#onChange(change);
  }

  /** Shows a change we expect to become true, without sending anything. */
  applyChange(change) {
    for (const [prop, value] of Object.entries(change)) {
      this.inputs[prop]?.force(value);
    }
    // Changing brightness, temperature or colour turns a light on.
    if (!('on' in change)) this.inputs.on.force(true);
    this.paint();
  }

  /** Applies the latest server values (controls the person just touched keep theirs). */
  syncInputs(item) {
    for (const [prop, input] of Object.entries(this.inputs)) {
      input.sync(item[prop]);
    }
  }

  /** Stops protecting recent changes, e.g. after a command failed. */
  release() {
    for (const input of Object.values(this.inputs)) input.release();
  }

  /** Names each control for screen readers. */
  setLabels(name) {
    const labels = {
      on: 'power',
      brightness: 'brightness',
      kelvin: 'colour temperature',
      color: 'custom colour',
    };
    for (const [prop, input] of Object.entries(this.inputs)) {
      input.element.setAttribute('aria-label', `${name} ${labels[prop]}`);
    }
  }

  setDisabled(disabled) {
    for (const input of Object.values(this.inputs)) input.element.disabled = disabled;
  }

  /** The power switch, wrapped in its styling elements. */
  switchElement() {
    return h('label', { class: 'switch' }, [this.inputs.on.element, h('span', { class: 'switch-track' })]);
  }

  /** Updates classes and text from the current control values. Subclasses implement this. */
  paint() {}
}
