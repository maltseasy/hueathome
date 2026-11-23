import { h } from './dom.js';

/** Shown when a paired bridge can't be reached. Offers to start pairing over. */
export class ProblemCard {
  #title = h('h2');
  #detail = h('p', { class: 'problem-detail' });
  #button = h('button', { type: 'button', class: 'button button-secondary', textContent: 'Pair again' });
  #message = h('p', { class: 'message', attrs: { role: 'alert' } });

  /**
   * @param {object} options
   * @param {() => Promise<void>} options.onReset forget the pairing; rejects with a message to show
   */
  constructor({ onReset }) {
    this.element = h('div', { class: 'card card-problem', hidden: true }, [
      this.#title,
      this.#detail,
      h('p', {
        textContent:
          'This usually fixes itself when the bridge is back online. If its address has changed, pair again.',
      }),
      this.#button,
      this.#message,
    ]);
    this.#button.addEventListener('click', async () => {
      this.#button.disabled = true;
      this.#message.textContent = '';
      try {
        await onReset();
      } catch (err) {
        this.#message.textContent = err.message;
      } finally {
        this.#button.disabled = false;
      }
    });
  }

  /** @param {{name: string, error: string}|undefined} driver the failing driver, if any */
  show(driver) {
    this.element.hidden = !driver;
    if (!driver) return;
    this.#title.textContent = `Can't reach ${driver.name}`;
    this.#detail.textContent = driver.error;
  }
}
