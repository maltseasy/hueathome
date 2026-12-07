import { byName, h, reconcile } from './dom.js';
import { Form } from './form.js';
import { IntegrationCard } from './integration-card.js';

const MS_PER_MINUTE = 60000;
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** An error shown at one field of a form (see Form). */
const fieldError = (field, message) => Object.assign(new Error(message), { field });

/**
 * Turns what was typed in the Home form into a PATCH /home body. Blank location clears it; blank
 * time zone or away delay leaves them as they are.
 */
export function homeChanges({ latitude, longitude, timeZone, awayDelayMs }) {
  const number = (text, field, label) => {
    if (text === '') return null;
    const value = Number(text.replace(',', '.'));
    if (!Number.isFinite(value)) throw fieldError(field, `${label} must be a number, like 43.65.`);
    return value;
  };
  const changes = {
    latitude: number(latitude, 'latitude', 'Latitude'),
    longitude: number(longitude, 'longitude', 'Longitude'),
  };
  if (timeZone) changes.timeZone = timeZone;
  if (awayDelayMs) {
    const minutes = Number(awayDelayMs);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 30) {
      throw fieldError('awayDelayMs', 'Away delay must be a whole number of minutes from 1 to 30.');
    }
    changes.awayDelayMs = minutes * MS_PER_MINUTE;
  }
  return changes;
}

/** "Today: sunrise 07:34, sunset 16:40", or why there are no sun times. */
export function sunText(home) {
  if (home.latitude === null || home.latitude === undefined) {
    return 'Without a location, automations at sunrise or sunset and "It is dark" cannot run.';
  }
  if (!home.sunriseAt || !home.sunsetAt) return 'Today the sun does not rise or set here.';
  const time = (iso) =>
    new Intl.DateTimeFormat('en-GB', { timeZone: home.timeZone, hour: '2-digit', minute: '2-digit' }).format(
      Date.parse(iso),
    );
  return `Today: sunrise ${time(home.sunriseAt)}, sunset ${time(home.sunsetAt)}.`;
}

/**
 * The Settings screen: every integration's card (always here; Home shows one only while it needs
 * a person), rooms and zones (each opens its details in the sheet), and the home's location,
 * time zone and away delay. Built once and updated in place.
 */
export class SettingsView {
  #cards = new Map();
  #integrations = h('div', { class: 'integrations' });
  #groupRows = new Map();
  #groupList = h('div', { class: 'group-list' });
  #noGroups = h('p', { class: 'muted', textContent: 'No rooms yet.' });
  #home;
  #sun = h('p', { class: 'field-hint home-sun' });
  #onIntegrationAction;
  #onOpenGroup;

  /**
   * @param {object} options
   * @param {(integration: string, action: string, values: object) => Promise<void>} options.onIntegrationAction
   * @param {(id: string|null) => void} options.onOpenGroup a group's details, or null for a new one
   * @param {(changes: object) => Promise<void>} options.onSaveHome
   */
  constructor({ onIntegrationAction, onOpenGroup, onSaveHome }) {
    this.#onIntegrationAction = onIntegrationAction;
    this.#onOpenGroup = onOpenGroup;
    const add = h('button', {
      type: 'button',
      class: 'button button-secondary',
      textContent: 'New room or zone',
    });
    add.addEventListener('click', () => onOpenGroup(null));
    this.#home = new Form(this.#homeSpec({}), (values) => onSaveHome(homeChanges(values)));
    this.element = h('div', { class: 'settings' }, [
      section('Integrations', this.#integrations),
      section('Rooms and zones', this.#noGroups, this.#groupList, add),
      section('Home', this.#sun, this.#home.element),
    ]);
  }

  render(state) {
    reconcile(this.#integrations, this.#cards, state.integrations ?? [], {
      keyOf: (integration) => integration.id,
      create: (integration) => new IntegrationCard(integration, this.#onIntegrationAction),
      update: (card, integration) => card.update(integration),
    });
    // Rooms first, then zones, each in name order.
    const groups = [...(state.groups ?? [])].sort((a, b) =>
      a.type === b.type ? byName(a, b) : a.type === 'room' ? -1 : 1,
    );
    const known = new Set((state.devices ?? []).map((device) => device.id));
    reconcile(this.#groupList, this.#groupRows, groups, {
      keyOf: (group) => group.id,
      create: (group) => {
        const row = new GroupRow(() => this.#onOpenGroup(group.id));
        row.update(group, known);
        return row;
      },
      update: (row, group) => row.update(group, known),
    });
    this.#noGroups.hidden = groups.length > 0;
    this.#home.update(this.#homeSpec(state.home ?? {}));
    this.#sun.textContent = sunText(state.home ?? {});
  }

  #homeSpec(home) {
    const text = (value) => (value === null || value === undefined ? '' : String(value));
    return {
      label: 'Save',
      fields: [
        {
          name: 'latitude',
          label: 'Latitude',
          placeholder: 'For example 43.65',
          hint: 'Kept to two decimals, about a kilometre: enough for sunrise and sunset.',
          inputMode: 'decimal',
          value: text(home.latitude),
        },
        {
          name: 'longitude',
          label: 'Longitude',
          placeholder: 'For example -79.38',
          inputMode: 'decimal',
          value: text(home.longitude),
        },
        {
          name: 'timeZone',
          label: 'Time zone',
          placeholder: 'For example Europe/London',
          value: text(home.timeZone),
        },
        {
          name: 'awayDelayMs',
          label: 'Away delay, in minutes',
          hint: 'How long after everyone has left before the home counts as empty.',
          inputMode: 'numeric',
          value: home.awayDelayMs ? String(home.awayDelayMs / MS_PER_MINUTE) : '',
        },
      ],
    };
  }
}

function section(title, ...children) {
  return h('section', { class: 'section settings-section' }, [
    h('h2', { class: 'section-title', textContent: title }),
    ...children,
  ]);
}

/** One room or zone in the list: its name, type and light count. Opens its details. */
class GroupRow {
  #name = h('span', { class: 'row-title' });
  #detail = h('span', { class: 'row-detail' });

  constructor(onOpen) {
    this.element = h('button', { type: 'button', class: 'row-button group-row' }, [this.#name, this.#detail]);
    this.element.addEventListener('click', onOpen);
  }

  update(group, known) {
    const count = group.deviceIds.filter((id) => known.has(id)).length;
    this.#name.textContent = group.name;
    this.#detail.textContent = `${group.type === 'room' ? 'Room' : 'Zone'} · ${plural(count, 'light')}`;
  }
}
