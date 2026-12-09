import { DeviceError, UnreachableError } from '../../errors.js';
import { Driver } from '../driver.js';
import { zigbeeNode } from './node-version.js';
import { ZigbeeDevices } from './zigbee-devices.js';
import { costOf } from './zigbee-map.js';
import { networkFiles, networkIdentity, protectNetwork } from './zigbee-network.js';

/** A stick that is away is looked for again this often. */
export const RETRY_MS = 30_000;
const JOIN_SECONDS = 120;

const JOIN = { name: 'join', label: 'Add a device' };
const STOP_JOIN = { name: 'stopJoin', label: 'Stop adding' };
const USE_NODE_24 = 'Install the service with Node 24 (see the README).';
const MESSAGES = {
  starting: 'Starting the Zigbee stick.',
  away: 'The Zigbee stick is not answering. Check that it is plugged into this Mac. It is tried again every 30 seconds.',
  joining:
    'Reset the bulb so it starts pairing (the leaflet in its box says how) and keep it near the stick. ' +
    'A Third Reality bulb: switch the bulb off and on 5 times, about a second apart, and leave it on; ' +
    'it flashes colours, then turns white.',
  reset: (copy) =>
    'The Zigbee stick has started a new, empty network, so the bulbs no longer answer it. The old ' +
    `network's files are in ${copy} in the data folder: put them back, or add the bulbs again.`,
};

/**
 * Zigbee bulbs and plugs on a USB stick in this Mac, without any bridge. Nothing but this server
 * commands them, so their state is what was last sent, corrected by reading it when the server
 * starts, when a device joins and when its power comes back.
 */
export class ZigbeeDriver extends Driver {
  commandsPerSecond = 5;
  #settings;
  #log;
  #portPath;
  #folder;
  #openStack;
  #nodeVersion;
  /** What openStack built, while the stick is in use. */
  #stack = null;
  #condition = { status: 'unreachable', message: MESSAGES.starting };
  #joining = false;
  #stopped = false;
  /** Whether the stick's absence has been logged, so each change is logged once. */
  #failing = false;
  #retryTimer = null;
  #devices;

  /**
   * @param {object} deps
   * @param {import('../../json-file.js').JsonFile} deps.settings
   * @param {import('../../logger.js').Logger} deps.logger
   * @param {import('../../clock.js').systemClock} deps.clock
   * @param {string} deps.portPath the stick's serial port
   * @param {string} deps.folder where the network's files are kept
   * @param {typeof import('./stack.js').openStack} deps.openStack
   * @param {string} [deps.nodeVersion]
   */
  constructor({ settings, logger, clock, portPath, folder, openStack, nodeVersion = process.versions.node }) {
    super({ id: 'zigbee', name: 'Zigbee', clock });
    this.#settings = settings;
    this.#log = logger;
    this.#portPath = portPath;
    this.#folder = folder;
    this.#openStack = openStack;
    this.#nodeVersion = nodeVersion;
    this.#devices = new ZigbeeDevices({ clock, logger });
    this.#devices.on('device', (sighting) => this.emit('device', sighting));
    this.#devices.on('gone', (nativeId) => this.emit('gone', nativeId));
  }

  get busy() {
    return this.#devices.busy;
  }

  cost(_nativeId, change) {
    return costOf(change);
  }

