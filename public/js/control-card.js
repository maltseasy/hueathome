import { writable } from './controls.js';
import { h } from './dom.js';
import { HeldInput } from './held-input.js';
import { touchSlider } from './touch-slider.js';

/**
 * Shared behaviour for anything with a power switch and brightness, and a "…" button that opens
 * everything else in the sheet. LightTile and RoomPanel extend this and decide how it looks.
 */
export class ControlCard {
  /** @type {{on: HeldInput, brightness?: HeldInput}} */
  inputs = {};
  /**
   * The element to put on the page for the slider (it wraps its input, see touchSlider).
   * @type {{brightness?: HTMLElement}}
   */
  sliders = {};
  /** Opens the sheet with everything else. */
  moreButton = h('button', {
    type: 'button',
    class: 'more-button',
    textContent: '…',
  });
  #onChange;

  /**
   * @param {object} options
   * @param {object} options.capabilities descriptors by name, as in a Device; only writable ones get a control
   * @param {number} options.holdMs see HeldInput
   * @param {(change: object) => void} options.onChange called with what the person changed
   * @param {() => void} options.onOpen the person asked for the sheet
   */
  constructor({ capabilities, holdMs, onChange, onOpen }) {
    this.#onChange = onChange;
    this.moreButton.addEventListener('click', onOpen);
    const bind = (prop, element) =>
      new HeldInput(element, { holdMs, onInput: (value) => this.commit({ [prop]: value }) });

    this.inputs.on = bind(
      'on',
      h('input', { type: 'checkbox', class: 'switch-input', attrs: { role: 'switch' } }),
    );
    if (writable(capabilities.brightness)) {
      this.inputs.brightness = bind(
        'brightness',
        h('input', {
          type: 'range',
          class: 'slider slider-brightness',
          min: capabilities.brightness.min,
          max: capabilities.brightness.max,
          step: 1,
        }),
      );
      this.sliders.brightness = touchSlider(this.inputs.brightness.element);
    }
  }

  get isOn() {
    return this.inputs.on.value;
  }

  /**
   * A change made by the person: show it at once and send it. The server never implies `on`, so
   * touching something that is off sends `"on": true` with it.
   */
  commit(change) {
    const full = this.isOn || 'on' in change ? change : { on: true, ...change };
    this.applyChange(full);
    this.#onChange(full);
  }

  /** Shows a change we expect to become true, without sending anything. */
  applyChange(change) {
    for (const [prop, value] of Object.entries(change)) this.inputs[prop]?.force(value);
    this.paint();
  }

  /** Applies the latest server values (controls the person just touched keep theirs). */
  syncInputs(state) {
    for (const [prop, input] of Object.entries(this.inputs)) input.sync(state[prop]);
  }

  /** Stops protecting recent changes, e.g. after a command failed. */
  release() {
    for (const input of Object.values(this.inputs)) input.release();
  }

  /** Names each control for screen readers. */
  setLabels(name) {
    for (const [prop, input] of Object.entries(this.inputs)) {
      input.element.setAttribute('aria-label', `${name} ${prop === 'on' ? 'power' : prop}`);
    }
    this.moreButton.setAttribute('aria-label', `${name}: more controls`);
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
