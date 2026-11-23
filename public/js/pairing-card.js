import { h } from './dom.js';

/** First-run screen: connects the app to the Hue Bridge. */
export class PairingCard {
  #input = h('input', {
    type: 'text',
    class: 'text-input',
    id: 'bridge-ip',
    placeholder: 'Found automatically if left blank',
    autocomplete: 'off',
    attrs: { inputmode: 'decimal', autocapitalize: 'off', spellcheck: 'false' },
  });
  #button = h('button', { type: 'submit', class: 'button', textContent: 'Pair' });
  #message = h('p', { class: 'message', attrs: { role: 'alert' } });
  #onPair;

  /**
   * @param {object} options
   * @param {(ip: string) => Promise<void>} options.onPair rejects with a message to show
   */
  constructor({ onPair }) {
    this.#onPair = onPair;
    const form = h('form', { class: 'card card-pairing', hidden: true }, [
      h('h2', { textContent: 'Connect your Hue Bridge' }),
      h('ol', { class: 'steps' }, [
        h('li', { textContent: 'Press the round link button on top of the bridge.' }),
        h('li', { textContent: 'Within 30 seconds, tap Pair.' }),
      ]),
      h('label', { class: 'field' }, [
        h('span', { class: 'field-label', textContent: 'Bridge IP address (optional)' }),
        this.#input,
      ]),
      this.#button,
      this.#message,
    ]);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.#pair();
    });
    this.element = form;
  }

  set visible(visible) {
    if (visible === !this.element.hidden) return;
    this.element.hidden = !visible;
    if (visible) this.#message.textContent = '';
  }

  async #pair() {
    if (this.#button.disabled) return;
    this.#button.disabled = true;
    this.#button.textContent = 'Pairing…';
    this.#message.textContent = '';
    try {
      await this.#onPair(this.#input.value.trim());
    } catch (err) {
      this.#message.textContent = err.message;
    } finally {
      this.#button.disabled = false;
      this.#button.textContent = 'Pair';
    }
  }
}
