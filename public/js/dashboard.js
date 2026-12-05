import { AddLightCard } from './add-light-card.js';
import { CommandQueue } from './command-queue.js';
import { h, keyOf, reconcile } from './dom.js';
import { PairingCard } from './pairing-card.js';
import { ProblemCard } from './problem-card.js';
import { RoomPanel } from './room-panel.js';
import { TileGrid } from './tile-grid.js';
import { Toast } from './toast.js';

const HUE = 'hue';

/**
 * The whole page. Polls the server for a snapshot and updates the existing
 * elements in place; it never rebuilds something a person might be touching.
 */
export class Dashboard {
  #api;
  #pollMs;
  #settleMs;
  #holdMs;
  #queue;
  #toast;
  #pollTimer = null;
  #settleTimer = null;
  /** Counts refreshes so a slow, older response can't overwrite a newer one. */
  #refreshSeq = 0;
  #renderedSeq = 0;

  #body;
  #editButton;
  #editing = false;
  #summary;
  #offline;
  #loading;
  #pairing;
  #problem;
  #rooms = h('div', { class: 'rooms' });
  #roomPanels = new Map();
  #otherSection;
  #otherTitle = h('h2', { class: 'section-title' });
  #otherGrid;
  #zoneSection;
  #zones = h('div', { class: 'zones' });
  #zonePanels = new Map();
  #empty = h('p', { class: 'notice', textContent: 'No lights found on the bridge yet.', hidden: true });
  #addLight;

