import { WHITES, describeAction } from './describe.js';
import { byName, h } from './dom.js';

const MINUTE = 60_000;
/** The fades the editor offers; anything else is kept as it is but shown as text. */
export const FADES = [0, 1, 5, 15, 30, 60].map((minutes) => minutes * MINUTE);
const WHATS = [
  ['off', 'Turn off'],
  ['on', 'Turn on'],
  ['on-set', 'Turn on at a brightness'],
  ['set', 'Change brightness (lights that are on)'],
];

/**
 * How an Action fills a row, or null when the rows cannot express it (then it is kept as text).
 * @returns {{target: string, what: string, brightness?: number, kelvin?: number, fadeMs: number}|null}
 */
export function rowValues(action, state) {
  const fadeMs = action.transitionMs ?? action.set?.transitionMs ?? 0;
  if (!FADES.includes(fadeMs)) return null;
  if (action.scene) {
    const scene = (state.scenes ?? []).find((item) => item.id === action.scene);
    return scene ? { target: `group:${scene.groupId}`, what: `scene:${scene.id}`, fadeMs } : null;
  }
  const target = action.group ? `group:${action.group}` : `device:${action.device}`;
  const { on, brightness, kelvin, ...rest } = action.set;
  if (Object.keys(rest).some((key) => key !== 'transitionMs')) return null;
  if (kelvin !== undefined && !WHITES.some(([value]) => value === kelvin)) return null;
  const level = brightness !== undefined || kelvin !== undefined;
  if (on === false) return level ? null : { target, what: 'off', fadeMs };
  if (on === true)
    return level ? { target, what: 'on-set', brightness, kelvin, fadeMs } : { target, what: 'on', fadeMs };
  return level ? { target, what: 'set', brightness, kelvin, fadeMs } : null;
}

const option = (value, text) => h('option', { value, textContent: text });

/**
 * One "Then" row of the automation editor: what it is aimed at (all lights, a room, a zone, a
 * light), what to do there (off, on, a brightness and white, one of that target's scenes) and how
 * long the fade takes.
 */
