import { byName, h, reconcile } from './dom.js';
import { Form } from './form.js';
import { cleanName } from './name-field.js';

const TYPES = [
  ['room', 'Room', 'A light is in one room at a time: adding it here takes it out of its old room.'],
  ['zone', 'Zone', 'Lights from any rooms, switched together, such as Upstairs.'],
];

/**
 * A room or zone's details, or a new one: name, type and members, saved with one button, and
 * "Delete" behind a confirm. What the person has changed is kept while live updates arrive; the
 * rest follows the server. Saving sends only what changed.
 */
export class GroupSheet {
  #id;
  #ctx;
  #group = null;
  #devices = [];
  #rooms = [];
  #name = h('input', {
    type: 'text',
    class: 'text-input',
    maxLength: 32,
    autocomplete: 'off',
    attrs: { enterkeyhint: 'done' },
  });
  #nameError = h('p', { class: 'field-error', attrs: { role: 'alert' } });
  #typeInputs = {};
  #typeHint = h('p', { class: 'field-hint' });
  #memberList = h('div', { class: 'member-list' });
  #memberRows = new Map();
  /** What the person changed and has not saved: any of name, type, deviceIds. */
  #changed = {};
  #save = h('button', { type: 'button', class: 'button' });
  #message = h('p', { class: 'message', attrs: { role: 'alert' } });
  #delete = null;

  /**
   * @param {string|null} id the group, or null for a new one
   * @param {object} state the latest snapshot
   * @param {import('./light-sheet.js').SheetContext} ctx
   */
  constructor(id, state, ctx) {
    this.#id = id;
    this.#ctx = ctx;
    this.#name.addEventListener('input', () => {
      this.#changed.name = this.#name.value;
    });
    const types = TYPES.map(([value, label]) => {
      const input = h('input', { type: 'radio', name: 'group-type', value });
      input.addEventListener('change', () => {
        this.#changed.type = value;
        this.#paintType();
      });
      this.#typeInputs[value] = input;
      return h('label', { class: 'segment' }, [input, h('span', { textContent: label })]);
    });
    this.#save.textContent = id ? 'Save' : 'Create';
    this.#save.addEventListener('click', () => this.#submit());

    this.element = h('div', { class: 'group-sheet' }, [
      h('label', { class: 'field' }, [
        h('span', { class: 'field-label', textContent: 'Name' }),
        this.#name,
        this.#nameError,
      ]),
      h('div', { class: 'field', attrs: { role: 'radiogroup', 'aria-label': 'Type' } }, [
        h('span', { class: 'field-label', textContent: 'Type' }),
        h('div', { class: 'segments' }, types),
        this.#typeHint,
      ]),
      h('div', { class: 'field', attrs: { role: 'group', 'aria-label': 'Lights' } }, [
        h('span', { class: 'field-label', textContent: 'Lights' }),
        this.#memberList,
      ]),
      this.#save,
      this.#message,
    ]);
    if (id) {
      this.#delete = new Form(this.#deleteSpec(state.groups.find((group) => group.id === id)), async () => {
        await ctx.api.remove('groups', id);
        ctx.back();
      });
      this.#delete.element.classList.add('form-danger');
      this.element.append(this.#delete.element);
    }
    this.update(state);
  }

  /** What is typed here is only kept by Save, so closing says what it does. */
  closeLabel = 'Cancel';

  get title() {
    return this.#group?.name ?? 'New room or zone';
  }

  update(state) {
    this.#group = this.#id ? (state.groups ?? []).find((group) => group.id === this.#id) : null;
    if (this.#id && !this.#group) return false;
    // Members are top-level devices: parts go with their lamp.
    this.#devices = (state.devices ?? []).filter((device) => !device.parent).sort(byName);
    this.#rooms = (state.groups ?? []).filter((group) => group.type === 'room');
    if (!('name' in this.#changed)) this.#name.value = this.#group?.name ?? '';
    this.#paintType();
    reconcile(this.#memberList, this.#memberRows, this.#devices, {
      keyOf: (device) => device.id,
      create: () => new MemberRow(() => this.#toggle()),
      update: () => {},
    });
    this.#paintMembers();
    if (this.#group) this.#delete.update(this.#deleteSpec(this.#group));
    return true;
  }

  get #type() {
    return this.#changed.type ?? this.#group?.type ?? 'room';
  }

  get #memberIds() {
    return this.#changed.deviceIds ?? this.#group?.deviceIds ?? [];
  }

  #paintType() {
    for (const [value, input] of Object.entries(this.#typeInputs)) input.checked = value === this.#type;
    this.#typeHint.textContent = TYPES.find(([value]) => value === this.#type)[2];
    this.#paintMembers();
  }

  #paintMembers() {
    const ids = this.#memberIds;
    for (const device of this.#devices) {
      // In a room, say where else a light is, because saving takes it out of there.
      const elsewhere =
        this.#type === 'room' &&
        this.#rooms.find((room) => room.id !== this.#id && room.deviceIds.includes(device.id));
      this.#memberRows
        .get(device.id)
        ?.update(device, ids.includes(device.id), elsewhere ? `In ${elsewhere.name}` : '');
    }
  }

  #toggle() {
    this.#changed.deviceIds = this.#devices
      .filter((device) => this.#memberRows.get(device.id).checked)
      .map((device) => device.id);
  }

  async #submit() {
    if (this.#save.disabled) return;
    const fields = { name: cleanName(this.#name.value), type: this.#type, deviceIds: this.#memberIds };
    const changes = this.#group
      ? Object.fromEntries(
          Object.entries(fields).filter(
            ([key, value]) => key in this.#changed && String(value) !== String(this.#group[key]),
          ),
        )
      : fields;
    this.#showError(null);
    if (Object.keys(changes).length === 0) return this.#ctx.back();
    this.#save.disabled = true;
    try {
      if (this.#group) await this.#ctx.api.update('groups', this.#id, changes);
      else await this.#ctx.api.create('groups', changes);
      this.#changed = {};
      this.#ctx.back();
    } catch (err) {
      this.#showError(err);
    } finally {
      this.#save.disabled = false;
    }
  }

  #showError(err) {
    const atName = err?.field?.split('.').at(-1) === 'name';
    this.#nameError.textContent = atName ? err.message : '';
    if (atName) this.#name.setAttribute('aria-invalid', 'true');
    else this.#name.removeAttribute('aria-invalid');
    this.#message.textContent = err && !atName ? err.message : '';
  }

  #deleteSpec(group) {
    const what = group.type === 'room' ? 'room' : 'zone';
    return {
      label: `Delete this ${what}`,
      confirm: `Delete ${group.name}? Its lights stay; only the ${what} goes.`,
    };
  }
}

class MemberRow {
  #input = h('input', { type: 'checkbox', class: 'check' });
  #name = h('span', { class: 'member-name' });
  #hint = h('span', { class: 'member-hint' });

  constructor(onChange) {
    this.#input.addEventListener('change', onChange);
    this.element = h('label', { class: 'member-row' }, [
      this.#input,
      h('span', { class: 'member-text' }, [this.#name, this.#hint]),
    ]);
  }

  get checked() {
    return this.#input.checked;
  }

  update(device, checked, hint) {
    this.#name.textContent = device.name;
    this.#hint.textContent = hint;
    this.#input.checked = checked;
  }
}