  /**
   * @param {object} options
   * @param {Document} options.root
   * @param {import('./api-client.js').ApiClient} options.api
   * @param {number} [options.pollMs] how often to ask the server for the current state
   * @param {number} [options.holdMs] how long a control ignores server values after being touched
   * @param {number} [options.settleMs] wait after the last command before re-reading the state
   * @param {{devices: number, groups: number}} [options.queueGapMs] see CommandQueue
   * @param {number} [options.searchMs] see AddLightCard
   */
  constructor({ root, api, pollMs = 3000, holdMs = 3000, settleMs = 600, queueGapMs, searchMs }) {
    this.#api = api;
    this.#pollMs = pollMs;
    this.#holdMs = holdMs;
    this.#settleMs = settleMs;

    this.#summary = root.getElementById('summary');
    this.#offline = root.getElementById('offline');
    this.#loading = root.getElementById('loading');
    this.#toast = new Toast(root.getElementById('toast'));
    this.#body = root.body;
    this.#editButton = root.getElementById('edit-names');
    this.#editButton.addEventListener('click', () => this.#setEditing(!this.#editing));

    this.#queue = new CommandQueue({
      send: (target, change) =>
        target.kind === 'groups'
          ? api.setGroup(target.driver, target.id, change)
          : api.setDevice(target.driver, target.id, change),
      gapMs: queueGapMs,
      onError: (err) => this.#commandFailed(err),
      onIdle: () => this.#refreshSoon(),
    });

    this.#pairing = new PairingCard({
      onPair: async (ip) => {
        await api.runAction(HUE, 'pair', { ip });
        await this.refresh();
      },
    });
    this.#problem = new ProblemCard({
      onNewAddress: async (ip) => {
        await api.runAction(HUE, 'pair', { ip });
        await this.refresh();
      },
      onReset: async () => {
        await api.runAction(HUE, 'unpair');
        await this.refresh();
      },
    });

    this.#addLight = new AddLightCard({ searchMs, onSearch: () => api.runAction(HUE, 'search') });

    this.#otherGrid = new TileGrid({
      holdMs,
      onDeviceChange: (device, change) => this.#sendDevice(device, change),
      onDeviceRename: (device, name) => this.#rename('devices', device, name),
    });
    this.#otherSection = h('section', { class: 'section', hidden: true }, [
      this.#otherTitle,
      this.#otherGrid.element,
    ]);
    this.#zoneSection = h('section', { class: 'section', hidden: true }, [
      h('h2', { class: 'section-title', textContent: 'Zones' }),
      this.#zones,
    ]);

    root
      .getElementById('content')
      .append(
        this.#pairing.element,
        this.#problem.element,
        this.#rooms,
        this.#otherSection,
        this.#zoneSection,
        this.#empty,
        this.#addLight.element,
      );
  }

  /** Starts polling. Pauses while the tab is hidden and catches up when it is shown again. */
  start() {
    this.refresh();
    this.#pollTimer = setInterval(() => {
      if (!document.hidden) this.refresh();
    }, this.#pollMs);
    document.addEventListener('visibilitychange', this.#onVisibilityChange);
  }

  stop() {
    clearInterval(this.#pollTimer);
    clearTimeout(this.#settleTimer);
    this.#addLight.stop();
    this.#toast.hide();
    document.removeEventListener('visibilitychange', this.#onVisibilityChange);
  }

  /** Fetches the current state and shows it. */
  async refresh() {
    const seq = ++this.#refreshSeq;
    let state;
    try {
      state = await this.#api.getState();
    } catch {
      if (seq > this.#renderedSeq) this.#offline.hidden = false;
      return;
    }
    if (seq < this.#renderedSeq) return;
    this.#renderedSeq = seq;
    this.#offline.hidden = true;
    this.#render(state);
  }

  #onVisibilityChange = () => {
    if (!document.hidden) this.refresh();
  };

  #render(state) {
    this.#loading.hidden = true;

    const hue = state.drivers.find((driver) => driver.id === HUE);
    const failing = state.drivers.find((driver) => driver.configured && driver.error);
    this.#pairing.visible = Boolean(hue && !hue.configured);
    this.#problem.show(failing);

    // Filtering the (already sorted) device list keeps tiles in name order within each room.
    const membersOf = (group) =>
      state.devices.filter((device) => device.driver === group.driver && group.deviceIds.includes(device.id));
    const rooms = state.groups.filter((group) => group.type === 'room');
    const zones = state.groups.filter((group) => group.type !== 'room');
    const inRoom = new Set(rooms.flatMap((room) => membersOf(room).map(keyOf)));
    const others = state.devices.filter((device) => !inRoom.has(keyOf(device)));

    this.#renderPanels(this.#rooms, this.#roomPanels, rooms, membersOf);
    this.#renderPanels(this.#zones, this.#zonePanels, zones, membersOf);
    this.#zoneSection.hidden = zones.length === 0;
    this.#otherGrid.update(others);
    this.#otherSection.hidden = others.length === 0;
    this.#otherTitle.textContent = rooms.length === 0 ? 'Lights' : 'Other lights';

    const configured = state.drivers.some((driver) => driver.configured);
    this.#empty.hidden = !configured || Boolean(failing) || state.devices.length > 0;
    this.#summary.textContent = summarize(state.devices);
    this.#addLight.visible = Boolean(hue?.configured) && !failing;
    this.#addLight.update(state.devices);

    const nothingToRename = state.devices.length + state.groups.length === 0;
    this.#editButton.hidden = nothingToRename;
    // Also reaches panels that were only just created.
    this.#setEditing(this.#editing && !nothingToRename);
  }

  /** Renaming is a mode, switched on from the header, so names can't be changed by accident. */
  #setEditing(editing) {
    this.#editing = editing;
    this.#editButton.textContent = editing ? 'Done' : 'Rename';
    this.#editButton.setAttribute('aria-pressed', String(editing));
    this.#body.classList.toggle('is-editing', editing);
    for (const card of [...this.#roomPanels.values(), ...this.#zonePanels.values(), this.#otherGrid]) {
      card.setEditing(editing);
    }
  }

  #renderPanels(container, panels, groups, membersOf) {
    reconcile(container, panels, groups, {
      keyOf,
      create: (group) =>
        new RoomPanel(group, membersOf(group), {
          holdMs: this.#holdMs,
          onChange: (change) =>
            this.#queue.push({ kind: 'groups', driver: group.driver, id: group.id }, change),
          onDeviceChange: (device, change) => this.#sendDevice(device, change),
          onRename: (name) => this.#rename('groups', group, name),
          onDeviceRename: (device, name) => this.#rename('devices', device, name),
        }),
      update: (panel, group) => panel.update(group, membersOf(group)),
    });
  }

  #sendDevice(device, change) {
    this.#queue.push({ kind: 'devices', driver: device.driver, id: device.id }, change);
  }

  /** Renames are rare one-offs, so they skip the command queue. */
  async #rename(kind, item, name) {
    try {
      if (kind === 'groups') await this.#api.renameGroup(item.driver, item.id, name);
      else await this.#api.renameDevice(item.driver, item.id, name);
    } catch (err) {
      this.#commandFailed(err);
    }
    await this.refresh();
  }

  /** Show the error, stop pretending the change happened, and re-read the real state. */
  #commandFailed(err) {
    this.#toast.show(err.message);
    for (const card of [...this.#roomPanels.values(), ...this.#zonePanels.values(), this.#otherGrid]) {
      card.release();
    }
  }

  /** Re-reads the state shortly after commands stop, once the lights have settled. */
  #refreshSoon() {
    clearTimeout(this.#settleTimer);
    this.#settleTimer = setTimeout(() => this.refresh(), this.#settleMs);
  }
}

function summarize(devices) {
  if (devices.length === 0) return '';
  const lit = devices.filter((device) => device.on && device.reachable).length;
  if (lit === 0) return 'All lights off';
  return `${lit} of ${devices.length} ${devices.length === 1 ? 'light' : 'lights'} on`;
}
