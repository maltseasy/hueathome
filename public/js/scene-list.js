import { byName, h, reconcile } from './dom.js';
import { Form } from './form.js';
import { NameField } from './name-field.js';
import { ALL } from './targets.js';

/**
 * A group's scenes in the sheet, one row each: its name (saved on its own when the person is done),
 * "Update to current lights", which captures the group again as it is now, and "Delete" behind a
 * confirm. This is the scene editor: recall a scene, set the lights, then update it here. Rows are
 * reused across live updates, so a name being typed is never lost.
 */
export class SceneList {
  #groupId;
  #ctx;
  #name = '';
  #rows = new Map();
  #list = h('div', { class: 'scene-list' });
  #empty = h('p', {
    class: 'field-hint',
    textContent: 'No scenes yet. Set the lights as you like them, then tap "Save scene".',
  });

  /**
   * @param {string} groupId a group, or "all" for the home's scenes
   * @param {object} state the latest snapshot
   * @param {import('./light-sheet.js').SheetContext} ctx
   */
  constructor(groupId, state, ctx) {
    this.#groupId = groupId;
    this.#ctx = ctx;
    this.element = h('div', { class: 'scene-list-view' }, [this.#empty, this.#list]);
    this.update(state);
  }

  get title() {
    return this.#name;
  }

  update(state) {
    const group = (state.groups ?? []).find((each) => each.id === this.#groupId);
    if (this.#groupId !== ALL && !group) return false;
    this.#name = group ? `${group.name} scenes` : 'Home scenes';
    const scenes = (state.scenes ?? []).filter((scene) => scene.groupId === this.#groupId).sort(byName);
    reconcile(this.#list, this.#rows, scenes, {
      keyOf: (scene) => scene.id,
      create: (scene) => {
        const row = new SceneRow(scene, this.#ctx.api);
        row.update(scene);
        return row;
      },
      update: (row, scene) => row.update(scene),
    });
    this.#empty.hidden = scenes.length > 0;
    return true;
  }
}

class SceneRow {
  #name;
  #capture = h('button', {
    type: 'button',
    class: 'button button-secondary',
    textContent: 'Update to current lights',
  });
  #message = h('p', { class: 'message scene-message', attrs: { role: 'status' } });
  #delete;

  /** @param {object} scene @param {import('./api-client.js').ApiClient} api */
  constructor(scene, api) {
    const { id } = scene;
    this.#name = new NameField({ label: 'Scene name', onSave: (name) => api.update('scenes', id, { name }) });
    this.#capture.addEventListener('click', async () => {
      if (this.#capture.disabled) return;
      this.#capture.disabled = true;
      this.#message.textContent = '';
      try {
        await api.update('scenes', id, { states: null });
        this.#message.textContent = 'Saved the lights as they are now.';
      } catch (err) {
        this.#message.textContent = err.message;
      } finally {
        this.#capture.disabled = false;
      }
    });
    this.#delete = new Form(this.#deleteSpec(scene), () => api.remove('scenes', id));
    this.#delete.element.classList.add('form-danger');
    this.element = h('section', { class: 'scene-item' }, [
      this.#name.element,
      h('div', { class: 'scene-actions' }, [this.#capture, this.#delete.element]),
      this.#message,
    ]);
  }

  update(scene) {
    this.#name.update(scene.name);
    this.#delete.update(this.#deleteSpec(scene));
  }

  #deleteSpec(scene) {
    return { label: 'Delete', confirm: `Delete ${scene.name}? The lights stay as they are.` };
  }
}
