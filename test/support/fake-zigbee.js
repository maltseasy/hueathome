import { EventEmitter } from 'node:events';

/** What a bulb's attributes read as, by the cluster they belong to. */
const CLUSTERS = {
  genOnOff: ['onOff'],
  genLevelCtrl: ['currentLevel'],
  lightingColorCtrl: ['colorMode', 'colorTemperature', 'currentX', 'currentY'],
};
const XY_MODE = 1;
const WHITE_MODE = 2;

const send = (endpoint, cluster, command, payload) => endpoint.command(cluster, command, payload);

/**
 * A definition as the real converters give one, written by hand for a bulb with white and colour:
 * the same exposes, keys and commands as the Third Reality ZL1 (src/drivers/zigbee/test holds the
 * real one to the same commands).
 */
export const BULB = {
  description: 'Colour bulb',
  exposes: [
    {
      type: 'light',
      features: [
        { name: 'state', access: 7 },
        { name: 'brightness', access: 7, value_min: 0, value_max: 254 },
        { name: 'color_temp', access: 7, value_min: 142, value_max: 454 },
        { name: 'color_temp_startup', access: 7, value_min: 142, value_max: 454 },
        { name: 'color_xy', property: 'color', access: 7 },
        { name: 'color_hs', property: 'color', access: 7 },
      ],
    },
    { type: 'enum', name: 'effect', access: 2, values: ['blink', 'colorloop'] },
    { type: 'enum', name: 'power_on_behavior', access: 7, values: ['off', 'on'] },
  ],
  toZigbee: [
    {
      key: ['state', 'brightness'],
      async convertSet(endpoint, key, value, { message }) {
        const { state, brightness, transition = 0 } = message;
        if (state === 'OFF' || brightness === undefined) {
          await send(endpoint, 'genOnOff', state.toLowerCase(), {});
          return { state: { state } };
        }
        const command = state === null ? 'moveToLevel' : 'moveToLevelWithOnOff';
        await send(endpoint, 'genLevelCtrl', command, { level: brightness, transtime: transition * 10 });
        return { state: state === null ? { brightness } : { state: 'ON', brightness } };
      },
      convertGet: (endpoint, key) =>
        key === 'state'
          ? endpoint.read('genOnOff', CLUSTERS.genOnOff)
          : endpoint.read('genLevelCtrl', CLUSTERS.genLevelCtrl),
    },
    {
      key: ['color', 'color_temp'],
      async convertSet(endpoint, key, value, { message: { transition = 0 } }) {
        const transtime = transition * 10;
        if (key === 'color_temp') {
          await send(endpoint, 'lightingColorCtrl', 'moveToColorTemp', { colortemp: value, transtime });
          return { state: { color_mode: 'color_temp', color_temp: value } };
        }
        const [colorx, colory] = [value.x, value.y].map((v) => Math.round(v * 65535));
        await send(endpoint, 'lightingColorCtrl', 'moveToColor', { colorx, colory, transtime });
        return { state: { color_mode: 'xy', color: value } };
      },
      convertGet: (endpoint) => endpoint.read('lightingColorCtrl', CLUSTERS.lightingColorCtrl),
    },
  ],
  fromZigbee: [
    {
      cluster: 'genOnOff',
      type: ['attributeReport', 'readResponse'],
      convert: (model, { data }) => ({ state: data.onOff ? 'ON' : 'OFF' }),
    },
    {
      cluster: 'genLevelCtrl',
      type: ['attributeReport', 'readResponse'],
      convert: (model, { data }) => ({ brightness: data.currentLevel }),
    },
    {
      cluster: 'lightingColorCtrl',
      type: ['attributeReport', 'readResponse'],
      convert: (model, { data }) => ({
        color_mode: data.colorMode === WHITE_MODE ? 'color_temp' : 'xy',
        color_temp: data.colorTemperature,
        color: { x: data.currentX / 65535, y: data.currentY / 65535 },
      }),
    },
  ],
};

/** A button: it exposes what it was pressed for, and nothing this app can show. */
export const BUTTON = {
  description: 'Button',
  exposes: [{ type: 'enum', name: 'action', access: 1, values: ['single', 'double'] }],
  toZigbee: [],
  fromZigbee: [],
};

