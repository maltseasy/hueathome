import { ActionRow, KeptRow, rowValues } from './action-row.js';
import { byName, h } from './dom.js';
import { Form } from './form.js';
import { PRESETS } from './automation-presets.js';
import { cleanName } from './name-field.js';
import { WhenFields, fieldError } from './when-fields.js';

const section = (title, ...children) =>
  h('section', { class: 'sheet-group automation-part' }, [
    h('h3', { class: 'sheet-section-title', textContent: title }),
    ...children,
  ]);
const errorLine = () => h('p', { class: 'field-error', attrs: { role: 'alert' } });

/**
 * An automation in the sheet, or a new one with presets: its name, when it runs, the guards and
 * the steps, saved with one button. "Run now" sends the steps as they stand; "Delete" sits
 * behind a confirm. Live updates only refresh the lists of rooms, lights and scenes: what the
 * person has typed stays.
 */
export class AutomationSheet {
  #id;
  #ctx;
  #state;
  #automation = null;
  #name = h('input', { type: 'text', class: 'text-input', maxLength: 32, autocomplete: 'off' });
  #when = new WhenFields();
  #dark = h('input', { type: 'checkbox', class: 'check' });
  #between = h('input', { type: 'checkbox', class: 'check' });
  #after = h('input', { type: 'time', class: 'text-input', attrs: { 'aria-label': 'From time' } });
  #before = h('input', { type: 'time', class: 'text-input', attrs: { 'aria-label': 'Until time' } });
  #betweenTimes = h('div', { class: 'action-level between-times' }, [this.#after, this.#before]);
  #rows = [];
  #rowList = h('div', { class: 'action-list' });
  #errors = { name: errorLine(), when: errorLine(), onlyIf: errorLine() };
  #save = h('button', { type: 'button', class: 'button' });
  #message = h('p', { class: 'message', attrs: { role: 'alert' } });
  #runResult = h('p', { class: 'message run-result', attrs: { role: 'status' } });

  /** What is typed here is only kept by Save, so closing says what it does. */
  closeLabel = 'Cancel';

