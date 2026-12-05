import { h } from './dom.js';

/**
 * Shown when a paired bridge's lights can't be listed, whatever the reason. Offers the two ways
 * back: the bridge's new address (after the router gave it another one), or unpairing.
 */
export class ProblemCard {
  #title = h('h2');
  #detail = h('p', { class: 'problem-detail' });
  #input = h('input', {
    type: 'text',
    class: 'text-input',
    id: 'bridge-new-ip',
    placeholder: 'For example 192.168.1.20',
    autocomplete: 'off',
    attrs: { inputmode: 'decimal', autocapitalize: 'off', spellcheck: 'false' },
  });
  #use = h('button', { type: 'submit', class: 'button', textContent: 'Use this address' });
  #unpair = h('button', { type: 'button', class: 'button button-secondary', textContent: 'Unpair' });
  #message = h('p', { class: 'message', attrs: { role: 'alert' } });

  /**
   * @param {object} options
   * @param {(ip: string) => Promise<void>} options.onNewAddress use the bridge at this address; rejects with a message to show
   * @param {() => Promise<void>} options.onReset forget the pairing; rejects with a message to show
   */
  constructor({ onNewAddress, onReset }) {
    const form = h('form', { class: 'card-form' }, [
      h('label', { class: 'field' }, [
        h('span', { class: 'field-label', textContent: "The bridge's new IP address" }),
        this.#input,
      ]),
      this.#use,
    ]);
    this.element = h('div', { class: 'card card-problem', hidden: true }, [
      this.#title,
      this.#detail,
      h('p', {
        textContent:
          'If the bridge is offline, this fixes itself when it is back online. If its address has changed, enter the new one. If it no longer accepts this server, or it is another bridge, unpair and pair again.',
      }),
      form,
      this.#unpair,
      this.#message,
    ]);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.#run(async () => {
        await onNewAddress(this.#input.value.trim());
        this.#input.value = '';
      });
    });
    this.#unpair.addEventListener('click', () => this.#run(onReset));
  }

  /** @param {{name: string, error: string}|undefined} driver the failing driver, if any */
  show(driver) {
    this.element.hidden = !driver;
    if (!driver) return;
    this.#title.textContent = `Problem with ${driver.name}`;
    this.#detail.textContent = driver.error;
  }

  /** One thing at a time: a second press, or unpairing while a new address is tried, is ignored. */
  async #run(action) {
    if (this.#use.disabled) return;
    this.#use.disabled = this.#unpair.disabled = true;
    this.#message.textContent = '';
    try {
      await action();
    } catch (err) {
      this.#message.textContent = err.message;
    } finally {
      this.#use.disabled = this.#unpair.disabled = false;
    }
  }
}
