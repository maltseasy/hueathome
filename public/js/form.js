import { h, reconcile } from './dom.js';

/** One labelled text box. Its value is only ever changed by the person typing. */
class Field {
  #label = h('span', { class: 'field-label' });
  #error = h('p', { class: 'field-error', attrs: { role: 'alert' } });

  constructor() {
    this.input = h('input', {
      type: 'text',
      class: 'text-input',
      autocomplete: 'off',
      attrs: { autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go' },
    });
    this.element = h('label', { class: 'field' }, [this.#label, this.input, this.#error]);
  }

  update({ label, placeholder = '' }) {
    this.#label.textContent = label;
    this.input.placeholder = placeholder;
  }

  set error(message) {
    this.#error.textContent = message;
    if (message) this.input.setAttribute('aria-invalid', 'true');
    else this.input.removeAttribute('aria-invalid');
  }
}

/**
 * A form built from a list of text fields, with one button. Updated in place, so what a person
 * has typed survives live updates. A server error is shown at the field it names (`field`), or
 * under the button. With a `confirm` question, the button first asks it.
 */
export class Form {
  #fields = new Map();
  #fieldList = h('div', { class: 'form-fields' });
  #submit = h('button', { type: 'submit', class: 'button' });
  #question = h('p', { class: 'confirm-question' });
  #yes = h('button', { type: 'button', class: 'button button-danger' });
  #no = h('button', { type: 'button', class: 'button button-secondary', textContent: 'Cancel' });
  #confirmRow = h('div', { class: 'confirm', hidden: true, attrs: { role: 'group' } }, [
    this.#question,
    h('div', { class: 'confirm-buttons' }, [this.#no, this.#yes]),
  ]);
  #message = h('p', { class: 'message', attrs: { role: 'alert' } });
  #spec;
  #onSubmit;

  /**
   * @param {object} spec see update
   * @param {(values: Record<string, string>) => Promise<void>} onSubmit rejects with an error to show
   */
  constructor(spec, onSubmit) {
    this.#onSubmit = onSubmit;
    this.element = h('form', { class: 'form', noValidate: true }, [
      this.#fieldList,
      this.#submit,
      this.#confirmRow,
      this.#message,
    ]);
    this.element.addEventListener('submit', (event) => {
      event.preventDefault();
      if (this.#spec.confirm) this.#ask();
      else this.#run();
    });
    this.#yes.addEventListener('click', () => this.#run());
    this.#no.addEventListener('click', () => this.#closeQuestion());
    this.update(spec);
  }

  /** @param {{label: string, fields?: {name: string, label: string, placeholder?: string}[], confirm?: string}} spec */
  update(spec) {
    this.#spec = spec;
    if (!this.#submit.disabled) this.#submit.textContent = spec.label;
    this.#yes.textContent = spec.label;
    this.#question.textContent = spec.confirm ?? '';
    this.element.classList.toggle('form-inline', !spec.fields?.length);
    reconcile(this.#fieldList, this.#fields, spec.fields ?? [], {
      keyOf: (field) => field.name,
      create: (field) => {
        const component = new Field();
        component.update(field);
        return component;
      },
      update: (component, field) => component.update(field),
    });
  }

  #ask() {
    this.#submit.hidden = true;
    this.#confirmRow.hidden = false;
    this.#no.focus();
  }

  #closeQuestion() {
    this.#confirmRow.hidden = true;
    this.#submit.hidden = false;
  }

  /** One request at a time: presses while it runs are ignored. */
  async #run() {
    if (this.#submit.disabled) return;
    this.#closeQuestion();
    this.#submit.disabled = true;
    this.#submit.textContent = `${this.#spec.label}…`;
    this.#showError(null);
    const values = Object.fromEntries(
      [...this.#fields].map(([name, field]) => [name, field.input.value.trim()]),
    );
    try {
      await this.#onSubmit(values);
      for (const field of this.#fields.values()) field.input.value = '';
    } catch (err) {
      this.#showError(err);
    } finally {
      this.#submit.disabled = false;
      this.#submit.textContent = this.#spec.label;
    }
  }

  #showError(err) {
    // The server names a field by its path in the request body, e.g. "ip".
    const field = err?.field ? this.#fields.get(err.field.split('.').at(-1)) : undefined;
    for (const each of this.#fields.values()) each.error = each === field ? err.message : '';
    this.#message.textContent = err && !field ? err.message : '';
  }
}
