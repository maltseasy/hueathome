import { describeAutomation, nextRunText } from './describe.js';
import { byName, h, reconcile } from './dom.js';

/**
 * The Automations screen: a card per automation (its name, what it does in a sentence, when it
 * runs next, and a switch), and "New automation". Tapping a card opens it in the sheet. Built
 * once and updated in place.
 */
export class AutomationsView {
  #cards = new Map();
  #list = h('div', { class: 'automation-list' });
  #empty = h('p', {
    class: 'notice automations-empty',
    textContent: 'No automations yet. They switch lights at a time, at sunrise or sunset, or after a timer.',
  });
  #onOpen;
  #onToggle;

  /**
   * @param {object} options
   * @param {(id: string|null) => void} options.onOpen an automation in the editor, or null for a new one
   * @param {(id: string, enabled: boolean) => Promise<void>} options.onToggle
   */
  constructor({ onOpen, onToggle }) {
    this.#onOpen = onOpen;
    this.#onToggle = onToggle;
    const add = h('button', {
      type: 'button',
      class: 'button new-automation',
      textContent: 'New automation',
    });
    add.addEventListener('click', () => onOpen(null));
    this.element = h('div', { class: 'automations' }, [this.#empty, this.#list, add]);
  }

  /** @param {object} state @param {number} nowMs the countdowns and "today" are worked out from it */
  render(state, nowMs) {
    const automations = [...(state.automations ?? [])].sort(byName);
    reconcile(this.#list, this.#cards, automations, {
      keyOf: (automation) => automation.id,
      create: (automation) => new AutomationCard(automation.id, this.#onOpen, this.#onToggle),
      update: () => {},
    });
    for (const automation of automations) this.#cards.get(automation.id).update(automation, state, nowMs);
    this.#empty.hidden = automations.length > 0;
  }
}

/** One automation: opens in the sheet when tapped; its switch turns it on or off. */
class AutomationCard {
  #name = h('span', { class: 'automation-name' });
  #sentence = h('span', { class: 'automation-sentence' });
  #next = h('span', { class: 'automation-next' });
  #switch = h('input', {
    type: 'checkbox',
    class: 'switch-input',
    attrs: { role: 'switch' },
  });
  /** The value the person set, kept until the server agrees or the request fails. */
  #wanted = null;

  constructor(id, onOpen, onToggle) {
    const open = h('button', { type: 'button', class: 'automation-open' }, [
      this.#name,
      this.#sentence,
      this.#next,
    ]);
    open.addEventListener('click', () => onOpen(id));
    this.#switch.addEventListener('change', async () => {
      const enabled = this.#switch.checked;
      this.#wanted = enabled;
      try {
        await onToggle(id, enabled);
      } catch {
        this.#switch.checked = !enabled;
      } finally {
        this.#wanted = null;
      }
    });
    this.element = h('div', { class: 'card automation-card' }, [
      open,
      h('label', { class: 'switch' }, [this.#switch, h('span', { class: 'switch-track' })]),
    ]);
  }

  update(automation, state, nowMs) {
    this.#name.textContent = automation.name;
    this.#sentence.textContent = describeAutomation(automation, state);
    const next = nextRunText(automation, state.home ?? {}, nowMs);
    this.#next.textContent = next;
    this.#next.classList.toggle('is-warning', next === 'Set your location in Settings');
    this.#switch.setAttribute('aria-label', `${automation.name} on`);
    if (this.#wanted === null) this.#switch.checked = automation.enabled;
    this.element.classList.toggle('is-off', !automation.enabled);
  }
}
