// Helpers for testing the web page in a simulated browser (jsdom) against a fake of the /api/v1
// requests and event stream.

import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { ApiClient } from '../../public/js/api-client.js';
import { App } from '../../public/js/app.js';
import { tick } from './wait.js';

const html = fs.readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8');

export { tick, until } from './wait.js';

// ---- documents ------------------------------------------------------------------

const ON_OFF = { on: { type: 'boolean' } };
const DIMMABLE = { ...ON_OFF, brightness: { type: 'number', min: 1, max: 100, unit: '%' } };
const WHITE = {
  ...DIMMABLE,
  kelvin: { type: 'number', min: 2200, max: 6500, unit: 'K' },
  color: { type: 'color', access: 'r' },
};
const COLOUR = {
  ...DIMMABLE,
  kelvin: { type: 'number', min: 2000, max: 6535, unit: 'K' },
  color: { type: 'color' },
  loop: { type: 'loop' },
};
const GRADIENT = {
  ...COLOUR,
  gradient: { type: 'list', of: { type: 'color' }, min: 2, max: 3 },
  gradientStyle: { type: 'enum', values: ['blend', 'mirror', 'scatter'] },
  effect: { type: 'enum', values: ['none', 'candle', 'fire', 'prism'] },
};
/** A part of a lamp that cannot report anything: every value is what hueathome last set. */
const ASSUMED = {
  on: { type: 'boolean', assumed: true },
  brightness: { type: 'number', min: 1, max: 100, unit: '%', assumed: true },
  color: { type: 'color', assumed: true },
};
export const capabilities = { ON_OFF, DIMMABLE, WHITE, COLOUR, GRADIENT, ASSUMED };

/** A Device document. `state` is merged over a light that is on. */
export const device = (id, name, { state, ...extra } = {}) => ({
  id,
  name,
  kind: 'light',
  integration: 'hue',
  parent: null,
  reachable: true,
  capabilities: DIMMABLE,
  ...extra,
  state: { on: true, brightness: 100, color: '#ffd9a0', ...state },
});

export const hueOk = (extra) => ({
  id: 'hue',
  name: 'Philips Hue',
  status: 'ok',
  message: '',
  actions: [
    { name: 'search', label: 'Search for new lights' },
    { name: 'unpair', label: 'Unpair', confirm: 'Forget this bridge? Its lights leave this page.' },
  ],
  ...extra,
});

export const hueSetup = () => ({
  id: 'hue',
  name: 'Philips Hue',
  status: 'setup',
  message:
    "Type the bridge's IP address below. The Hue app shows it in its settings, with your bridge's details. Then press the round link button on top of the bridge and, within 30 seconds, tap Pair.",
  actions: [
    {
      name: 'pair',
      label: 'Pair',
      fields: [{ name: 'ip', label: 'Bridge IP address', placeholder: 'For example 192.168.1.20' }],
    },
  ],
});

export const hueUnreachable = () => ({
  id: 'hue',
  name: 'Philips Hue',
  status: 'unreachable',
  message: "Can't reach the Hue bridge at 10.0.0.2. Check it has power, or enter its new address.",
  actions: [
    {
      name: 'pair',
      label: 'Use this address',
      fields: [{ name: 'ip', label: "The bridge's new IP address", placeholder: 'For example 192.168.1.20' }],
    },
    { name: 'unpair', label: 'Unpair', confirm: 'Forget this bridge? Its lights leave this page.' },
  ],
});

const snapshot = (parts) => ({
  home: { version: '0.2.0' },
  integrations: [],
  devices: [],
  groups: [],
  scenes: [],
  automations: [],
  people: [],
  ...parts,
});

/** A paired home: two rooms, a zone, a light outside any room, and one of each kind of light. */
export const home = () =>
  snapshot({
    integrations: [hueOk()],
    devices: [
      device('ceiling', 'Ceiling', {
        capabilities: WHITE,
        state: { on: false, brightness: 80, kelvin: 2700, color: '#ffc58f' },
      }),
      device('desk', 'Desk lamp', {
        capabilities: COLOUR,
        state: { brightness: 40, kelvin: null, color: '#ff0000', loop: null },
      }),
      device('hall', 'Hallway', { reachable: false }),
      device('plug', 'Plug', { kind: 'plug', capabilities: ON_OFF, state: { brightness: undefined } }),
    ],
    groups: [
      { id: 'bedroom', name: 'Bedroom', type: 'room', deviceIds: ['desk', 'ceiling'] },
      { id: 'office', name: 'Office', type: 'room', deviceIds: ['plug'] },
      { id: 'upstairs', name: 'Upstairs', type: 'zone', deviceIds: ['desk', 'ceiling'] },
    ],
  });

