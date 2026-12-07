import dgram from 'node:dgram';

const HOST = '127.0.0.1';

/**
 * A Govee lamp on localhost: answers `scan` and `devStatus` to the port the request came from, as the
 * real lamp answers to the port the driver listens on, and records every datagram it is sent.
 * A test can make it lie about its `ip`, lag in what devStatus says, or fall silent.
 */
export class FakeLamp {
  /** What devStatus reports; changed by turn, brightness, colorwc and the power frame. */
  state = { onOff: 0, brightness: 100, color: { r: 255, g: 255, b: 255 }, colorTemInKelvin: 0 };
  /** Every datagram sent to the command port: {at, cmd, data, frames?} with frames as hex strings. */
  received = [];
  /** Scans received. */
  scans = 0;
  /** Answers nothing at all: unplugged, or LAN Control switched off. */
  silent = false;
  /** devStatus reports the state from before the last command, as the real lamp does for a few seconds. */
  lagging = false;
  #scan;
  #command;
  #before = this.state;
  #now;

  /**
   * @param {object} [options]
   * @param {string} [options.device] what the lamp calls itself in a scan reply
   * @param {string} [options.sku]
   * @param {string} [options.ip] the `ip` field of a scan reply; the driver must use the source address
   * @param {() => number} [options.now] stamps `received`, e.g. a FakeClock's
   */
  constructor({
    device = 'AA:BB:CC:DD:EE:FF:00:11',
    sku = 'H60B0',
    ip = '192.168.1.30',
    now = Date.now,
  } = {}) {
    Object.assign(this, { device, sku, ip });
    this.#now = now;
  }

  async start() {
    this.#scan = await bound((data, from) => this.#onScan(data, from));
    this.#command = await bound((data, from) => this.#onCommand(data, from));
  }

  stop() {
    this.#scan?.close();
    this.#command?.close();
  }

  /** The ports to give GoveeDriver so it talks to this lamp alone, never to the network. */
  get ports() {
    return {
      bindAddress: HOST,
      listenPort: 0,
      scanAddress: HOST,
      scanPort: this.#scan.address().port,
      commandPort: this.#command.address().port,
    };
  }

  /** The ptReal frames received, in order, as hex. */
  get frames() {
    return this.received.flatMap((datagram) => datagram.frames ?? []);
  }

  #onScan(data, from) {
    if (this.silent || JSON.parse(data).msg?.cmd !== 'scan') return;
    this.scans++;
    const reply = { device: this.device, sku: this.sku, ip: this.ip, wifiVersionSoft: '1.06.24' };
    this.#reply({ msg: { cmd: 'scan', data: reply } }, from);
  }

  #onCommand(data, from) {
    if (this.silent) return;
    const { cmd, data: fields } = JSON.parse(data).msg;
    const entry = { at: this.#now(), cmd, data: fields };
    if (cmd === 'devStatus') {
      this.received.push(entry);
      this.#reply({ msg: { cmd: 'devStatus', data: this.lagging ? this.#before : this.state } }, from);
      return;
    }
    this.#before = structuredClone(this.state);
    if (cmd === 'turn') this.state.onOff = fields.value;
    if (cmd === 'brightness') this.state.brightness = fields.value;
    if (cmd === 'colorwc') Object.assign(this.state, fields);
    if (cmd === 'ptReal') {
      entry.frames = fields.command.map((text) => Buffer.from(text, 'base64').toString('hex'));
      if (entry.frames.includes(POWER_ON)) this.state.onOff = 1;
    }
    this.received.push(entry);
  }

  #reply(message, to) {
    // From the command socket: a real lamp answers from a port of its own, not the one asked.
    this.#command.send(JSON.stringify(message), to.port, to.address);
  }
}

const POWER_ON = Buffer.from([0x33, 0x01, 0x01, ...new Array(16).fill(0), 0x33]).toString('hex');

async function bound(onMessage) {
  const socket = dgram.createSocket('udp4');
  socket.on('message', onMessage);
  await new Promise((resolve) => socket.bind(0, HOST, resolve));
  return socket;
}
