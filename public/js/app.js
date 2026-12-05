import { CommandQueue } from './command-queue.js';
import { HomeView } from './home-view.js';
import { LiveState } from './live-state.js';
import { Toast } from './toast.js';

/** How long a control ignores live values after being touched, so a slow echo can't snap it back. */
const HOLD_MS = 3000;

/**
 * The whole page: learns state from the event stream, shows it on the Home view, and sends
 * what a person does through the command queue. Wiring only; the views do the showing.
 */
export class App {
  #api;
  #live;
  #home;
  #queue;
  #toast;
  #holdMs;
  #loading;
  #offline;
  #editButton;
  #body;
  #editing = false;
  #settleTimer = null;

  /**
   * @param {object} options
   * @param {Document} options.root
   * @param {import('./api-client.js').ApiClient} options.api
   * @param {typeof EventSource} options.EventSource
   * @param {number} [options.holdMs]
   * @param {{device: number, group: number}} [options.queueGapMs] see CommandQueue
   * @param {number} [options.retryMs] see LiveState
   */
  constructor({ root, api, EventSource, holdMs = HOLD_MS, queueGapMs, retryMs }) {
    this.#api = api;
    this.#holdMs = holdMs;
    this.#loading = root.getElementById('loading');
    this.#offline = root.getElementById('offline');
    this.#toast = new Toast(root.getElementById('toast'));
    this.#body = root.body;
    this.#editButton = root.getElementById('edit-names');
    this.#editButton.addEventListener('click', () => this.#setEditing(!this.#editing));

    this.#queue = new CommandQueue({
      send: (target, change) => this.#send(target, change),
      gapMs: queueGapMs,
      onError: (err) => this.#failed(err),
      onIdle: () => this.#renderAfterHold(),
    });
    this.#home = new HomeView({
      root,
      holdMs,
      onChange: (target, change) => this.#queue.push(target, change),
      onRename: (collection, id, name) => this.#rename(collection, id, name),
      onIntegrationAction: (integration, action, values) =>
        api.runIntegrationAction(integration, action, values),
    });
    root.getElementById('content').append(this.#home.element);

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
  }

  stop() {
    this.#live.stop();
    clearTimeout(this.#settleTimer);
    this.#toast.hide();
  }

  #render() {
    const state = this.#live.state;
    if (!state) return;
    this.#loading.hidden = true;
    this.#home.render(state);
    this.#editButton.hidden = !this.#home.hasNames;
    if (this.#editing && !this.#home.hasNames) this.#setEditing(false);
  }

  /** Renaming is a mode, switched on from the header, so names can't be changed by accident. */
  #setEditing(editing) {
    this.#editing = editing;
    this.#editButton.textContent = editing ? 'Done' : 'Rename';
    this.#editButton.setAttribute('aria-pressed', String(editing));
    this.#body.classList.toggle('is-editing', editing);
    this.#home.setEditing(editing);
  }

  /** Sends one Action. A target that did not take it is a failure the person should hear about. */
  async #send({ kind, id }, change) {
    const { results = [] } = await this.#api.act([{ [kind]: id, set: change }]);
    const failed = results.find((result) => !result.ok);
    if (failed) throw new Error(failed.error?.message ?? 'A light did not take the change.');
  }

  /** Renames are rare one-offs, so they skip the command queue. The new name arrives on the stream. */
  async #rename(collection, id, name) {
    try {
      await this.#api.update(collection, id, { name });
    } catch (err) {
      this.#failed(err);
    }
  }

  /** Show the error, stop pretending the change happened, and show the last known real state. */
  #failed(err) {
    this.#toast.show(err.message);
    this.#home.release();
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
