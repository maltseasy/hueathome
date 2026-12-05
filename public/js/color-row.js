import { h, reconcile } from './dom.js';

/**
 * A row of chips, each painted in a colour, of which one is selected: a gradient's stops, or a
 * room's lights. The selected chip is what the controls under it edit. Chips are reused as items
 * come and go, so a live update never moves the selection or rebuilds a chip being tapped.
 */
export class ColorRow {
  #chips = new Map();
  #list = h('div', { class: 'chip-list' });
  #selected = null;
  #onSelect;

  /**
   * @param {object} options
   * @param {string} options.label spoken name of the row
   * @param {(key: string) => void} options.onSelect the person picked a chip
   * @param {HTMLElement[]} [options.extra] buttons after the chips, e.g. "Add a stop"
   */
  constructor({ label, onSelect, extra = [] }) {
    this.#onSelect = onSelect;
    this.element = h('div', { class: 'chip-row', attrs: { role: 'group', 'aria-label': label } }, [
      this.#list,
      ...extra,
    ]);
  }

  /** The key of the selected chip. */
  get selected() {
    return this.#selected;
  }

  /**
   * @param {{key: string, label: string, color?: string|null, off?: boolean}[]} items in order;
   *   when the selected one is gone, the first is selected
   */
  update(items) {
    reconcile(this.#list, this.#chips, items, {
      keyOf: (item) => item.key,
      create: (item) => {
        const chip = new Chip(item.key, () => {
          this.select(item.key);
          this.#onSelect(item.key);
        });
        chip.update(item);
        return chip;
      },
      update: (chip, item) => chip.update(item),
    });
    if (!this.#chips.has(this.#selected)) this.select(items[0]?.key ?? null);
  }

  select(key) {
    this.#selected = key;
    for (const [each, chip] of this.#chips) chip.setSelected(each === key);
  }
}

class Chip {
  #dot = h('span', { class: 'chip-dot', attrs: { 'aria-hidden': 'true' } });
  #text = h('span', { class: 'chip-text' });

  constructor(key, onClick) {
    this.element = h('button', { type: 'button', class: 'chip', attrs: { 'aria-pressed': 'false' } }, [
      this.#dot,
      this.#text,
    ]);
    this.element.dataset.key = key;
    this.element.addEventListener('click', onClick);
  }

  update({ label, color = null, off = false }) {
    this.#text.textContent = label;
    this.#dot.hidden = color === null;
    if (color) this.#dot.style.background = color;
    this.element.classList.toggle('is-off', off);
  }

  setSelected(selected) {
    this.element.setAttribute('aria-pressed', String(selected));
  }
}
