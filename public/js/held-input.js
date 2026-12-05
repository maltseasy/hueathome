/**
 * Wraps a form control so the server and the person don't fight over it.
 *
 * After the person changes it, the control is "held" for a short while: values
 * from the server (which may still be reporting the old state) are ignored
 * until the hold runs out.
 */
export class HeldInput {
  #heldUntil = 0;
  #holdMs;

  /**
   * @param {HTMLInputElement} element checkbox, range or colour input
   * @param {object} options
   * @param {number} options.holdMs
   * @param {(value: boolean|number|string) => void} options.onInput called when the person changes it
   */
  constructor(element, { holdMs, onInput }) {
    this.element = element;
    this.#holdMs = holdMs;
    element.addEventListener('input', () => {
      this.#hold();
      this.#paint();
      onInput(this.value);
    });
  }

  get value() {
    if (this.element.type === 'checkbox') return this.element.checked;
    if (this.element.type === 'range') return Number(this.element.value);
    return this.element.value;
  }

  /** Held after a change, and for as long as a finger rests on the slider (see touchSlider). */
  get held() {
    return Date.now() < this.#heldUntil || this.element.dataset.touching !== undefined;
  }

  /** Value reported by the server: applied unless the control is held. */
  sync(value) {
    if (value === undefined || value === null || this.held) return;
    this.#write(value);
  }

  /** Value we expect the server to report soon: applied now and held. */
  force(value) {
    this.#write(value);
    this.#hold();
  }

  /** Ends the hold early, so the next server value wins. */
  release() {
    this.#heldUntil = 0;
  }

  #hold() {
    this.#heldUntil = Date.now() + this.#holdMs;
  }

  #write(value) {
    if (this.element.type === 'checkbox') this.element.checked = Boolean(value);
    else this.element.value = String(value);
    this.#paint();
  }

  /** Keeps the filled part of a slider in step with its value (see .slider in styles.css). */
  #paint() {
    if (this.element.type !== 'range') return;
    const min = Number(this.element.min);
    const max = Number(this.element.max);
    this.element.style.setProperty('--ratio', String((this.value - min) / (max - min)));
  }
}
