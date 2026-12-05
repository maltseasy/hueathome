import { h } from './dom.js';

/** Same limit the server enforces. */
const MAX_NAME_LENGTH = 32;

/** Trims and collapses spaces, as a person means a name. */
export const cleanName = (text) => text.trim().replace(/\s+/g, ' ');

/**
 * A name in a sheet: a text box that saves when the person is done (Enter, or leaving the box).
 * What they typed is never overwritten by a live update; the server's name shows again once it
 * matches or the person cancels with Escape. A refused name stays in the box with the reason.
 */
export class NameField {
  #input = h('input', {
    type: 'text',
    class: 'text-input',
    maxLength: MAX_NAME_LENGTH,
    autocomplete: 'off',
    attrs: { enterkeyhint: 'done', spellcheck: 'false' },
  });
  #error = h('p', { class: 'field-error', attrs: { role: 'alert' } });
  #serverName = '';
  /** The name the person typed and has not seen the server accept yet, or null. */
  #typed = null;
  #saving = null;
  #onSave;

  /**
   * @param {object} options
   * @param {string} [options.label]
   * @param {(name: string) => Promise<void>} options.onSave rejects with an error fit to show
   */
  constructor({ label = 'Name', onSave }) {
    this.#onSave = onSave;
    this.element = h('label', { class: 'field' }, [
      h('span', { class: 'field-label', textContent: label }),
      this.#input,
      this.#error,
    ]);
    this.#input.addEventListener('input', () => {
      this.#typed = this.#input.value;
    });
    this.#input.addEventListener('change', () => this.#save());
    this.#input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.#save();
        this.#input.blur();
      } else if (event.key === 'Escape') {
        // Cancels the edit; only a second Escape closes the sheet.
        if (this.#typed === null) return;
        event.preventDefault();
        this.#typed = null;
        this.#showError(null);
        this.#input.value = this.#serverName;
      }
    });
  }

  get input() {
    return this.#input;
  }

  /** The server's name: shown unless the person has typed something else. */
  update(name) {
    this.#serverName = name;
    if (this.#typed !== null && cleanName(this.#typed) === name) this.#typed = null;
    if (this.#typed === null) this.#input.value = name;
  }

  async #save() {
    if (this.#typed === null) return;
    const name = cleanName(this.#input.value);
    if (!name || name === this.#serverName) {
      this.#typed = null;
      this.#showError(null);
      this.#input.value = this.#serverName;
      return;
    }
    // Enter both saves and leaves the box, and leaving fires `change` too: send each name once.
    if (name === this.#saving) return;
    this.#input.value = name;
    this.#typed = name;
    this.#saving = name;
    try {
      await this.#onSave(name);
      this.#showError(null);
    } catch (err) {
      this.#showError(err.message);
    } finally {
      this.#saving = null;
    }
  }

  #showError(message) {
    this.#error.textContent = message ?? '';
    if (message) this.#input.setAttribute('aria-invalid', 'true');
    else this.#input.removeAttribute('aria-invalid');
  }
}