  get actions() {
    return { join: () => this.#permitJoin(JOIN_SECONDS), stopJoin: () => this.#permitJoin(0) };
  }

  status() {
    if (this.#condition.status !== 'ok') return { ...this.#condition, actions: [] };
    if (this.#joining) return { status: 'ok', message: MESSAGES.joining, actions: [STOP_JOIN] };
    return { ...this.#condition, actions: [JOIN] };
  }

  /** Starts the stick without waiting for it: one that is away holds nothing up. */
  async start() {
    if (zigbeeNode(this.#nodeVersion) === 'broken') {
      this.#log.warn('Node version cannot drive the Zigbee stick', { node: this.#nodeVersion });
      const message = `Node ${this.#nodeVersion} has a bug that loses data from the Zigbee stick. ${USE_NODE_24}`;
      return this.#become('unreachable', message);
    }
    this.#connect();
  }

  async stop() {
    this.#stopped = true;
    this.#letGo();
    await this.#stack?.close();
  }

  async set(nativeIds, change) {
    const failures = [];
    await Promise.all(
      nativeIds.map(async (nativeId) => {
        try {
          if (this.#condition.status !== 'ok') throw new UnreachableError(this.#condition.message);
          await this.#devices.set(nativeId, change);
        } catch (error) {
          failures.push({ nativeId, error });
        }
      }),
    );
    return failures;
  }

  async remove(nativeId) {
    await this.#devices.remove(nativeId);
  }

  // ---- the stick ------------------------------------------------------------------------------

  async #connect() {
    let stack = null;
    try {
      const network = networkIdentity({ settings: this.#settings, folder: this.#folder });
      const { existed, copy } = protectNetwork(this.#folder, this.clock.now());
      stack = this.#openStack({
        portPath: this.#portPath,
        network,
        files: networkFiles(this.#folder),
        logger: this.#log,
      });
      this.#stack = stack;
      this.#listen(stack);
      const result = await stack.start();
      if (this.#stopped || this.#stack !== stack) return await stack.close();
      this.#log.info('Zigbee stick started', { result });
      this.#failing = false;
      // Never tried again by itself: it would come up as if nothing had happened, without the bulbs.
      if (result === 'reset' && existed) {
        this.#log.warn('Zigbee stick started a new network', { copy });
        this.#become('unreachable', MESSAGES.reset(copy));
        this.#stack = null;
        return await stack.close();
      }
      await this.#ready(stack);
    } catch (err) {
      await this.#lost(stack, err);
    }
  }

  /** The stick is up: every device already on its network is read and reported. */
  async #ready(stack) {
    const unlisted = zigbeeNode(this.#nodeVersion) === 'unlisted';
    const version = this.#nodeVersion.split('.').slice(0, 2).join('.');
    this.#become(
      'ok',
      unlisted
        ? `This server runs on Node ${version}, which the Zigbee stack does not list. ${USE_NODE_24}`
        : null,
    );
    await this.#devices.start(stack);
    if (this.#stack === stack) this.emit('synced');
  }

  #listen(stack) {
    // A stack that has been replaced may still have something to say.
    const on = (event, handle) =>
      stack.controller.on(event, (payload) => {
        if (!this.#stopped && this.#stack === stack) handle(payload);
      });
    on('adapterDisconnected', () => this.#lost(stack, new Error('The stick was unplugged')));
    on('permitJoinChanged', ({ permitted }) => {
      this.#joining = permitted;
      this.emit('status');
    });
    on('deviceInterview', ({ status, device }) => this.#devices.interviewed(status, device));
    on('deviceAnnounce', ({ device }) => this.#devices.announced(device.ieeeAddr));
    on('deviceLeave', ({ ieeeAddr }) => this.#devices.left(ieeeAddr));
    on('lastSeenChanged', ({ device }) => this.#devices.heard(device.ieeeAddr));
    on('message', ({ device, ...message }) => this.#devices.message(device.ieeeAddr, message));
  }

  /** The stick cannot be used: every device goes, and it is tried again later. */
  async #lost(stack, err) {
    if (this.#stack !== stack) return;
    this.#stack = null;
    if (!this.#stopped) {
      if (!this.#failing) this.#log.warn('Zigbee stick is not answering', { error: err.message });
      this.#failing = true;
      this.#letGo();
      this.#become('unreachable', err instanceof UnreachableError ? err.message : MESSAGES.away);
    }
    await stack?.close();
    if (!this.#stopped) this.#retryTimer = this.clock.setTimeout(() => this.#connect(), RETRY_MS);
  }

  #letGo() {
    this.clock.clearTimeout(this.#retryTimer);
    this.#joining = false;
    this.#devices.clear(new UnreachableError(MESSAGES.away));
  }

  #become(status, message) {
    const before = this.#condition;
    this.#condition = { status, message };
    if (before.status !== status || before.message !== message) this.emit('status');
  }

  async #permitJoin(seconds) {
    try {
      await this.#stack.controller.permitJoin(seconds);
    } catch (err) {
      throw new DeviceError('The Zigbee stick did not do that. Try again.', { cause: err });
    }
    this.#log.info(seconds ? 'Opened the Zigbee network to new devices' : 'Closed the Zigbee network');
  }
}