/** home() plus a gradient strip with effects in the bedroom and a lamp with two parts outside any room. */
export const fancyHome = ({ lampOn = true } = {}) => {
  const state = home();
  state.devices.push(
    device('strip', 'TV strip', {
      capabilities: GRADIENT,
      state: {
        brightness: 70,
        kelvin: null,
        color: '#ff0000',
        gradient: ['#ff0000', '#0000ff'],
        gradientStyle: 'blend',
        effect: 'none',
        loop: null,
      },
    }),
    device('lamp', 'Floor lamp', {
      capabilities: COLOUR,
      state: { on: lampOn, brightness: 60, kelvin: null, color: '#00ff00' },
    }),
    device('ring', 'Floor lamp ring', {
      parent: 'lamp',
      capabilities: ASSUMED,
      state: { on: true, brightness: 50, color: '#0000ff' },
    }),
    device('base', 'Floor lamp base', {
      parent: 'lamp',
      capabilities: ASSUMED,
      state: { on: false, brightness: 20, color: '#ff00ff' },
    }),
  );
  state.groups[0].deviceIds.push('strip');
  return state;
};

/** A loop as the server holds one. */
export const LOOP = { colors: ['#ff0000', '#00ff00', '#0000ff'], periodMs: 60000, phase: 0 };

/** fancyHome() with scenes: two for the bedroom (one dynamic) and one for the whole home. */
export const sceneHome = () => {
  const state = fancyHome();
  state.scenes = [
    { id: 'sunset', name: 'Sunset', groupId: 'bedroom', states: { desk: { on: true, loop: LOOP } } },
    { id: 'reading', name: 'Reading', groupId: 'bedroom', states: { desk: { on: true, kelvin: 3000 } } },
    { id: 'night', name: 'Night', groupId: 'all', states: { desk: { on: false } } },
  ];
  return state;
};

/** The page's clock in tests: Friday 4 December 2026, 07:00 in Toronto. */
export const NOW = Date.UTC(2026, 11, 4, 12);

/** home() in Toronto with automations: a weekday wake-up, one switched off, and a timer. */
export const automationHome = ({ located = false } = {}) => {
  const state = sceneHome();
  state.home = {
    ...state.home,
    timeZone: 'America/Toronto',
    latitude: located ? 43.65 : null,
    longitude: located ? -79.38 : null,
  };
  state.automations = [
    {
      id: 'wake',
      name: 'Wake up',
      enabled: true,
      when: { time: '07:30', days: ['mon', 'tue', 'wed', 'thu', 'fri'] },
      actions: [
        { group: 'bedroom', set: { on: true, brightness: 1, kelvin: 2200 } },
        { group: 'bedroom', set: { brightness: 100, kelvin: 4000, transitionMs: 1800000 } },
      ],
      lastRunAt: null,
      nextRunAt: '2026-12-04T12:30:00.000Z',
    },
    {
      id: 'night',
      name: 'Night',
      enabled: false,
      when: { time: '23:00' },
      onlyIf: { dark: true },
      actions: [{ group: 'all', set: { on: false, transitionMs: 900000 } }],
      lastRunAt: '2026-12-04T04:00:00.000Z',
      nextRunAt: null,
    },
    {
      id: 'timer',
      name: 'Timer',
      enabled: true,
      when: { at: '2026-12-04T12:14:00.000Z' },
      actions: [{ scene: 'reading' }],
      lastRunAt: null,
      nextRunAt: '2026-12-04T12:14:00.000Z',
    },
  ];
  return state;
};

export const unpaired = () => snapshot({ integrations: [hueSetup()] });
export const bridgeDown = () => snapshot({ integrations: [hueUnreachable()] });

// ---- the fake server --------------------------------------------------------------

/** Stands in for the server: answers fetches, records them, and drives the page's event streams. */
export class FakeServer {
  /** Every request the page sent: `{method, path, body}`. */
  requests = [];
  /** Every EventSource the page opened, oldest first. */
  streams = [];
  /** Optional `(request) => ({status, body}) | undefined` to override an answer. */
  handler = null;
  /** Artificial delay for every answer, to observe overlapping requests. */
  delayMs = 0;
  inFlight = 0;
  maxInFlight = 0;

