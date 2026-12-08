import { AutomationSheet } from './automation-sheet.js';
import { AutomationsView } from './automations-view.js';
import { CommandQueue } from './command-queue.js';
import { GroupSheet } from './group-sheet.js';
import { HomeView } from './home-view.js';
import { LightSheet } from './light-sheet.js';
import { LiveState } from './live-state.js';
import { SettingsView } from './settings-view.js';
import { Sheet } from './sheet.js';
import { Toast } from './toast.js';

/** How long a control ignores live values after being touched, so a slow echo can't snap it back. */
const HOLD_MS = 3000;
/** How often the automation cards' "today", "tomorrow" and timer countdowns are worked out again. */
const CLOCK_TICK_MS = 30_000;

/**
 * The whole page: learns state from the event stream, shows it on the Home, Automations and Settings screens
 * and in the sheet, and sends what a person does through the command queue. Wiring only; the
 * views do the showing.
 */
export class App {
  #live;
  #home;
  #automations;
  #settings;
  #now;
  #clockTimer = null;
  #sheet;
  #queue;
  #toast;
  #holdMs;
  #loading;
  #offline;
  #tabs;
  #screens;
  #settleTimer = null;

  /**
   * @param {object} options
   * @param {Document} options.root
   * @param {import('./api-client.js').ApiClient} options.api
   * @param {typeof EventSource} options.EventSource
   * @param {number} [options.holdMs]
   * @param {{device: number, group: number}} [options.queueGapMs] see CommandQueue
   * @param {number} [options.retryMs] see LiveState
   * @param {() => number} [options.now] the time, for "Next: tomorrow 06:30" and countdowns
   * @param {number} [options.pickUpMs] see TileDrag
   */
  constructor({
    root,
    api,
    EventSource,
    holdMs = HOLD_MS,
    queueGapMs,
    retryMs,
    now = () => Date.now(),
    pickUpMs,
  }) {
    this.#holdMs = holdMs;
    this.#now = now;
    this.#loading = root.getElementById('loading');
    this.#offline = root.getElementById('offline');
    this.#toast = new Toast(root.getElementById('toast'));

    this.#queue = new CommandQueue({
      send: (target, change) => this.#send(api, target, change),
      gapMs: queueGapMs,
      onError: (err) => this.#failed(err),
      onIdle: () => this.#renderAfterHold(),
    });
    this.#sheet = new Sheet({ document: root, behind: root.querySelector('.app') });
    /** @type {import('./light-sheet.js').SheetContext} */
    const ctx = {
      holdMs,
      api,
      send: (target, change) => this.#queue.push(target, change),
      push: (view) => this.#sheet.push(view),
      back: () => this.#sheet.back(),
    };
    const integrationAction = (integration, action, values) =>
      api.runIntegrationAction(integration, action, values);

    this.#home = new HomeView({
      root,
      holdMs,
      onChange: (target, change) => this.#queue.push(target, change),
      onOpen: (target) => this.#sheet.open(new LightSheet(target, this.#live.state, ctx)),
      onIntegrationAction: integrationAction,
      onRecall: (id) => this.#recall(api, id),
      onSaveScene: async (groupId, name) => {
        await api.create('scenes', { name, groupId });
      },
      onMoveLight: (deviceId, from, to) => this.#moveLight(api, deviceId, from, to),
      pickUpMs,
    });
    root.getElementById('content').append(this.#home.element);
    this.#automations = new AutomationsView({
      onOpen: (id) => this.#sheet.open(new AutomationSheet(id, this.#live.state, ctx)),
      onToggle: async (id, enabled) => {
        try {
          await api.update('automations', id, { enabled });
        } catch (err) {
          this.#toast.show(err.message);
          throw err;
        }
      },
    });
    root.getElementById('automations').append(this.#automations.element);
    this.#settings = new SettingsView({
      onIntegrationAction: integrationAction,
      onOpenGroup: (id) => this.#sheet.open(new GroupSheet(id, this.#live.state, ctx)),
      onSaveHome: (changes) => api.updateHome(changes),
    });
    root.getElementById('settings').append(this.#settings.element);

    this.#tabs = [...root.querySelectorAll('.tabbar-button')];
    this.#screens = this.#tabs.map((tab) => root.getElementById(`screen-${tab.dataset.screen}`));
    for (const tab of this.#tabs) tab.addEventListener('click', () => this.#showScreen(tab));

    this.#live = new LiveState({
      EventSource,
      document: root,
      retryMs,
      onUpdate: () => this.#render(),
      onConnection: (online) => {
        this.#offline.hidden = online;
      },
    });
  }

  start() {
    this.#live.start();
    this.#clockTimer = setInterval(() => {
      if (this.#live.state) this.#automations.render(this.#live.state, this.#now());
    }, CLOCK_TICK_MS);
  }

  stop() {
    this.#live.stop();
    this.#sheet.close();
    clearTimeout(this.#settleTimer);
    clearInterval(this.#clockTimer);
    this.#toast.hide();
  }

  #render() {
    const state = this.#live.state;
    if (!state) return;
    this.#loading.hidden = true;
    this.#home.render(state);
    this.#automations.render(state, this.#now());
    this.#settings.render(state);
    this.#sheet.update(state);
  }

  /** Screens are built once and only hidden, so each keeps its scroll and anything typed in it. */
  #showScreen(chosen) {
    this.#tabs.forEach((tab, index) => {
      const selected = tab === chosen;
      if (selected) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
      this.#screens[index].hidden = !selected;
    });
  }

  /** Sends one Action. A target that did not take it is a failure the person should hear about. */
  async #send(api, { kind, id }, change) {
    const { results = [] } = await api.act([{ [kind]: id, set: change }]);
    const failed = results.find((result) => !result.ok);
    if (failed) throw new Error(failed.error?.message ?? 'A light did not take the change.');
  }

  /** Recalls a scene; a light that did not take it is a failure the person should hear about. */
  async #recall(api, id) {
    try {
      const { results = [] } = await api.act([{ scene: id }]);
      const failed = results.find((result) => !result.ok);
      if (failed) this.#toast.show(failed.error?.message ?? 'A light did not take the scene.');
    } catch (err) {
      this.#toast.show(err.message);
    }
  }

  /**
   * Moves a light to another room, or out of its room (`to` is ''). Joining a room takes a light out
   * of its old one on the server, so only one room is written either way.
   */
  async #moveLight(api, deviceId, from, to) {
    const room = this.#live.state?.groups?.find((group) => group.id === (to || from));
    if (!room) return;
    const deviceIds = to
      ? [...room.deviceIds.filter((id) => id !== deviceId), deviceId]
      : room.deviceIds.filter((id) => id !== deviceId);
    try {
      await api.update('groups', room.id, { deviceIds });
    } catch (err) {
      this.#toast.show(err.message);
    }
  }

  /** Show the error, stop pretending the change happened, and show the last known real state. */
  #failed(err) {
    this.#toast.show(err.message);
    this.#home.release();
    this.#sheet.release();
    this.#render();
  }

  /**
   * Controls touched by the person keep their value for a while; if no live update follows,
   * show the real state once that hold is over.
   */
  #renderAfterHold() {
    clearTimeout(this.#settleTimer);
    this.#settleTimer = setTimeout(() => this.#render(), this.#holdMs + 1);
  }
}
