import { h, reconcile } from './dom.js';
import { HeldInput } from './held-input.js';

/**
 * A lamp's parts, one row each: the name (tap to open that part in the same sheet) and its
 * switch. A part is lit only while its lamp is on, so while the lamp is off its parts show as off.
 */
export class PartsList {
  element = h('div', { class: 'parts' });
  #rows = new Map();
  #holdMs;
  #onToggle;
  #onOpen;

  /**
   * @param {object} options
   * @param {number} options.holdMs
   * @param {(part: object, on: boolean) => void} options.onToggle
   * @param {(part: object) => void} options.onOpen
   */
  constructor({ holdMs, onToggle, onOpen }) {
    this.#holdMs = holdMs;
    this.#onToggle = onToggle;
    this.#onOpen = onOpen;
  }

  /** @param {object[]} parts in display order @param {boolean} lampOn */
  update(parts, lampOn) {
    reconcile(this.element, this.#rows, parts, {
      keyOf: (part) => part.id,
      create: (part) => {
        const row = new PartRow({ holdMs: this.#holdMs, onToggle: this.#onToggle, onOpen: this.#onOpen });
        row.update(part, lampOn);
        return row;
      },
      update: (row, part) => row.update(part, lampOn),
    });
  }

  release() {
    for (const row of this.#rows.values()) row.power.release();
  }
}

class PartRow {
  #part;
  #name = h('span', { class: 'part-name' });
  #status = h('span', { class: 'part-status' });

  constructor({ holdMs, onToggle, onOpen }) {
    const input = h('input', { type: 'checkbox', class: 'switch-input', attrs: { role: 'switch' } });
    this.power = new HeldInput(input, { holdMs, onInput: (on) => onToggle(this.#part, on) });
    const open = h('button', { type: 'button', class: 'part-open' }, [this.#name, this.#status]);
    open.addEventListener('click', () => onOpen(this.#part));
    this.element = h('div', { class: 'part-row' }, [
      open,
      h('label', { class: 'switch' }, [input, h('span', { class: 'switch-track' })]),
    ]);
  }

  update(part, lampOn) {
    this.#part = part;
    const on = Boolean(lampOn && part.state.on);
    this.power.sync(on);
    this.power.element.disabled = !part.reachable;
    this.power.element.setAttribute('aria-label', `${part.name} power`);
    this.#name.textContent = part.name;
    this.#status.textContent = !part.reachable
      ? 'Unreachable'
      : on
        ? `${part.state.brightness ?? 100}%`
        : 'Off';
  }
}
