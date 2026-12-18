import { EventSource } from 'eventsource';
import { Agent, fetch } from 'undici';
import { fail } from '../color.js';

const REQUEST_MS = 5000;
/** How often a board sends a ping, and how often here is looked whether it did. */
const PING_MS = 10_000;
/** A `.local` name resolves in milliseconds when only IPv4 is asked for, and in five seconds otherwise. */
const ipv4 = new Agent({ connect: { family: 4 } });
const HOST = /^([a-z0-9-]+\.local|(10\.\d{1,3}|192\.168|172\.(1[6-9]|2\d|3[01]))(\.\d{1,3}){2})$/;
const ADD = {
  name: 'add',
  label: 'Add a board',
  fields: [{ name: 'host', label: 'Board address' }],
};
const ON = { type: 'boolean' };
const PERCENT = { type: 'number', min: 1, max: 100, unit: '%' };

/**
 * ESPHome boards through the web server in their firmware (`web_server:` in the board's YAML): its event
 * stream for live state, plain requests for commands. Lights only, with power and brightness.
 * `config.esphome.boards` holds each board's address.
 */
export function esphomeDriver({ config, save, log, pingMs = PING_MS }) {
  const boards = (config.esphome ??= { boards: [] }).boards;
  const links = new Map(); // host -> { stream, heard, up, title, lights: entity id -> what the board last said }
  let report, changed, watch;

  /** A board's lights as devices; the board counts brightness to 255. */
  const sightings = (host, link) =>
    [...link.lights].map(([id, light]) => {
      const dims = light.brightness !== undefined;
      const brightness = Math.max(1, Math.round(light.brightness / 2.55));
      return {
        nativeId: `${host}/${id}`,
        address: link.title ? `esphome:${link.title}/${id}` : null,
        name: light.name ?? id,
        kind: 'light',
        model: `ESPHome ${link.title ?? host}`,
        parent: null,
        reachable: link.up,
        capabilities: dims ? { on: ON, brightness: PERCENT } : { on: ON },
        state: { on: light.state === 'ON', ...(dims ? { brightness } : {}) },
      };
    });

  function mark(host, link, up) {
    link.up = up;
    log[up ? 'info' : 'warn']({ board: host }, up ? 'ESPHome board answers' : 'ESPHome board is away');
    report(sightings(host, link));
    changed();
  }

  function heard(host, link) {
    link.heard = Date.now();
    if (!link.up) mark(host, link, true);
  }

  function listen(host) {
    const link = links.get(host) ?? { up: false, heard: 0, lights: new Map() };
    links.set(host, link);
    link.stream?.close();
    link.stream = new EventSource(`http://${host}/events`, {
      fetch: (url, init) => fetch(url, { ...init, dispatcher: ipv4 }),
    });
    // An event that cannot be read is skipped (older firmware pings with nothing): a throw here ends the server.
    const on = (kind, handle) =>
      link.stream.addEventListener(kind, ({ data }) => {
        try {
          handle(data ? JSON.parse(data) : {});
          heard(host, link);
        } catch (err) {
          log.debug({ board: host, error: err.message }, 'ESPHome event not understood');
        }
      });
    on('ping', ({ title }) => (link.title = title ?? link.title));
    // The first event for a light carries its name; later ones only what changed. One taken out stays out.
    on('state', (entity) => {
      const removed = boards.find((board) => board.host === host)?.removed ?? [];
      if (!entity.id?.startsWith('light/') || removed.includes(entity.id)) return;
      link.lights.set(entity.id, { ...link.lights.get(entity.id), ...entity });
      report(sightings(host, link));
    });
  }

  function check() {
    for (const [host, link] of links) {
      const silent = Date.now() - link.heard;
      if (link.up && silent > pingMs * 4.5) mark(host, link, false);
      // On weak Wi-Fi a connection stalls while the board is there: a new one mostly answers within a second.
      // One that lost its power leaves its connection open and silent too; CLOSED gave up on an HTTP error.
      if (silent > pingMs * 2.5 || link.stream.readyState === EventSource.CLOSED) listen(host);
    }
  }

  async function set(nativeId, change) {
    const [host, ...entity] = nativeId.split('/');
    const verb = change.on === false ? 'turn_off' : 'turn_on';
    const url = new URL(`http://${host}/${entity.join('/')}/${verb}`);
    if (change.brightness !== undefined)
      url.searchParams.set('brightness', Math.round(change.brightness * 2.55));
    if (change.transitionMs !== undefined) url.searchParams.set('transition', change.transitionMs / 1000);
    const signal = AbortSignal.timeout(REQUEST_MS);
    const res = await fetch(url, { method: 'POST', dispatcher: ipv4, signal });
    await res.arrayBuffer();
    if (!res.ok) throw fail(502, 'device_refused', `The board said: HTTP ${res.status}`);
    // What it took, should its stream have stalled: a board called away says that, not what it said before.
    const light = links.get(host)?.lights.get(entity.join('/'));
    const level = url.searchParams.get('brightness');
    if (light)
      Object.assign(
        light,
        { state: change.on === false ? 'OFF' : 'ON' },
        verb === 'turn_on' && level && { brightness: +level },
      );
  }

  const actions = {
    async add({ host }) {
      const name = String(host ?? '')
        .trim()
        .toLowerCase();
      if (!HOST.test(name))
        throw fail(400, 'bad_request', "Enter the board's address on your home network, like strip.local.");
      const signal = AbortSignal.timeout(REQUEST_MS);
      const res = await fetch(`http://${name}/events`, { dispatcher: ipv4, signal }).catch(() => null);
      await res?.body?.cancel();
      if (!res?.headers.get('content-type')?.includes('text/event-stream')) {
        const message =
          'No ESPHome board answered there. It needs power, Wi-Fi and "web_server:" in its YAML.';
        throw fail(502, 'device_unreachable', message);
      }
      const board = boards.find((each) => each.host === name);
      if (board)
        delete board.removed; // added again: with every light it has
      else boards.push({ host: name });
      await save();
      log.info({ board: name }, 'Added an ESPHome board');
      listen(name);
    },
  };

  return {
    id: 'esphome',
    name: 'ESPHome',
    actions,
    set,
    /** Taking a light out keeps it out; taking out a board's last light forgets the board. */
    remove(nativeId) {
      const [host, ...entity] = nativeId.split('/');
      const link = links.get(host);
      const board = boards.find((each) => each.host === host);
      link?.lights.delete(entity.join('/'));
      if (link?.lights.size && board) (board.removed ??= []).push(entity.join('/'));
      else {
        link?.stream.close();
        links.delete(host);
        if (board) boards.splice(boards.indexOf(board), 1);
      }
      return save();
    },
    status() {
      const setup = 'Type the address of an ESPHome board, like strip.local. Its YAML needs "web_server:".';
      if (boards.length === 0) return { status: 'setup', message: setup, actions: [ADD] };
      if ([...links.values()].some((link) => link.up)) return { status: 'ok', message: null, actions: [ADD] };
      const message = 'The board is not answering. Check that it has power and Wi-Fi.';
      return { status: 'unreachable', message, actions: [ADD] };
    },
    async start(onReport, onChanged) {
      [report, changed] = [onReport, onChanged];
      for (const { host } of boards) listen(host);
      watch = setInterval(check, pingMs);
    },
    async stop() {
      clearInterval(watch);
      for (const link of links.values()) link.stream.close();
    },
  };
}
