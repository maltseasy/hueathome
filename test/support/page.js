// Helpers for testing the web page in a simulated browser (jsdom) against a fake server API.

import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { Dashboard } from '../../public/js/dashboard.js';

const html = fs.readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8');

export const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

const light = (id, name, extra) => ({
  driver: 'hue',
  id,
  name,
  reachable: true,
  on: true,
  color: '#ffd9a0',
  capabilities: [],
  ...extra,
});

/** A paired home: two rooms, a zone, a light outside any room, and one of each kind of light. */
export const home = () => ({
  drivers: [{ id: 'hue', name: 'Philips Hue', configured: true, ip: '10.0.0.2', error: null }],
  devices: [
    light('2', 'Ceiling', {
      on: false,
      brightness: 80,
      kelvin: 2700,
      capabilities: ['brightness', 'kelvin'],
    }),
    light('1', 'Desk lamp', {
      brightness: 40,
      kelvin: 3000,
      color: '#ff0000',
      capabilities: ['brightness', 'kelvin', 'color'],
    }),
    light('4', 'Hallway', { reachable: false, brightness: 100, capabilities: ['brightness'] }),
    light('3', 'Plug'),
  ],
  groups: [
    {
      driver: 'hue',
      id: '10',
      name: 'Bedroom',
      type: 'room',
      deviceIds: ['1', '2'],
      on: true,
      brightness: 60,
      kelvin: 2700,
      color: '#ffd9a0',
      capabilities: ['brightness', 'kelvin'],
    },
    {
      driver: 'hue',
      id: '11',
      name: 'Office',
      type: 'room',
      deviceIds: ['3'],
      on: true,
      color: '#ffd9a0',
      capabilities: [],
    },
    {
      driver: 'hue',
      id: '20',
      name: 'Upstairs',
      type: 'zone',
      deviceIds: ['1', '2'],
      on: true,
      brightness: 50,
      color: '#ffd9a0',
      capabilities: ['brightness'],
    },
  ],
});

export const unpaired = () => ({
  drivers: [{ id: 'hue', name: 'Philips Hue', configured: false, ip: null, error: null }],
  devices: [],
  groups: [],
});

export const bridgeDown = () => ({
  drivers: [
    {
      id: 'hue',
      name: 'Philips Hue',
      configured: true,
      ip: '10.0.0.2',
      error: "Couldn't reach the Hue bridge at 10.0.0.2 (connection failed)",
    },
  ],
  devices: [],
  groups: [],
});

/** Stands in for ApiClient: serves `state`, records every call, and can be told to fail. */
export class FakeApi {
  calls = [];
  stateRequests = 0;
  /** Set to a message to make getState fail, as when the server is unreachable. */
  offline = null;
  /** Set to a message to make device and group commands fail. */
  commandError = null;
  /** Called for driver actions; may throw or change `state`. */
  onAction = null;
  /** Artificial delay for commands, to observe overlapping requests. */
  commandDelayMs = 0;
  inFlight = 0;
  maxInFlight = 0;

  constructor(state) {
    this.state = state;
  }

  get commands() {
    return this.calls.filter((call) => call.kind !== 'action');
  }

  async getState() {
    this.stateRequests++;
    if (this.offline) throw new Error(this.offline);
    return structuredClone(this.state);
  }

  setDevice(driver, id, change) {
    return this.#command({ kind: 'device', driver, id, change });
  }

  setGroup(driver, id, change) {
    return this.#command({ kind: 'group', driver, id, change });
  }

  async runAction(driver, action, body = {}) {
    this.calls.push({ kind: 'action', driver, action, body });
    await this.onAction?.(action, body);
    return { ok: true };
  }

  async #command(call) {
    this.calls.push(call);
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    await tick(this.commandDelayMs);
    this.inFlight--;
    if (this.commandError) throw new Error(this.commandError);
  }
}

const open = [];

/** Closes every page opened by mount(). Call from afterEach. */
export function closePages() {
  while (open.length) {
    const { dashboard, window } = open.pop();
    dashboard.stop();
    window.close();
  }
}

/**
 * Loads the real index.html and attaches a Dashboard to it with a FakeApi.
 * By default the first refresh has completed when this resolves.
 */
export async function mount(state, { refresh = true, ...options } = {}) {
  const { window } = new JSDOM(html, { url: 'http://home.test/', pretendToBeVisual: true });
  globalThis.document = window.document;
  const api = state instanceof FakeApi ? state : new FakeApi(state);
  const dashboard = new Dashboard({
    root: window.document,
    api,
    settleMs: 5,
    queueGapMs: { devices: 5, groups: 5 },
    ...options,
  });
  open.push({ dashboard, window });
  if (refresh) await dashboard.refresh();

  const doc = window.document;
  const byName = (selector, nameSelector) => (name) =>
    [...doc.querySelectorAll(selector)].find(
      (node) => node.querySelector(nameSelector)?.textContent === name,
    );

  return {
    api,
    dashboard,
    window,
    doc,
    $: (selector) => doc.querySelector(selector),
    $$: (selector) => [...doc.querySelectorAll(selector)],
    tile: byName('.tile', '.tile-name'),
    room: byName('.room', '.room-name'),
    /** Text of every element matching `selector`, in page order. */
    texts: (selector) => [...doc.querySelectorAll(selector)].map((node) => node.textContent),
    /** True if the element exists and neither it nor an ancestor is hidden. */
    visible: (node) => Boolean(node) && !node.closest('[hidden]'),
    /** Changes a control the way a person would: sets the value and fires `input`. */
    input(element, value) {
      if (element.type === 'checkbox') element.checked = value;
      else element.value = String(value);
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
  brightness: node.querySelector(':scope > .slider-brightness'),
  temperature: node.querySelector('.slider-temperature'),
  customColor: node.querySelector('.color-input'),
  presets: [...node.querySelectorAll('.swatch-button')],
  moreToggle: node.querySelector('.more-toggle'),
  more: node.querySelector('.more'),
  status: node.querySelector(':scope > .tile-head .tile-status, :scope > .room-head .room-status'),
});
