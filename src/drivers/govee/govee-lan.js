import nodeDgram from 'node:dgram';
import { EventEmitter } from 'node:events';
import { scanMessage } from './govee-frames.js';

/** Govee's LAN API: scans go to this group and port, lamps answer to LISTEN_PORT, take commands on COMMAND_PORT. */
export const GOVEE_PORTS = {
  scanAddress: '239.255.255.250',
  scanPort: 4001,
  listenPort: 4002,
  commandPort: 4003,
};
/** How long after "Look for lamps" a lamp not seen before may be adopted. */
export const ADOPT_WINDOW_MS = 120_000;
/** Colon-separated hex bytes, as a lamp gives its device id. */
const DEVICE_ID = /^[0-9a-f]{2}(:[0-9a-f]{2}){5,7}$/i;
/** A Govee model: 4 to 8 letters and digits, e.g. H60B0. */
const SKU = /^[a-z0-9]{4,8}$/i;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/** Whether this is an IPv4 literal in a private range (10/8, 172.16/12, 192.168/16). */
export function isPrivateIpv4(text) {
  const parts = IPV4.exec(String(text))?.slice(1).map(Number);
  if (!parts || parts.some((n) => n > 255)) return false;
  const [a, b] = parts;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/**
 * The Mac's own address on the home network, to send scans out of: the first private IPv4 address
 * that is not internal. Tailscale's 100.64/10 is not private, so scans never go out through it.
 * @param {ReturnType<import('node:os').networkInterfaces>} interfaces
 */
export function lanAddress(interfaces) {
  for (const list of Object.values(interfaces)) {
    for (const { family, internal, address } of list ?? []) {
      if ((family === 'IPv4' || family === 4) && !internal && isPrivateIpv4(address)) return address;
    }
  }
  return null;
}

/**
 * One UDP socket for Govee's LAN API: scans, commands and the replies to both. The protocol has no
 * authentication, so what is believed is narrow: a lamp is reached at the address its datagram came
 * from (never the `ip` inside it); a reply with a malformed id or model, or a non-private `ip`, is
 * dropped; and a lamp not seen before is offered only for ADOPT_WINDOW_MS after lookForLamps().
 *
 * Events: 'lamp' {device, sku, address} a lamp answered a scan, and is known or may be adopted;
 *         'status' {address, on, brightness} a devStatus reply.
 */
export class GoveeLan extends EventEmitter {
  #options;
  #clock;
  #log;
  #dgram;
  #isKnown;
  #socket = null;
  #adoptUntil = -Infinity;

  /**
   * @param {object} deps
   * @param {import('../../clock.js').systemClock} deps.clock
   * @param {import('../../logger.js').Logger} deps.logger
   * @param {(device: string) => boolean} deps.isKnown whether a lamp is already stored
   * @param {string | null} [deps.lanAddress] the interface scans go out of (see lanAddress)
   * @param {Partial<typeof GOVEE_PORTS> & {bindAddress?: string}} [deps.ports] tests point these at a fake lamp
   * @param {typeof nodeDgram} [deps.dgram]
   */
  constructor({ clock, logger, isKnown, lanAddress: lan = null, ports = {}, dgram = nodeDgram }) {
    super();
    this.#options = { ...GOVEE_PORTS, ...ports, lan };
    this.#clock = clock;
    this.#log = logger;
    this.#isKnown = isKnown;
    this.#dgram = dgram;
  }

  get open() {
    return this.#socket !== null;
  }

  /** Whether lamps not seen before are being adopted right now. */
  get adopting() {
    return this.#clock.now() < this.#adoptUntil;
  }

  /** Binds the socket. Rejects (EADDRINUSE) if another program holds the port. */
  async start() {
    if (this.#socket) return;
    const { listenPort, bindAddress, scanAddress, lan } = this.#options;
    const socket = this.#dgram.createSocket({ type: 'udp4', reuseAddr: true });
    await new Promise((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(listenPort, bindAddress, () => {
        socket.off('error', reject);
        resolve();
      });
    });
    if (lan && isMulticast(scanAddress)) {
      socket.setMulticastInterface(lan);
      socket.addMembership(scanAddress, lan);
    }
    socket.on('message', (data, from) => this.#receive(data, from));
    socket.on('error', (err) => this.#log.warn('Govee socket failed', { error: err.message }));
    this.#socket = socket;
  }

  stop() {
    this.#socket?.close();
    this.#socket = null;
  }

  /** Starts the adoption window and scans. @param {string} [ip] one lamp's address, for a network that drops multicast */
  lookForLamps(ip) {
    this.#adoptUntil = this.#clock.now() + ADOPT_WINDOW_MS;
    this.scan(ip);
  }

  /** Asks lamps for their id and model; known lamps' addresses are refreshed from the answers. */
  scan(ip) {
    const { scanAddress, scanPort } = this.#options;
    this.#send(scanMessage(), scanPort, ip ?? scanAddress);
  }

  /** Sends a command to a lamp. Never acknowledged: a failure to send at all is all that can be known. */
  send(ip, message) {
    return this.#send(message, this.#options.commandPort, ip);
  }

  #send(message, port, ip) {
    return new Promise((resolve, reject) => {
      if (!this.#socket) return reject(new Error('The Govee socket is closed'));
      this.#socket.send(JSON.stringify(message), port, ip, (err) => (err ? reject(err) : resolve()));
    });
  }

  #receive(data, from) {
    const drop = (reason) => this.#log.debug('Dropped a Govee datagram', { from: from.address, reason });
    let msg;
    try {
      msg = JSON.parse(data.toString('utf8')).msg;
    } catch {
      return drop('not JSON');
    }
    const fields = msg?.data;
    if (fields === null || typeof fields !== 'object') return drop('no data');
    if (msg.cmd === 'scan') {
      const { device, sku, ip } = fields;
      if (typeof device !== 'string' || !DEVICE_ID.test(device)) return drop('malformed device id');
      if (typeof sku !== 'string' || !SKU.test(sku)) return drop('malformed model');
      if (!isPrivateIpv4(ip)) return drop('ip is not a private address');
      const known = this.#isKnown(device.toUpperCase());
      if (!known && !this.adopting) return drop('a new lamp outside "Look for lamps"');
      this.emit('lamp', { device: device.toUpperCase(), sku: sku.toUpperCase(), address: from.address });
      return;
    }
    if (msg.cmd === 'devStatus') {
      const { onOff, brightness } = fields;
      if (
        (onOff !== 0 && onOff !== 1) ||
        !Number.isInteger(brightness) ||
        brightness < 0 ||
        brightness > 100
      ) {
        return drop('malformed status');
      }
      this.emit('status', { address: from.address, on: onOff === 1, brightness: Math.max(1, brightness) });
      return;
    }
    drop('unknown command');
  }
}

const isMulticast = (address) => Number(address.split('.')[0]) >= 224 && Number(address.split('.')[0]) <= 239;
