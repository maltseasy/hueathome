import { h } from './dom.js';

/** Same limit the server enforces (see src/name.js). */
const MAX_NAME_LENGTH = 32;

/**
 * A heading showing a name that, while renaming is switched on (setEditable),
 * can be tapped to rename it in place. The rest of the time it is plain text,
 * so nobody renames a light by brushing its name.
 *
 * Enter or leaving the box saves; Escape cancels. A new name is shown straight
 * away and kept for a short while, so an older name from the server does not
 * flash back before the rename has gone through.
 */
export class EditableName {
  #button = h('button', { type: 'button', class: 'name-button', disabled: true });
  #input = h('input', {
    type: 'text',
    class: 'name-input',
    hidden: true,
    maxLength: MAX_NAME_LENGTH,
    autocomplete: 'off',
    attrs: { enterkeyhint: 'done', spellcheck: 'false' },
  });
  #serverName = '';
  #heldUntil = 0;
  #holdMs;
  #onRename;

  /**
   * @param {object} options
   * @param {string} options.tag heading element to create, e.g. "h3"
   * @param {string} options.className
   * @param {number} options.holdMs how long a new name is kept before the server's name wins again
   * @param {(name: string) => void} options.onRename called with the new, trimmed name
   */
  constructor({ tag, className, holdMs, onRename }) {
    this.#holdMs = holdMs;
    this.#onRename = onRename;
    this.element = h(tag, { class: `name ${className}` }, [this.#button, this.#input]);

    this.#button.addEventListener('click', () => this.#open());
    this.#input.addEventListener('blur', () => this.#close({ save: true }));
    this.#input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.preventDefault();
      this.#close({ save: event.key === 'Enter', refocus: true });
    });
  }

  /** The name currently shown. */
  get value() {
    return this.#button.textContent;
  }

  get editing() {
    return !this.#input.hidden;
  }

  /** Whether tapping the name opens the rename box. */
  get editable() {
    return !this.#button.disabled;
  }

  setEditable(editable) {
    if (!editable) this.#close({ save: true });
    this.#button.disabled = !editable;
  }

  /** Name reported by the server: shown unless a rename is still on its way. */
  update(name) {
    this.#serverName = name;
    if (name === this.value) this.#heldUntil = 0;
    if (Date.now() >= this.#heldUntil) this.#show(name);
  }

  /** Goes back to the server's name, e.g. after a rename failed. */
  release() {
    this.#heldUntil = 0;
    this.#show(this.#serverName);
  }

  #show(name) {
    this.#button.textContent = name;
    // The full name, for when it is cut short.
    this.element.title = name;
    this.#button.setAttribute('aria-label', `Rename ${name}`);
    this.#input.setAttribute('aria-label', `New name for ${name}`);
  }

  #open() {
    this.#input.value = this.value;
    this.#button.hidden = true;
    this.#input.hidden = false;
    this.#input.focus();
    this.#input.select();
  }

  #close({ save, refocus = false }) {
    // Hiding the box makes it lose focus, which would save a second time.
    if (!this.editing) return;
    const name = this.#input.value.trim().replace(/\s+/g, ' ');
    this.#input.hidden = true;
    this.#button.hidden = false;
    if (refocus) this.#button.focus();
    if (!save || !name || name === this.value) return;

    this.#show(name);
    this.#heldUntil = Date.now() + this.#holdMs;
    this.#onRename(name);
  }
}
