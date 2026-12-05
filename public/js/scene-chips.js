import { h, reconcile } from './dom.js';
import { cleanName } from './name-field.js';

/** Same limit the server enforces on every name. */
const MAX_NAME_LENGTH = 32;

/** The small mark a tile or chip shows while its colours move. */
export const playMark = () => h('span', { class: 'play-mark', attrs: { 'aria-hidden': 'true' } });

/**
 * A room's (or the home's) scenes as a row of chips that scrolls sideways: a tap recalls one. While
 * a light of the group loops, the row starts with "Stop"; it ends with "Save scene", which asks for
 * a name and saves the group as it is now. Chips are reused as scenes come and go, so a live update
 * never moves a chip from under a finger, and what is typed into the name box is kept.
 */
export class SceneChips {
  #chips = new Map();
  #list = h('div', { class: 'chip-list' });
  #stop = h('button', { type: 'button', class: 'chip chip-stop', hidden: true }, [
    h('span', { class: 'stop-mark', attrs: { 'aria-hidden': 'true' } }),
    h('span', { textContent: 'Stop' }),
  ]);
  #saveChip = h('button', { type: 'button', class: 'chip chip-save', textContent: 'Save scene' });
  #name = h('input', {
    type: 'text',
    class: 'text-input',
    maxLength: MAX_NAME_LENGTH,
    autocomplete: 'off',
    placeholder: 'For example Reading',
    attrs: { enterkeyhint: 'done', 'aria-label': 'Scene name' },
  });
  #error = h('p', { class: 'field-error', attrs: { role: 'alert' } });
  #save = h('button', { type: 'submit', class: 'button', textContent: 'Save' });
  #form;
  #onSave;

  /**
   * @param {object} options
   * @param {string} options.label spoken name of the row, e.g. "Bedroom scenes"
   * @param {(sceneId: string) => void} options.onRecall
   * @param {() => void} options.onStop ends the loops of the group's lights
   * @param {(name: string) => Promise<void>} options.onSave rejects with an error fit to show
   */
  constructor({ label, onRecall, onStop, onSave }) {
    this.#onSave = onSave;
    this.onRecall = onRecall;
    this.#stop.addEventListener('click', onStop);
    this.#stop.setAttribute('aria-label', 'Stop the moving colours');
    this.#saveChip.addEventListener('click', () => this.#ask());
    const cancel = h('button', { type: 'button', class: 'button button-secondary', textContent: 'Cancel' });
    cancel.addEventListener('click', () => this.#close());
    this.#form = h('form', { class: 'scene-save', hidden: true, noValidate: true }, [
      h('label', { class: 'field' }, [
        h('span', { class: 'field-label', textContent: 'Name the scene' }),
        this.#name,
        this.#error,
      ]),
      h('div', { class: 'confirm-buttons' }, [cancel, this.#save]),
    ]);
    this.#form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.#submit();
    });
    this.#name.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      this.#close();
    });
    this.element = h('div', { class: 'scenes' }, [
      h('div', { class: 'chip-row scene-row', attrs: { role: 'group', 'aria-label': label } }, [
        this.#stop,
        this.#list,
        this.#saveChip,
      ]),
      this.#form,
    ]);
  }

  /**
   * @param {object[]} scenes this group's scenes, in display order
   * @param {boolean} looping whether any of the group's lights is looping now
   */
  update(scenes, looping) {
    reconcile(this.#list, this.#chips, scenes, {
      keyOf: (scene) => scene.id,
      create: (scene) => {
        const chip = new SceneChip(() => this.onRecall(scene.id));
        chip.update(scene);
        return chip;
      },
      update: (chip, scene) => chip.update(scene),
    });
    this.#stop.hidden = !looping;
  }

  #ask() {
    this.#form.hidden = false;
    this.#saveChip.setAttribute('aria-expanded', 'true');
    this.#name.focus();
  }

  #close() {
    this.#form.hidden = true;
    this.#saveChip.setAttribute('aria-expanded', 'false');
    this.#name.value = '';
    this.#showError('');
    this.#saveChip.focus();
  }

  async #submit() {
    if (this.#save.disabled) return;
    const name = cleanName(this.#name.value);
    if (!name) return this.#showError('Give the scene a name, such as Reading.');
    this.#save.disabled = true;
    try {
      await this.#onSave(name);
      this.#close();
    } catch (err) {
      this.#showError(err.message);
    } finally {
      this.#save.disabled = false;
    }
  }

  #showError(message) {
    this.#error.textContent = message;
    if (message) this.#name.setAttribute('aria-invalid', 'true');
    else this.#name.removeAttribute('aria-invalid');
  }
}

class SceneChip {
  #text = h('span', { class: 'chip-text' });
  #mark = playMark();

  constructor(onClick) {
    this.element = h('button', { type: 'button', class: 'chip scene-chip' }, [this.#text, this.#mark]);
    this.element.addEventListener('click', onClick);
  }

  /** A scene that holds a loop is dynamic: its chip carries the play mark. */
  update(scene) {
    const dynamic = Object.values(scene.states ?? {}).some((state) => state.loop);
    this.#text.textContent = scene.name;
    this.#mark.hidden = !dynamic;
    this.element.setAttribute('aria-label', dynamic ? `${scene.name}, moving colours` : scene.name);
  }
}
