import { byName, h, reconcile } from './dom.js';
import { IntegrationCard } from './integration-card.js';
import { RoomPanel } from './room-panel.js';
import { TileGrid } from './tile-grid.js';

/** A light counts as on only while it is reachable: an unreachable one may still report on. */
const isLit = (device) => device.reachable && Boolean(device.state.on);

/**
 * The Home screen: the summary line with "All off", integration cards that need a person, room
 * panels, zones, lights in no room, and the other integrations at the bottom. Everything is built
 * once and updated in place from each new state.
 */
export class HomeView {
  #summary;
  #allOff;
  #holdMs;
  #handlers;
  #editing = false;

  #attention = h('div', { class: 'integrations' });
  #empty = h('p', { class: 'notice', hidden: true, textContent: 'No lights yet.' });
  #rooms = h('div', { class: 'rooms' });
  #roomPanels = new Map();
  #zoneSection;
  #zones = h('div', { class: 'zones' });
  #zonePanels = new Map();
  #looseSection;
  #looseTitle = h('h2', { class: 'section-title' });
  #looseGrid;
  #quietSection;
  #quiet = h('div', { class: 'integrations' });
  #cards = new Map();

  /**
   * @param {object} options
   * @param {Document} options.root
   * @param {number} options.holdMs see HeldInput
   * @param {(target: {kind: 'device'|'group', id: string}, change: object) => void} options.onChange
   * @param {(collection: 'devices'|'groups', id: string, name: string) => void} options.onRename
   * @param {(integration: string, action: string, values: object) => Promise<void>} options.onIntegrationAction
   */
  constructor({ root, holdMs, onChange, onRename, onIntegrationAction }) {
    this.#holdMs = holdMs;
    this.#handlers = { onChange, onRename, onIntegrationAction };
    this.#summary = root.getElementById('summary');
    this.#allOff = root.getElementById('all-off');
    this.#allOff.addEventListener('click', () => this.#switchAllOff());

    this.#looseGrid = new TileGrid({
      holdMs,
      onDeviceChange: (device, change) => onChange({ kind: 'device', id: device.id }, change),
      onDeviceRename: (device, name) => onRename('devices', device.id, name),
    });
    this.#looseSection = h('section', { class: 'section', hidden: true }, [
      this.#looseTitle,
      this.#looseGrid.element,
    ]);
    this.#zoneSection = h('section', { class: 'section', hidden: true }, [
      h('h2', { class: 'section-title', textContent: 'Zones' }),
      this.#zones,
    ]);
    this.#quietSection = h('section', { class: 'section', hidden: true }, [
      h('h2', { class: 'section-title', textContent: 'Integrations' }),
      this.#quiet,
    ]);
    this.element = h('div', { class: 'home' }, [
      this.#attention,
      this.#empty,
      this.#rooms,
      this.#looseSection,
      this.#zoneSection,
      this.#quietSection,
    ]);
  }

  /** Whether anything on the page has a name a person can change. */
  hasNames = false;

  /** Shows a state snapshot (see GET /api/v1/state). */
  render(state) {
    const devices = state.devices ?? [];
    // Parts are reached through their lamp, never listed by themselves.
    const top = devices.filter((device) => !device.parent).sort(byName);
    const partsOf = (id) => devices.filter((device) => device.parent === id);
    const groups = [...(state.groups ?? [])].sort(byName);
    const rooms = groups.filter((group) => group.type === 'room');
    const zones = groups.filter((group) => group.type !== 'room');
    // Filtering the sorted list keeps members in name order and drops ids the page does not have.
    const membersOf = (group) => top.filter((device) => group.deviceIds.includes(device.id));
    const inRoom = new Set(rooms.flatMap((room) => room.deviceIds));
    const loose = top.filter((device) => !inRoom.has(device.id));

    this.#renderPanels(this.#rooms, this.#roomPanels, rooms, membersOf, partsOf);
    this.#renderPanels(this.#zones, this.#zonePanels, zones, membersOf, partsOf);
    this.#zoneSection.hidden = zones.length === 0;
    this.#looseGrid.update(loose, partsOf);
    this.#looseSection.hidden = loose.length === 0;
    this.#looseTitle.textContent = rooms.length === 0 ? 'Lights' : 'Other lights';

    const integrations = state.integrations ?? [];
    this.#renderCards(integrations, top.length === 0);
    this.#empty.hidden = top.length > 0 || integrations.some((integration) => integration.status !== 'ok');

    const lights = top.filter((device) => device.kind === 'light');
    this.#summary.textContent = summarize(lights);
    this.#allOff.hidden = lights.length === 0;
    this.hasNames = top.length + groups.length > 0;
    this.setEditing(this.#editing && this.hasNames);
  }

  /** Renaming is a mode, so names can't be changed by accident. Also reaches panels created later. */
  setEditing(editing) {
    this.#editing = editing;
    for (const card of this.#controlCards()) card.setEditing(editing);
  }

  /** Stops protecting recent changes, e.g. after a command failed, so the next render shows the truth. */
  release() {
    for (const card of this.#controlCards()) card.release();
  }

  #controlCards() {
    return [...this.#roomPanels.values(), ...this.#zonePanels.values(), this.#looseGrid];
  }

  #renderPanels(container, panels, groups, membersOf, partsOf) {
    const { onChange, onRename } = this.#handlers;
    reconcile(container, panels, groups, {
      keyOf: (group) => group.id,
      create: (group) => {
        const panel = new RoomPanel(group, {
          holdMs: this.#holdMs,
          onChange: (change) => onChange({ kind: 'group', id: group.id }, change),
          onDeviceChange: (device, change) => onChange({ kind: 'device', id: device.id }, change),
          onRename: (name) => onRename('groups', group.id, name),
          onDeviceRename: (device, name) => onRename('devices', device.id, name),
        });
        panel.update(group, membersOf(group), partsOf);
        return panel;
      },
      update: (panel, group) => panel.update(group, membersOf(group), partsOf),
    });
  }

  /**
   * One card per integration, never rebuilt (a person may be typing in it). Cards that need a
   * person, and every card while there are no lights at all, go at the top; the rest wait at the
   * bottom. A card is only moved when its place changes.
   */
  #renderCards(integrations, firstRun) {
    const seen = new Set();
    for (const integration of integrations) {
      seen.add(integration.id);
      let card = this.#cards.get(integration.id);
      if (card) card.update(integration);
      else {
        card = new IntegrationCard(integration, this.#handlers.onIntegrationAction);
        this.#cards.set(integration.id, card);
      }
      const place = firstRun || integration.status !== 'ok' ? this.#attention : this.#quiet;
      if (card.element.parentElement !== place) place.append(card.element);
    }
    for (const [id, card] of this.#cards) {
      if (seen.has(id)) continue;
      card.element.remove();
      this.#cards.delete(id);
    }
    this.#quietSection.hidden = this.#quiet.children.length === 0;
  }

  /** "All off" reaches every light (not plugs), so show exactly that at once. */
  #switchAllOff() {
    this.#handlers.onChange({ kind: 'group', id: 'all' }, { on: false });
    const panels = [...this.#roomPanels.values()];
    for (const tile of [...panels.flatMap((panel) => panel.tiles), ...this.#looseGrid.tiles]) {
      if (tile.kind === 'light' && tile.reachable) tile.applyChange({ on: false });
    }
    for (const panel of panels) panel.refresh();
  }
}

function summarize(lights) {
  if (lights.length === 0) return '';
  const lit = lights.filter(isLit).length;
  if (lit === 0) return 'All lights off';
  return `${lit} of ${lights.length} ${lights.length === 1 ? 'light' : 'lights'} on`;
}
