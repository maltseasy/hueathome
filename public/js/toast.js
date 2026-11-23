/** A short error message that appears at the bottom of the screen and goes away by itself. */
export class Toast {
  #element;
  #durationMs;
  #timer = null;

  constructor(element, { durationMs = 4000 } = {}) {
    this.#element = element;
    this.#durationMs = durationMs;
    element.addEventListener('click', () => this.hide());
  }

  show(message) {
    this.#element.textContent = message;
    this.#element.hidden = false;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.hide(), this.#durationMs);
  }

  hide() {
    clearTimeout(this.#timer);
    this.#element.hidden = true;
  }
}
