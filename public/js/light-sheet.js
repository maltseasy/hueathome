import { ColorPanel } from './color-panel.js';
import { ColorRow } from './color-row.js';
import { buildControl, writable } from './controls.js';
import { h } from './dom.js';
import { Form } from './form.js';
import { GroupSheet } from './group-sheet.js';
import { LoopEditor } from './loop-editor.js';
import { NameField } from './name-field.js';
import { PartsList } from './parts-list.js';
import { SceneList } from './scene-list.js';
import { ALL, isLit, resolveTarget } from './targets.js';

/**
 * Capabilities with a component of their own (or none here): `on` is the tile's top, and `loop` has
 * the loop editor. Everything else is built by controls.js from its descriptor.
 */
const OWN_COMPONENTS = new Set(['on', 'brightness', 'kelvin', 'color', 'gradient', 'loop']);
/** The sheet for every light offers what every light shares, not one lamp's effects or gradient. */
const FOR_ALL = ['brightness', 'kelvin', 'color', 'loop'];

const only = (capabilities, names) =>
  Object.fromEntries(names.filter((name) => capabilities[name]).map((name) => [name, capabilities[name]]));

/**
 * @typedef {object} SheetContext what a sheet view may do
 * @property {number} holdMs
 * @property {(target: {kind: string, id: string}, change: object) => void} send through the command queue
 * @property {import('./api-client.js').ApiClient} api
 * @property {(view: import('./sheet.js').SheetView) => void} push drill into another view
 * @property {() => void} back
 */

/**
 * The sheet for one light, a room or zone, or every light (`all`): brightness, colour and white,
 * the other controls its descriptors call for, its parts, and its name. On a group a chip row picks
 * what the controls edit: "All", or one of its lights, so a room's lights can be coloured one after
 * another without leaving the sheet.
 */
export class LightSheet {
  #target;
  #ctx;
  #state;
  #model;
  /** The chip selected: "all" or a member's id. */
  #editing = 'all';
  #chips = null;
  #brightness = null;
  #colors = null;
  #controls = [];
  #loop = null;
  #parts = null;
  #name = null;
  #remove = null;
  /** Per target, until when it counts as on after the sheet switched it on. */
  #turnedOn = new Map();