  constructor(state) {
    this.state = state;
    const server = this;
    this.EventSource = class FakeEventSource {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSED = 2;
      readyState = 0;
      #listeners = {};
      constructor(url) {
        this.url = url;
        server.streams.push(this);
      }
      addEventListener(type, listener) {
        (this.#listeners[type] ??= []).push(listener);
      }
      close() {
        this.readyState = 2;
      }
      dispatch(type, data) {
        for (const listener of this.#listeners[type] ?? []) listener({ type, data });
      }
    };
  }

  /** The stream the page has open now, if any. */
  get stream() {
    const last = this.streams.at(-1);
    return last && last.readyState !== 2 ? last : undefined;
  }

  /** Requests to `POST /api/v1/actions`, as the list of Actions each one carried. */
  get actions() {
    return this.requests.filter((r) => r.path === '/api/v1/actions').map((r) => r.body.actions);
  }

  /** Opens the current stream and sends the snapshot, as the server does on every connection. */
  connect() {
    const stream = this.stream;
    stream.readyState = 1;
    stream.dispatch('state', JSON.stringify(this.state));
  }

  /** Sends a `change` event and keeps `state` in step. */
  change(type, id, value) {
    const list = this.state[type];
    if (Array.isArray(list)) {
      const index = list.findIndex((item) => item.id === id);
      if (value === null) list.splice(index, 1);
      else if (index >= 0) list[index] = value;
      else list.push(value);
    } else {
      this.state[type] = value;
    }
    this.stream.dispatch('change', JSON.stringify({ type, id, value }));
  }

  /** Sends a device whose state has `patch` folded in (and any other fields from `extra`). */
  updateDevice(id, patch = {}, extra = {}) {
    const current = this.state.devices.find((item) => item.id === id);
    this.change('devices', id, { ...current, ...extra, state: { ...current.state, ...patch } });
  }

  updateIntegration(value) {
    this.change('integrations', value.id, value);
  }

  /** The stream fails. `closed` means the browser gave up on it (it was not an event stream). */
  fail({ closed = false } = {}) {
    const stream = this.stream;
    stream.readyState = closed ? 2 : 0;
    stream.dispatch('error');
  }

  fetch = async (url, { method, body }) => {
    const request = { method, path: url, body: body === undefined ? undefined : JSON.parse(body) };
    this.requests.push(request);
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    await tick(this.delayMs);
    this.inFlight--;
    const { status = 200, body: answer } = this.handler?.(request) ?? this.#answer(request);
    return { ok: status < 400, status, json: async () => answer };
  };

  #answer({ method, path, body }) {
    if (path === '/api/v1/actions') {
      const results = body.actions.flatMap((action, index) => {
        const ids = action.device ? [action.device] : this.#membersOf(action.group);
        return ids.map((id) => ({ action: index, device: id, ok: true }));
      });
      return { body: { results } };
    }
    const [, , , collection, id] = path.split('/');
    if (method === 'PATCH' && collection === 'home') return { body: { ...this.state.home, ...body } };
    if (method === 'PATCH') {
      const item = this.state[collection].find((each) => each.id === id);
      return { body: { ...item, ...body } };
    }
    if (method === 'POST' && ['groups', 'scenes', 'automations'].includes(collection)) {
      return { status: 201, body: { id: 'new', ...body } };
    }
    if (method === 'DELETE') return { status: 204, body: undefined };
    return { body: { ok: true } };
  }

  #membersOf(group) {
    if (group === 'all') return this.state.devices.filter((d) => d.kind === 'light').map((d) => d.id);
    return this.state.groups.find((g) => g.id === group)?.deviceIds ?? [];
  }
}

/** The server's error answer. */
export const errorAnswer = (status, code, message, field) => ({
  status,
  body: { error: { code, message, ...(field && { field }) } },
});

// ---- the page -------------------------------------------------------------------

const open = [];

/** Closes every page opened by mount(). Call from afterEach. */
export function closePages() {
  while (open.length) {
    const { app, window } = open.pop();
    app.stop();
    window.close();
  }
}

/**
 * Loads the real index.html and starts the App against a FakeServer serving `state`.
 * By default the stream is open and the snapshot has arrived when this resolves.
 */
