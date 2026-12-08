import { byName, h, reconcile } from './dom.js';
import { IntegrationCard } from './integration-card.js';
import { RoomPanel } from './room-panel.js';
import { SceneChips } from './scene-chips.js';
import { ALL, isLit } from './targets.js';
import { TileDrag } from './tile-drag.js';
import { TileGrid } from './tile-grid.js';

/**
 * The Home screen: the summary line with "All off" and "…" (every light's sheet), the home's
 * scenes, integration cards while one needs a person, room panels, zones and lights in no room. Everything is built
 * once and updated in place from each new state. A light's tile can be dragged to another room (see TileDrag). Integrations that are fine live in Settings.
 */
export class HomeView {
  #summary;
  #allOff;
  #allMore;
  #holdMs;
  #handlers;

  #homeScenes;
  #attention = h('div', { class: 'integrations' });
  #empty = h('p', { class: 'notice', hidden: true, textContent: 'No lights yet.' });
  #rooms = h('div', { class: 'rooms' });
  #roomPanels = new Map();
  #zoneSection;
  #zones = h('div', { class: 'zones' });
  #zonePanels = new Map();
  #looseSection;
  #looseTitle = h('h2', { class: 'section-title' });
  #looseHint = h('p', {
    class: 'drop-hint',
    hidden: true,
    textContent: 'Drop a light here to take it out of its room.',
  });
  #looseGrid;
  #looseCount = 0;
  #drag;
  #cards = new Map();

  /**
   * @param {object} options
   * @param {Document} options.root
   * @param {number} options.holdMs see HeldInput
   * @param {(target: {kind: 'device'|'group', id: string}, change: object) => void} options.onChange
   * @param {(target: {kind: 'device'|'group', id: string}) => void} options.onOpen opens the sheet
   * @param {(integration: string, action: string, values: object) => Promise<void>} options.onIntegrationAction
   * @param {(sceneId: string) => void} options.onRecall
   * @param {(groupId: string, name: string) => Promise<void>} options.onSaveScene
   * @param {(deviceId: string, from: string, to: string) => void} options.onMoveLight a light's tile
   *   was dragged from one room to another; '' is no room
   * @param {number} [options.pickUpMs] see TileDrag
   */
  constructor({
    root,
    holdMs,
    onChange,
    onOpen,
    onIntegrationAction,
    onRecall,
    onSaveScene,
    onMoveLight,
    pickUpMs,
  }) {
    this.#holdMs = holdMs;
    this.#handlers = { onChange, onOpen, onIntegrationAction, onRecall, onSaveScene };
    this.#homeScenes = new SceneChips({
      label: 'Scenes for the whole home',
      onRecall,
      onSave: (name) => onSaveScene(ALL, name),
      onStop: () => onChange({ kind: 'group', id: ALL }, { loop: null }),
    });
    this.#homeScenes.element.classList.add('home-scenes');
    this.#summary = root.getElementById('summary');
    this.#allOff = root.getElementById('all-off');
    this.#allOff.addEventListener('click', () => this.#switchAllOff());
    this.#allMore = root.getElementById('all-more');
    this.#allMore.addEventListener('click', () => onOpen({ kind: 'group', id: ALL }));

    this.#looseGrid = new TileGrid({
      holdMs,
      onDeviceChange: (device, change) => onChange({ kind: 'device', id: device.id }, change),
      onDeviceOpen: (device) => onOpen({ kind: 'device', id: device.id }),
    });
    // Lights in no room: also where a dragged tile lands to leave its room.
    this.#looseSection = h('section', { class: 'section', hidden: true }, [
      this.#looseTitle,
      this.#looseHint,
      this.#looseGrid.element,
    ]);
    this.#looseSection.dataset.drop = '';
    this.#zoneSection = h('section', { class: 'section', hidden: true }, [
      h('h2', { class: 'section-title', textContent: 'Zones' }),
      this.#zones,
    ]);
    this.element = h('div', { class: 'home' }, [
      this.#attention,
      this.#homeScenes.element,
      this.#empty,
      this.#rooms,
      this.#looseSection,
      this.#zoneSection,
    ]);
    this.#drag = new TileDrag({
      element: this.element,
      pickUpMs,
      onDrop: onMoveLight,
      onLift: () => this.#showDropPlaces(true),
      onEnd: () => this.#showDropPlaces(false),
    });
  }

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

    const scenes = [...(state.scenes ?? [])].sort(byName);
    const scenesOf = (groupId) => scenes.filter((scene) => scene.groupId === groupId);
    this.#renderPanels(this.#rooms, this.#roomPanels, rooms, membersOf, partsOf, scenesOf);
    this.#renderPanels(this.#zones, this.#zonePanels, zones, membersOf, partsOf, scenesOf);
    this.#zoneSection.hidden = zones.length === 0;
    this.#looseGrid.update(loose, partsOf);
    this.#looseCount = loose.length;
    this.#looseSection.hidden = loose.length === 0 && !this.#drag.dragging;
    this.#looseTitle.textContent = rooms.length === 0 ? 'Lights' : 'Other lights';

    const integrations = state.integrations ?? [];
    this.#renderCards(integrations, top.length === 0);
    this.#empty.hidden = top.length > 0 || integrations.some((integration) => integration.status !== 'ok');

    const lights = top.filter((device) => device.kind === 'light');
    this.#homeScenes.update(
      scenesOf(ALL),
      lights.some((light) => light.state.loop),
    );
    this.#homeScenes.element.hidden = lights.length === 0;
    this.#summary.textContent = summarize(lights);
    this.#allOff.hidden = lights.length === 0;
    this.#allMore.hidden = !lights.some((light) => Object.keys(light.capabilities).length > 1);
  }

  /** Stops protecting recent changes, e.g. after a command failed, so the next render shows the truth. */
  release() {
    for (const card of this.#controlCards()) card.release();
  }

  /** While a tile is up, "Other lights" shows even when empty, as the way out of every room. */
  #showDropPlaces(dragging) {
    this.#looseHint.hidden = !dragging;
    this.#looseSection.hidden = this.#looseCount === 0 && !dragging;
  }

  #controlCards() {
    return [...this.#roomPanels.values(), ...this.#zonePanels.values(), this.#looseGrid];
  }

  #renderPanels(container, panels, groups, membersOf, partsOf, scenesOf) {
    const { onChange, onOpen, onRecall, onSaveScene } = this.#handlers;
    reconcile(container, panels, groups, {
      keyOf: (group) => group.id,
      create: (group) => {
        const panel = new RoomPanel(group, {
          holdMs: this.#holdMs,
          onChange: (change) => onChange({ kind: 'group', id: group.id }, change),
          onDeviceChange: (device, change) => onChange({ kind: 'device', id: device.id }, change),
          onOpen: () => onOpen({ kind: 'group', id: group.id }),
          onDeviceOpen: (device) => onOpen({ kind: 'device', id: device.id }),
          scenes: { onRecall, onSave: (name) => onSaveScene(group.id, name) },
        });
        panel.update(group, membersOf(group), partsOf, scenesOf(group.id));
        return panel;
      },
      update: (panel, group) => panel.update(group, membersOf(group), partsOf, scenesOf(group.id)),
    });
  }

  /**
   * A card for each integration that needs a person, and for every integration while there are no
   * lights at all (first run). Never rebuilt while shown, since a person may be typing in it.
   */
  #renderCards(integrations, firstRun) {
    reconcile(
      this.#attention,
      this.#cards,
      integrations.filter((integration) => firstRun || integration.status !== 'ok'),
      {
        keyOf: (integration) => integration.id,
        create: (integration) => new IntegrationCard(integration, this.#handlers.onIntegrationAction),
        update: (card, integration) => card.update(integration),
      },
    );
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
