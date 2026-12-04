import { h, keyOf } from './dom.js';

/** The bridge looks for 40 seconds; the rest is for a late find to reach the page by polling. */
const SEARCH_MS = 60_000;

const IDLE_LABEL = 'Search for new lights';

/** Pairs new bulbs with the bridge, so the maker's own app is never needed. */
export class AddLightCard {
  #button = h('button', { type: 'button', class: 'button button-secondary', textContent: IDLE_LABEL });
  #progress = h('p', { class: 'progress', attrs: { role: 'status' } });
  #message = h('p', { class: 'message', attrs: { role: 'alert' } });
  #onSearch;
  #searchMs;
  #timer = null;
  #devices = [];
  /** Keys of the lights that existed when the search began; null when no search is running. */
  #before = null;

  /**
   * @param {object} options
   * @param {() => Promise<void>} options.onSearch starts the search; rejects with a message to show
   * @param {number} [options.searchMs] how long a search is shown as running
   */
  constructor({ onSearch, searchMs = SEARCH_MS }) {
    this.#onSearch = onSearch;
    this.#searchMs = searchMs;
    this.element = h('section', { class: 'card card-add', hidden: true }, [
      h('h2', { textContent: 'Add a light' }),
      h('ol', { class: 'steps' }, [
        h('li', { textContent: 'Fit the new bulb and switch it on.' }),
        h('li', {
          textContent:
            'If it is not a Hue bulb, put it in pairing mode (see its box) and hold it right next to the bridge.',
        }),
        h('li', { textContent: 'Tap Search.' }),
      ]),
      this.#button,
      this.#progress,
      this.#message,
    ]);
    this.#button.addEventListener('click', () => this.#search());
  }

  set visible(visible) {
    this.element.hidden = !visible;
  }

  /** @param {import('../../src/drivers/driver.js').Device[]} devices every light the page knows */
  update(devices) {
    this.#devices = devices;
    if (this.#before) this.#report();
  }

  stop() {
    clearTimeout(this.#timer);
  }

  async #search() {
    if (this.#button.disabled) return;
    this.#button.disabled = true;
    this.#button.textContent = 'Searching…';
    this.#progress.textContent = '';
    this.#message.textContent = '';
    try {
      await this.#onSearch();
    } catch (err) {
      this.#message.textContent = err.message;
      this.#reset();
      return;
    }
    this.#before = new Set(this.#devices.map(keyOf));
    this.#report();
    this.#timer = setTimeout(() => this.#finish(), this.#searchMs);
  }

  #finish() {
    this.#report({ done: true });
    this.#before = null;
    this.#reset();
  }

  #reset() {
    this.#button.disabled = false;
    this.#button.textContent = IDLE_LABEL;
  }

  #report({ done = false } = {}) {
    const found = this.#devices.filter((device) => !this.#before.has(keyOf(device))).map((d) => d.name);
    if (found.length > 0) {
      this.#progress.textContent = `Found ${found.join(', ')}.${done ? '' : ' Still searching…'}`;
    } else if (done) {
      this.#progress.textContent =
        'No new lights found. Check the bulb is on, in pairing mode and next to the bridge, then search again.';
    } else {
      this.#progress.textContent = 'Searching for about a minute. New lights appear as they are found.';
    }
  }
}