export class ActionRow {
  #target = h('select', { class: 'text-input', attrs: { 'aria-label': 'Lights' } });
  #what = h('select', { class: 'text-input', attrs: { 'aria-label': 'What to do' } });
  #brightness = h('input', {
    type: 'number',
    class: 'text-input',
    min: 1,
    max: 100,
    inputMode: 'numeric',
    attrs: { 'aria-label': 'Brightness, in %' },
  });
  #white = h('select', { class: 'text-input', attrs: { 'aria-label': 'White' } }, [
    option('', 'Keep the colour'),
    ...WHITES.map(([kelvin, name]) => option(String(kelvin), name[0].toUpperCase() + name.slice(1))),
  ]);
  #fade = h(
    'select',
    { class: 'text-input', attrs: { 'aria-label': 'Fade' } },
    FADES.map((ms) => option(String(ms), ms ? `${ms / MINUTE} min fade` : 'Instant')),
  );
  #level = h('div', { class: 'action-level' }, [
    h('label', { class: 'action-brightness' }, [this.#brightness, h('span', { textContent: '%' })]),
    this.#white,
  ]);
  #error = h('p', { class: 'field-error', attrs: { role: 'alert' } });
  #targetsKey = '';
  #state;

  /**
   * @param {object} state the snapshot, for the targets and their scenes
   * @param {object|null} values from rowValues, or null for a new row
   * @param {() => void} onRemove
   */
  constructor(state, values, onRemove) {
    this.#state = state;
    const remove = h('button', {
      type: 'button',
      class: 'chip chip-action action-remove',
      textContent: '×',
      attrs: { 'aria-label': 'Remove this step' },
    });
    remove.addEventListener('click', onRemove);
    this.#target.addEventListener('change', () => this.#fillWhats());
    this.#what.addEventListener('change', () => this.#paint());
    this.element = h('div', { class: 'action-row' }, [
      h('div', { class: 'action-line' }, [this.#target, remove]),
      this.#what,
      this.#level,
      this.#fade,
      this.#error,
    ]);
    this.update(state);
    const fill = values ?? { target: 'group:all', what: 'off', fadeMs: 0 };
    this.#target.value = fill.target;
    this.#fillWhats();
    this.#what.value = fill.what;
    this.#brightness.value = fill.brightness === undefined ? '' : String(fill.brightness);
    this.#white.value = fill.kelvin === undefined ? '' : String(fill.kelvin);
    this.#fade.value = String(fill.fadeMs);
    this.#paint();
  }

  /** New targets or scenes from the stream; what the person chose stays chosen. */
  update(state) {
    this.#state = state;
    const groups = [...(state.groups ?? [])].sort(byName);
    const lights = (state.devices ?? []).filter((device) => !device.parent).sort(byName);
    const key = JSON.stringify([
      groups.map((g) => [g.id, g.name, g.type]),
      lights.map((d) => [d.id, d.name]),
    ]);
    if (key === this.#targetsKey) return;
    this.#targetsKey = key;
    const chosen = this.#target.value;
    const optgroup = (label, items) => h('optgroup', { label }, items);
    this.#target.replaceChildren(
      option('group:all', 'All lights'),
      optgroup(
        'Rooms',
        groups.filter((g) => g.type === 'room').map((g) => option(`group:${g.id}`, g.name)),
      ),
      optgroup(
        'Zones',
        groups.filter((g) => g.type === 'zone').map((g) => option(`group:${g.id}`, g.name)),
      ),
      optgroup(
        'Lights',
        lights.map((d) => option(`device:${d.id}`, d.name)),
      ),
    );
    if (chosen) this.#target.value = chosen;
    this.#fillWhats();
  }

  set error(message) {
    this.#error.textContent = message;
  }

  /** The Action this row stands for. */
  value() {
    const [kind, id] = this.#target.value.split(':');
    const fadeMs = Number(this.#fade.value);
    const what = this.#what.value;
    if (what.startsWith('scene:')) return { scene: what.slice(6), ...(fadeMs && { transitionMs: fadeMs }) };
    const set = {};
    if (what === 'off') set.on = false;
    if (what === 'on' || what === 'on-set') set.on = true;
    if (what === 'on-set' || what === 'set') {
      set.brightness = this.#brightness.value === '' ? null : Number(this.#brightness.value);
      if (this.#white.value) set.kelvin = Number(this.#white.value);
    }
    if (fadeMs) set.transitionMs = fadeMs;
    return { [kind]: id, set };
  }

  /** The choices for the chosen target: switching, a brightness, and its own scenes. */
  #fillWhats() {
    const chosen = this.#what.value;
    const [kind, id] = this.#target.value.split(':');
    const scenes = kind === 'group' ? (this.#state.scenes ?? []).filter((scene) => scene.groupId === id) : [];
    this.#what.replaceChildren(
      ...WHATS.map(([value, text]) => option(value, text)),
      ...scenes.sort(byName).map((scene) => option(`scene:${scene.id}`, `Scene: ${scene.name}`)),
    );
    this.#what.value = [...this.#what.options].some((o) => o.value === chosen) ? chosen : 'off';
    this.#paint();
  }

  #paint() {
    this.#level.hidden = !['on-set', 'set'].includes(this.#what.value);
  }
}

/** An Action the rows cannot express: shown as text and kept as it is when saving. */
export class KeptRow {
  #action;
  #text = h('p', { class: 'action-kept-text' });
  #error = h('p', { class: 'field-error', attrs: { role: 'alert' } });

  constructor(action, state, onRemove) {
    this.#action = action;
    const remove = h('button', {
      type: 'button',
      class: 'chip chip-action action-remove',
      textContent: '×',
      attrs: { 'aria-label': 'Remove this step' },
    });
    remove.addEventListener('click', onRemove);
    this.element = h('div', { class: 'action-row action-kept' }, [
      h('div', { class: 'action-line' }, [this.#text, remove]),
      h('p', { class: 'field-hint', textContent: 'Made elsewhere; kept as it is.' }),
      this.#error,
    ]);
    this.update(state);
  }

  update(state) {
    this.#text.textContent = describeAction(this.#action, state);
  }

  set error(message) {
    this.#error.textContent = message;
  }

  value() {
    return this.#action;
  }
}