  /**
   * @param {{kind: 'device'|'group', id: string}} target
   * @param {object} state the latest snapshot
   * @param {SheetContext} ctx
   */
  constructor(target, state, ctx) {
    this.#target = target;
    this.#ctx = ctx;
    const model = resolveTarget(state, target);
    const caps = target.id === ALL ? only(model.capabilities, FOR_ALL) : model.capabilities;
    const options = {
      holdMs: ctx.holdMs,
      onChange: (change) => this.#commit(change),
      spokenName: model.name,
    };
    const sections = [];

    if (model.kind === 'group' && target.id !== ALL) {
      this.#chips = new ColorRow({ label: 'Lights to change', onSelect: (key) => this.#select(key) });
      sections.push(this.#chips.element);
    }
    if (writable(caps.brightness)) {
      this.#brightness = buildControl('brightness', caps.brightness, options);
      sections.push(this.#brightness.element);
    }
    if (writable(caps.color) || writable(caps.kelvin)) {
      this.#colors = new ColorPanel({ capabilities: caps, ...options });
      sections.push(this.#colors.element);
    }
    for (const [name, descriptor] of Object.entries(caps)) {
      if (OWN_COMPONENTS.has(name) || !writable(descriptor)) continue;
      const control = buildControl(name, descriptor, options);
      if (control) this.#controls.push(control);
    }
    if (this.#controls.length > 0)
      sections.push(
        h(
          'div',
          { class: 'sheet-group' },
          this.#controls.map((c) => c.element),
        ),
      );
    if (writable(caps.loop)) {
      this.#loop = new LoopEditor(options);
      sections.push(this.#loop.element);
    }
    if (model.parts.length > 0) sections.push(this.#buildParts());
    sections.push(this.#buildDetails(model));

    this.element = h('div', { class: 'light-sheet' }, sections);
    this.update(state);
    this.#select('all');
  }

  get title() {
    return this.#model.name;
  }

  update(state) {
    const model = resolveTarget(state, this.#target);
    if (!model) return false;
    this.#state = state;
    this.#model = model;
    this.#chips?.update([
      { key: 'all', label: 'All' },
      ...model.members.map((device) => ({
        key: device.id,
        label: device.name,
        color: device.state.color ?? null,
        off: !isLit(device),
      })),
    ]);
    // The light being edited left the room: go back to editing the whole room.
    if (this.#chips && this.#chips.selected !== this.#editing) this.#select(this.#chips.selected);
    else this.#sync(this.#editingModel(), false);
    this.#parts?.update(model.parts, model.lit);
    this.#name?.update(model.name);
    this.#remove?.update(this.#removeSpec(model));
    return true;
  }

  release() {
    for (const control of this.#controls) control.input.release();
    this.#brightness?.input.release();
    this.#colors?.release();
    this.#loop?.release();
    this.#parts?.release();
  }

  /** Points the controls at the chip's light (or the whole group), showing only what it has. */
  #select(key) {
    this.#editing = key;
    this.#chips?.select(key);
    this.#sync(this.#editingModel(), true);
  }

  /** @param {boolean} reset show the model's values now, as for a newly picked light */
  #sync(model, reset) {
    const caps = model.capabilities;
    const controls = this.#brightness ? [this.#brightness, ...this.#controls] : this.#controls;
    for (const control of controls) {
      control.element.hidden = !writable(caps[control.name]);
      control.input.element.disabled = !model.reachable;
      if (reset) control.reset(model.state[control.name]);
      else control.sync(model.state[control.name]);
    }
    if (reset) this.#colors?.reset(model);
    else this.#colors?.sync(model);
    if (this.#loop) {
      this.#loop.element.hidden = !writable(caps.loop);
      this.#loop.setDisabled(!model.reachable);
      if (reset) this.#loop.reset(model.state.loop ?? null);
      else this.#loop.sync(model.state.loop ?? null);
    }
  }

  #editingModel() {
    if (this.#editing === 'all') return this.#model;
    return resolveTarget(this.#state, { kind: 'device', id: this.#editing }) ?? this.#model;
  }

  /**
   * Sends a change for what is being edited. The server never implies `on`, so touching something
   * that is off sends `"on": true` with it (once: after that it counts as on for a while).
   */
  #commit(change) {
    const target = this.#editing === 'all' ? this.#target : { kind: 'device', id: this.#editing };
    const key = `${target.kind}:${target.id}`;
    const on = this.#editingModel().lit || Date.now() < (this.#turnedOn.get(key) ?? 0);
    if (!on) this.#turnedOn.set(key, Date.now() + this.#ctx.holdMs);
    this.#ctx.send(target, on || 'on' in change ? change : { on: true, ...change });
  }

  #buildParts() {
    this.#parts = new PartsList({
      holdMs: this.#ctx.holdMs,
      onToggle: (part, on) => this.#ctx.send({ kind: 'device', id: part.id }, { on }),
      onOpen: (part) =>
        this.#ctx.push(new LightSheet({ kind: 'device', id: part.id }, this.#state, this.#ctx)),
    });
    return h('section', { class: 'sheet-section' }, [
      h('h3', { class: 'sheet-section-title', textContent: 'Parts' }),
      this.#parts.element,
    ]);
  }

  #buildDetails(model) {
    const section = h('section', { class: 'sheet-section' }, [
      h('h3', { class: 'sheet-section-title', textContent: 'Details' }),
    ]);
    const { api } = this.#ctx;
    if (model.kind === 'group') {
      const scenes = h('button', { type: 'button', class: 'row-button', textContent: 'Scenes' });
      scenes.addEventListener('click', () => this.#ctx.push(new SceneList(model.id, this.#state, this.#ctx)));
      section.append(scenes);
      // Every light at once has no name or members of its own to edit.
      if (model.id === ALL) return section;
      const open = h('button', {
        type: 'button',
        class: 'row-button',
        textContent: model.group.type === 'room' ? 'Room details' : 'Zone details',
      });
      open.addEventListener('click', () => this.#ctx.push(new GroupSheet(model.id, this.#state, this.#ctx)));
      section.append(open);
      return section;
    }
    this.#name = new NameField({ onSave: (name) => api.update('devices', model.id, { name }) });
    section.append(this.#name.element);
    // A part goes with its lamp; it cannot be removed by itself.
    if (!model.device.parent) {
      this.#remove = new Form(this.#removeSpec(model), async () => {
        await api.remove('devices', model.id);
        this.#ctx.back();
      });
      this.#remove.element.classList.add('form-danger');
      section.append(this.#remove.element);
    }
    return section;
  }

  #removeSpec(model) {
    const what = ['light', 'plug'].includes(model.device?.kind) ? model.device.kind : 'device';
    return {
      label: `Remove this ${what}`,
      confirm: `Remove ${model.name}? It leaves its rooms and its integration forgets it.`,
    };
  }
}