  /**
   * @param {string|null} id the automation, or null for a new one
   * @param {object} state the latest snapshot
   * @param {import('./light-sheet.js').SheetContext} ctx
   */
  constructor(id, state, ctx) {
    this.#id = id;
    this.#ctx = ctx;
    this.#state = state;
    this.#automation = id ? state.automations.find((automation) => automation.id === id) : null;
    const add = h('button', { type: 'button', class: 'button button-secondary', textContent: 'Add another' });
    add.addEventListener('click', () => {
      const row = new ActionRow(this.#state, null, () => this.#removeRow(row));
      this.#addRow(row);
    });
    const run = h('button', { type: 'button', class: 'button button-secondary', textContent: 'Run now' });
    run.addEventListener('click', () => this.#runNow());
    this.#save.textContent = id ? 'Save' : 'Create';
    this.#save.addEventListener('click', () => this.#submit());
    this.#between.addEventListener('change', () => this.#paintBetween());

    this.element = h('div', { class: 'automation-sheet' }, [
      ...(id ? [] : [this.#presetRow()]),
      h('label', { class: 'field' }, [
        h('span', { class: 'field-label', textContent: 'Name' }),
        this.#name,
        this.#errors.name,
      ]),
      section('When', this.#when.element, this.#errors.when),
      section(
        'Only if',
        h('label', { class: 'member-row' }, [this.#dark, h('span', { textContent: 'It is dark' })]),
        h('label', { class: 'member-row' }, [this.#between, h('span', { textContent: 'Between two times' })]),
        this.#betweenTimes,
        this.#errors.onlyIf,
      ),
      section('Then', this.#rowList, add),
      this.#save,
      this.#message,
      run,
      this.#runResult,
    ]);
    if (id) {
      const remove = new Form(
        { label: 'Delete this automation', confirm: `Delete ${this.#automation.name}?` },
        async () => {
          await ctx.api.remove('automations', id);
          ctx.back();
        },
      );
      remove.element.classList.add('form-danger');
      this.element.append(remove.element);
    }
    this.#fill(this.#automation ?? PRESETS[2][1]());
    this.update(state);
  }

  get title() {
    return this.#automation?.name ?? 'New automation';
  }

  update(state) {
    this.#state = state;
    if (this.#id) {
      this.#automation = (state.automations ?? []).find((automation) => automation.id === this.#id);
      if (!this.#automation) return false;
    }
    this.#when.hasPlace = state.home?.latitude !== null && state.home?.latitude !== undefined;
    for (const row of this.#rows) row.update(state);
    return true;
  }

  #presetRow() {
    const rooms = (this.#state.groups ?? []).filter((group) => group.type === 'room').sort(byName);
    const room = rooms[0]?.id ?? 'all';
    const chips = PRESETS.map(([label, make]) => {
      const chip = h('button', { type: 'button', class: 'chip', textContent: label });
      chip.addEventListener('click', () => this.#fill(make(room)));
      return chip;
    });
    return h('div', { class: 'field' }, [
      h('span', { class: 'field-label', textContent: 'Start from' }),
      h('div', { class: 'chip-row' }, chips),
    ]);
  }

  /** Shows an automation (or a preset) in every field. */
  #fill(automation) {
    this.#name.value = automation.name;
    this.#when.fill(automation.when);
    this.#dark.checked = automation.onlyIf?.dark === true;
    this.#between.checked = Boolean(automation.onlyIf?.after || automation.onlyIf?.before);
    this.#after.value = automation.onlyIf?.after ?? '22:00';
    this.#before.value = automation.onlyIf?.before ?? '06:00';
    this.#paintBetween();
    for (const row of [...this.#rows]) this.#removeRow(row);
    for (const action of automation.actions) {
      const values = rowValues(action, this.#state);
      const onRemove = () => this.#removeRow(row);
      const row = values
        ? new ActionRow(this.#state, values, onRemove)
        : new KeptRow(action, this.#state, onRemove);
      this.#addRow(row);
    }
    this.#showError(null);
  }

  #addRow(row) {
    this.#rows.push(row);
    this.#rowList.append(row.element);
  }

  #removeRow(row) {
    this.#rows = this.#rows.filter((each) => each !== row);
    row.element.remove();
  }

  #paintBetween() {
    this.#betweenTimes.hidden = !this.#between.checked;
  }

  /** The automation as the form stands. */
  #collect() {
    const onlyIf = {};
    if (this.#dark.checked) onlyIf.dark = true;
    if (this.#between.checked) {
      if (!this.#after.value || !this.#before.value) throw fieldError('onlyIf', 'Enter both times.');
      Object.assign(onlyIf, { after: this.#after.value, before: this.#before.value });
    }
    if (this.#rows.length === 0) throw fieldError('actions', 'Add at least one step.');
    return {
      name: cleanName(this.#name.value),
      when: this.#when.value(),
      onlyIf: Object.keys(onlyIf).length ? onlyIf : null,
      actions: this.#rows.map((row) => row.value()),
    };
  }

  async #submit() {
    if (this.#save.disabled) return;
    this.#showError(null);
    this.#save.disabled = true;
    try {
      const doc = this.#collect();
      if (this.#automation) {
        const changes = Object.fromEntries(
          Object.entries(doc).filter(
            ([key, value]) => JSON.stringify(value) !== JSON.stringify(this.#automation[key] ?? null),
          ),
        );
        if (Object.keys(changes).length) await this.#ctx.api.update('automations', this.#id, changes);
      } else {
        if (doc.onlyIf === null) delete doc.onlyIf;
        await this.#ctx.api.create('automations', doc);
      }
      this.#ctx.back();
    } catch (err) {
      this.#showError(err);
    } finally {
      this.#save.disabled = false;
    }
  }

  async #runNow() {
    this.#runResult.textContent = 'Running…';
    try {
      const { results = [] } = await this.#ctx.api.act(this.#rows.map((row) => row.value()));
      const failed = results.find((result) => !result.ok);
      this.#runResult.textContent = failed ? failed.error.message : 'Done.';
    } catch (err) {
      this.#runResult.textContent = err.message;
    }
  }

  /** A server error at the field it names: the name, when, only if, or one step. */
  #showError(err) {
    const field = err?.field ?? '';
    const step = field.match(/^actions\[(\d+)\]/)?.[1];
    const part = ['name', 'when', 'onlyIf'].find((name) => field === name || field.startsWith(`${name}.`));
    for (const [name, line] of Object.entries(this.#errors))
      line.textContent = name === part ? err.message : '';
    this.#rows.forEach((row, i) => {
      row.error = step !== undefined && Number(step) === i ? err.message : '';
    });
    this.#message.textContent = err && !part && step === undefined ? err.message : '';
  }
}