/** A device on the fake network: a herdsman Device and its one endpoint. */
class FakeDevice {
  type = 'Router';
  interviewState = 'SUCCESSFUL';
  modelID = 'FAKE-1';
  endpoints = [this];
  /** What was sent to it: [cluster, command, payload], in order. */
  commands = [];
  /** How many reads it has been sent. */
  reads = 0;
  /** Without power: it answers nothing. */
  silent = false;
  /** Answers every command with this error. */
  refusal = null;
  /** How long it takes to answer. */
  answerMs = 0;
  attributes = {
    onOff: 1,
    currentLevel: 127,
    colorMode: WHITE_MODE,
    colorTemperature: 370,
    currentX: 30000,
    currentY: 26000,
  };
  left = false;
  #stick;

  constructor(stick, ieeeAddr, definition) {
    this.#stick = stick;
    this.ieeeAddr = ieeeAddr;
    this.definition = definition;
  }

  supportsInputCluster(cluster) {
    return cluster in CLUSTERS;
  }

  async command(cluster, command, payload) {
    this.commands.push([cluster, command, payload]);
    await this.#answer();
    const { level, colortemp, colorx, colory } = payload;
    if (cluster === 'genOnOff') this.attributes.onOff = command === 'on' ? 1 : 0;
    if (level !== undefined) this.attributes.currentLevel = level;
    if (colortemp !== undefined)
      Object.assign(this.attributes, { colorMode: WHITE_MODE, colorTemperature: colortemp });
    if (colorx !== undefined)
      Object.assign(this.attributes, { colorMode: XY_MODE, currentX: colorx, currentY: colory });
    this.heard();
  }

  async read(cluster, names) {
    this.reads++;
    await this.#answer();
    const data = Object.fromEntries(names.map((name) => [name, this.attributes[name]]));
    this.#stick.controller.emit('message', { type: 'readResponse', device: this, cluster, data });
    this.heard();
  }

  /** Any frame from it. */
  heard() {
    this.#stick.controller.emit('lastSeenChanged', { device: this });
  }

  async removeFromNetwork() {
    await this.#answer();
    this.left = true;
  }

  removeFromDatabase() {
    this.left = true;
  }

  async #answer() {
    if (this.silent) await new Promise(() => {});
    if (this.answerMs) await new Promise((resolve) => this.#stick.clock.setTimeout(resolve, this.answerMs));
    if (this.refusal) throw this.refusal;
  }
}

/**
 * Stands in for the Zigbee stick and the two packages that drive it: hand `open` to the driver in
 * place of openStack (src/drivers/zigbee/stack.js).
 */
export class FakeZigbee {
  /** What start() answers, or the error it fails with. */
  startResult = 'resumed';
  startError = null;
  /** How many times the stick has been started. */
  starts = 0;
  closed = 0;
  /** The seconds of every permitJoin call. */
  joins = [];
  controller = new EventEmitter();
  #devices = [];

  /** @param {{clock?: {setTimeout: Function}}} [options] the clock its answers take time on */
  constructor({ clock = globalThis } = {}) {
    this.clock = clock;
  }

  open = (options) => {
    this.options = options;
    this.controller = Object.assign(new EventEmitter(), {
      getDevicesIterator: () => [{ type: 'Coordinator' }, ...this.#devices],
      getDevicesByType: () => [{ getEndpoint: () => ({}) }],
      permitJoin: async (seconds) => {
        this.joins.push(seconds);
        this.controller.emit('permitJoinChanged', { permitted: seconds > 0 });
      },
    });
    return {
      controller: this.controller,
      start: async () => {
        this.starts++;
        if (this.startError) throw this.startError;
        return this.startResult;
      },
      findByDevice: async (device) => device.definition,
      close: async () => {
        this.closed++;
      },
    };
  };

  /** Puts a device on the network, as if it had always been there. */
  add(ieeeAddr, definition = BULB) {
    const device = new FakeDevice(this, ieeeAddr, definition);
    this.#devices.push(device);
    return device;
  }

  /** A device joins while the stick runs. */
  join(ieeeAddr, definition) {
    const device = this.add(ieeeAddr, definition);
    this.controller.emit('deviceInterview', { status: 'started', device });
    this.controller.emit('deviceInterview', { status: 'successful', device });
    return device;
  }

  unplug() {
    this.controller.emit('adapterDisconnected');
  }
}