export async function mount(state, { connect = true, ...options } = {}) {
  const { window } = new JSDOM(html, { url: 'http://home.test/', pretendToBeVisual: true });
  globalThis.document = window.document;
  const server = state instanceof FakeServer ? state : new FakeServer(state);
  const app = new App({
    root: window.document,
    api: new ApiClient({ fetch: server.fetch }),
    EventSource: server.EventSource,
    holdMs: 3000,
    queueGapMs: { device: 5, group: 5 },
    retryMs: 20,
    now: () => NOW,
    ...options,
  });
  open.push({ app, window });
  app.start();
  if (connect) server.connect();

  const doc = window.document;
  const byName = (selector, nameSelector) => (name) =>
    [...doc.querySelectorAll(selector)].find(
      (node) => node.querySelector(nameSelector)?.textContent === name,
    );

  return {
    server,
    app,
    window,
    doc,
    $: (selector) => doc.querySelector(selector),
    $$: (selector) => [...doc.querySelectorAll(selector)],
    tile: byName('.tile', '.tile-name'),
    room: byName('.room', '.room-name'),
    /** An integration card on Home (shown while it needs a person). */
    card: byName('#content .card-integration', 'h2'),
    /** An integration card in Settings (always there). */
    settingsCard: byName('#settings .card-integration', 'h2'),
    /** Text of every element matching `selector`, in page order. */
    texts: (selector) => [...doc.querySelectorAll(selector)].map((node) => node.textContent),
    /** True if the element exists and neither it nor an ancestor is hidden. */
    visible: (node) => Boolean(node) && !node.closest('[hidden]'),
    /** Hides or shows the page, as switching apps or locking the phone does. */
    setHidden(hidden) {
      Object.defineProperty(doc, 'hidden', { value: hidden, configurable: true });
      doc.dispatchEvent(new window.Event('visibilitychange'));
    },
    /** A finger on a slider: `path` is a list of [x, y] points, on a bar 200px wide starting at x=0. */
    touch(slider, path, { end = 'pointerup' } = {}) {
      const fire = this.finger(slider);
      fire('pointerdown', path[0]);
      for (const point of path.slice(1)) fire('pointermove', point);
      if (end) fire(end, path.at(-1));
    },
    /** Returns `(type, [x, y])` that fires one pointer event of a finger on `slider`. */
    finger(slider) {
      const wrapper = slider.parentElement;
      slider.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 30 });
      return (type, [clientX, clientY]) => {
        const event = new window.Event(type, { bubbles: true });
        Object.assign(event, { pointerId: 1, pointerType: 'touch', clientX, clientY });
        wrapper.dispatchEvent(event);
      };
    },
    /**
     * A pointer on a tile's top, for dragging it between rooms. Returns `(type, over)` that fires one
     * pointer event, with `over` (a room, or nothing) as what the browser finds under the pointer:
     * jsdom has no layout, so elementFromPoint is answered here. Each event moves 20px further down.
     */
    pointerOn(tile, pointerType = 'touch') {
      const head = tile.querySelector('.tile-head');
      let y = 300;
      return (type, over = null) => {
        doc.elementFromPoint = () => over;
        if (type === 'pointermove') y += 20;
        const event = new window.Event(type, { bubbles: true, cancelable: true });
        Object.assign(event, { pointerId: 7, pointerType, button: 0, clientX: 100, clientY: y });
        head.dispatchEvent(event);
        return event;
      };
    },
    /** The open sheet's panel, or undefined while it is closed. */
    get sheet() {
      const layer = doc.querySelector('.sheet-layer');
      return layer && !layer.hidden ? layer.querySelector('.sheet') : undefined;
    },
    /** Opens the sheet of a tile or room panel with its "…" button; returns the sheet. */
    openSheet(node) {
      node.querySelector('.more-button').click();
      return this.sheet;
    },
    /** A labelled block in the open sheet, by its label: "Brightness", "Temperature", "Effect"... */
    sheetField(label) {
      return [...this.sheet.querySelectorAll('.sheet-field')].find(
        (field) => field.querySelector('.field-label').textContent === label,
      );
    },
    /** A button in the open sheet by its text or spoken label. */
    sheetButton(label) {
      return [...this.sheet.querySelectorAll('button')].find(
        (button) => button.textContent === label || button.getAttribute('aria-label') === label,
      );
    },
    /** Types into a text box and leaves it, which is when a name is saved. */
    typeAndLeave(element, value) {
      this.type(element, value);
      element.dispatchEvent(new window.Event('change', { bubbles: true }));
    },
    /**
     * The text of every chip in the open sheet's chip rows (a room's lights, a gradient's stops), the
     * selected one marked with "*". The loop editor's palette is read with loopChips().
     */
    chips() {
      return [...this.sheet.querySelectorAll('.chip-row .chip:not(.chip-action)')]
        .filter((chip) => !chip.closest('[hidden]') && !chip.closest('.loop-editor'))
        .map((chip) => chip.textContent + (chip.getAttribute('aria-pressed') === 'true' ? '*' : ''));
    },
    /** The loop editor's colour chips in the open sheet, as their colours; the selected one marked with "*". */
    loopChips() {
      return [...this.sheet.querySelectorAll('.loop-editor .chip-row .chip:not(.chip-action)')].map(
        (chip) =>
          chip.querySelector('.chip-dot').style.background +
          (chip.getAttribute('aria-pressed') === 'true' ? '*' : ''),
      );
    },
    /** A room's or the home's scene row on Home: the row's chips as text, Stop and Save scene included. */
    sceneChips(row) {
      return [...row.querySelectorAll('.scene-row .chip')]
        .filter((chip) => !chip.hidden)
        .map((chip) => chip.textContent + (chip.querySelector('.play-mark:not([hidden])') ? ' ▶' : ''));
    },
    /** A chip in the open sheet by its text. */
    chip(label) {
      return [...this.sheet.querySelectorAll('.chip')].find((chip) => chip.textContent === label);
    },
    /** Presses a key on `element` (Escape, ArrowLeft...). */
    key(element, key) {
      element.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    },
    /** The automation cards, as [name, sentence, next run, switch on]. */
    automationCards() {
      return [...doc.querySelectorAll('.automation-card')].map((card) => [
        card.querySelector('.automation-name').textContent,
        card.querySelector('.automation-sentence').textContent,
        card.querySelector('.automation-next').textContent,
        card.querySelector('.switch-input').checked,
      ]);
    },
    /** Opens an automation's card in the sheet by its name, or "New automation" with null. */
    openAutomation(name) {
      if (name === null) doc.querySelector('.new-automation').click();
      else
        [...doc.querySelectorAll('.automation-card')]
          .find((card) => card.querySelector('.automation-name').textContent === name)
          .querySelector('.automation-open')
          .click();
      return this.sheet;
    },
    /** Switches to a tab of the page: "Home", "Automations" or "Settings". */
    showTab(name) {
      [...doc.querySelectorAll('.tabbar-button')].find((tab) => tab.textContent.trim() === name).click();
    },
    /**
     * A finger on the colour wheel, a disc 200px across at the top left of the screen: `path`
     * is a list of [x, y] points, so [100, 100] is the centre and [100, 0] pure red.
     */
    wheel(path, { end = 'pointerup' } = {}) {
      const disc = this.sheet.querySelector('.wheel-disc');
      disc.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 200 });
      const fire = (type, [clientX, clientY]) => {
        const event = new window.Event(type, { bubbles: true });
        Object.assign(event, { pointerId: 1, pointerType: 'touch', clientX, clientY });
        disc.dispatchEvent(event);
      };
      fire('pointerdown', path[0]);
      for (const point of path.slice(1)) fire('pointermove', point);
      if (end) fire(end, path.at(-1));
    },
    /** Changes a control the way a person would: sets the value and fires `input`. */
    input(element, value) {
      if (element.type === 'checkbox') element.checked = value;
      else element.value = String(value);
      element.dispatchEvent(new window.Event('input', { bubbles: true }));
    },
    /** Types into a text box. */
    type(element, value) {
      element.value = value;
      element.dispatchEvent(new window.Event('input', { bubbles: true }));
    },
    submit(form) {
      form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    },
  };
}

/** Shorthand for the controls inside a tile or room panel. */
export const controls = (node) => ({
  power: node.querySelector(':scope > .tile-head .switch-input, :scope > .room-head .switch-input'),
  brightness: node.querySelector(':scope > .slider-touch > .slider-brightness'),
  more: node.querySelector(':scope > .tile-head .more-button, :scope > .room-head .more-button'),
  status: node.querySelector(':scope > .tile-head .tile-status, :scope > .room-head .room-status'),
});

/** Shorthand for an integration card's parts. */
export const cardParts = (card) => ({
  status: card.querySelector('.integration-status').textContent,
  message: card.querySelector('.integration-message').textContent,
  buttons: [...card.querySelectorAll('button[type=submit]:not([hidden])')].map((b) => b.textContent),
  fields: [...card.querySelectorAll('.field')].map((field) => ({
    label: field.querySelector('.field-label').textContent,
    placeholder: field.querySelector('input').placeholder,
    value: field.querySelector('input').value,
  })),
  form: (label) =>
    [...card.querySelectorAll('form')].find(
      (f) => f.querySelector('button[type=submit]').textContent === label,
    ),
});
