import { h } from './dom.js';

/**
 * @typedef {object} SheetView what a sheet shows: built once, then kept up to date
 * @property {string} title
 * @property {HTMLElement} element
 * @property {(state: object) => boolean} update takes a new snapshot; false when its thing is gone
 * @property {() => void} [release] stops holding values the person set, e.g. after a failed command
 * @property {string} [closeLabel] "Done" unless closing throws work away (then "Cancel")
 */

/**
 * The one sheet: a bottom sheet on a phone, centred on a wide screen. It is a plain element with
 * role="dialog", shown and hidden with the `hidden` attribute, not a <dialog>, so every behaviour
 * (Escape, the backdrop, focus, `inert` behind) is ours and can be tested. Views can be drilled
 * into and back out of; a live update never rebuilds a view, only updates it.
 */
export class Sheet {
  #document;
  #behind;
  #layer;
  #panel;
  #title = h('h2', { class: 'sheet-title', id: 'sheet-title' });
  #back = h('button', { type: 'button', class: 'sheet-back', textContent: 'Back', hidden: true });
  #body = h('div', { class: 'sheet-body' });
  /** @type {SheetView[]} the view shown is the last */
  #stack = [];
  #returnFocus = null;
  #close = h('button', { type: 'button', class: 'sheet-close', textContent: 'Done' });

  /**
   * @param {object} options
   * @param {Document} options.document
   * @param {HTMLElement} options.behind the page content, made inert while the sheet is open
   */
  constructor({ document, behind }) {
    this.#document = document;
    this.#behind = behind;
    const close = this.#close;
    this.#panel = h(
      'div',
      {
        class: 'sheet',
        tabIndex: -1,
        attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sheet-title' },
      },
      [h('header', { class: 'sheet-head' }, [this.#back, this.#title, close]), this.#body],
    );
    const backdrop = h('div', { class: 'sheet-backdrop' });
    this.#layer = h('div', { class: 'sheet-layer', hidden: true }, [backdrop, this.#panel]);
    document.body.append(this.#layer);

    backdrop.addEventListener('click', () => this.close());
    close.addEventListener('click', () => this.close());
    this.#back.addEventListener('click', () => this.back());
  }

  get isOpen() {
    return !this.#layer.hidden;
  }

  /** @returns {SheetView|undefined} */
  get view() {
    return this.#stack.at(-1);
  }

  /** Shows `view` as the whole sheet, replacing whatever it showed. */
  open(view) {
    if (!this.isOpen) {
      this.#returnFocus = this.#document.activeElement;
      this.#layer.hidden = false;
      this.#behind.setAttribute('inert', '');
      this.#document.documentElement.classList.add('has-sheet');
      this.#document.addEventListener('keydown', this.#onKey);
    }
    this.#stack = [view];
    this.#show();
    this.#panel.focus();
  }

  /** Drills into `view`; Back returns to the one before. */
  push(view) {
    if (!this.isOpen) return this.open(view);
    this.#stack.push(view);
    this.#show();
    this.#back.focus();
  }

  back() {
    if (this.#stack.length <= 1) return this.close();
    this.#stack.pop();
    this.#show();
    this.#panel.focus();
  }

  close() {
    if (!this.isOpen) return;
    this.#layer.hidden = true;
    this.#behind.removeAttribute('inert');
    this.#document.documentElement.classList.remove('has-sheet');
    this.#document.removeEventListener('keydown', this.#onKey);
    this.#stack = [];
    this.#body.replaceChildren();
    this.#returnFocus?.focus?.();
    this.#returnFocus = null;
  }

  /** Passes a new snapshot to every open view. A view whose thing is gone goes, with what was drilled in from it. */
  update(state) {
    if (!this.isOpen) return;
    const gone = this.#stack.findIndex((view) => !view.update(state));
    if (gone === 0) return this.close();
    if (gone > 0) {
      this.#stack.length = gone;
      this.#show();
    } else {
      this.#title.textContent = this.view.title;
    }
  }

  release() {
    for (const view of this.#stack) view.release?.();
  }

  #show() {
    const view = this.view;
    this.#title.textContent = view.title;
    this.#close.textContent = view.closeLabel ?? 'Done';
    this.#back.hidden = this.#stack.length < 2;
    if (this.#body.firstChild !== view.element) this.#body.replaceChildren(view.element);
    this.#body.scrollTop = 0;
  }

  #onKey = (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    this.close();
  };
}
