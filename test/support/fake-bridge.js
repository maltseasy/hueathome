import http from 'node:http';
import https from 'node:https';
import { TEST_BRIDGE_ID } from './test-certs.js';

const defaultLights = () => ({
  1: {
    name: 'Desk lamp',
    state: {
      on: true,
      bri: 127,
      hue: 0,
      sat: 254,
      xy: [0.6, 0.3],
      ct: 300,
      colormode: 'hs',
      reachable: true,
    },
  },
  2: { name: 'Ceiling', state: { on: false, bri: 254, ct: 400, colormode: 'ct', reachable: true } },
  3: { name: 'Smart plug', state: { on: true, reachable: false } },
});

const defaultGroups = () => ({
  1: {
    name: 'Bedroom',
    type: 'Room',
    lights: ['1', '2'],
    action: { on: false, bri: 200, ct: 350, colormode: 'ct' },
  },
  2: { name: 'Entertainment area', type: 'Entertainment', lights: ['1'], action: { on: true } },
});

/**
 * Stands in for a real Hue bridge: speaks just enough of its local v1 API for
 * the tests and for `npm run demo`.
 * Plain HTTP unless given a certificate, from test-certs.js, to serve HTTPS as a real bridge does.
 */
export class FakeBridge {
  username = 'fake-bridge-user';
  /** Every request received, as "METHOD /path", in order. */
  received = [];
  /** Every PUT received, as { path, body }. */
  puts = [];
  /** Pairing only succeeds while this is true, like the real link button. */
  linkButtonPressed = false;
  /** While true, connections are dropped without an answer, like a bridge that lost power. */
  offline = false;
  /** How many searches for new lights have been started. */
  searches = 0;
  /** Lights a search will find, in GET /lights form keyed by id. They join when a search starts. */
  unpairedLights = {};
  /** While true, the bridge refuses to touchlink, as some firmware does. */
  refuseTouchlink = false;
  #server;
  #pairAttempts = 0;
  #autoPressAfter;

  /**
   * @param {object} [options]
   * @param {object} [options.lights] as the bridge's GET /lights would return them
   * @param {object} [options.groups] as GET /groups would, minus the computed "state"
   * @param {number} [options.autoPressAfter] press the link button by itself after this many
   *   failed pairing attempts (for the demo, where nobody can press it)
   * @param {string} [options.bridgeId] the id it reports, as a real bridge does, in upper case
   * @param {{cert: string, key: string}} [options.tls] serve HTTPS with this certificate
   */
  constructor({
    lights = defaultLights(),
    groups = defaultGroups(),
    autoPressAfter = Infinity,
    bridgeId = TEST_BRIDGE_ID,
    tls,
  } = {}) {
    this.lights = withUniqueIds(lights);
    this.bridgeId = bridgeId;
    this.groups = groups;
    this.#autoPressAfter = autoPressAfter;
    const handle = (req, res) => this.#handle(req, res);
    this.#server = tls ? https.createServer(tls, handle) : http.createServer(handle);
  }

  /** Address in the form the app expects for a bridge: host:port. */
  get address() {
    return `127.0.0.1:${this.#server.address().port}`;
  }

  start(port = 0) {
    return new Promise((resolve) => this.#server.listen(port, '127.0.0.1', resolve));
  }

  stop() {
    return new Promise((resolve) => {
      this.#server.closeAllConnections();
      this.#server.close(resolve);
    });
  }

  async #handle(req, res) {
    if (this.offline) {
      req.socket.destroy();
      return;
    }
    this.received.push(`${req.method} ${req.url}`);
    req.setEncoding('utf8');
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(this.#respond(req.method, req.url, body)));
  }

  #respond(method, url, body) {
    const error = (type, description) => [{ error: { type, address: url, description } }];

    // Answered to anyone, as a real bridge does: how a client learns which bridge it reached.
    if (method === 'GET' && url === '/api/config') {
      return { name: 'Hue Bridge', bridgeid: this.bridgeId, modelid: 'BSB002', apiversion: '1.78.0' };
    }
    if (method === 'POST' && url === '/api') {
      if (this.#pairAttempts++ >= this.#autoPressAfter) this.linkButtonPressed = true;
      if (!this.linkButtonPressed) return error(101, 'link button not pressed');
      return [{ success: { username: this.username } }];
    }

    const prefix = `/api/${this.username}`;
    if (!url.startsWith(prefix)) return error(1, 'unauthorized user');
    const path = url.slice(prefix.length);

    if (method === 'GET' && path === '/lights') return this.lights;
    if (method === 'GET' && path === '/groups') return this.#groupsWithState();
    if (method === 'POST' && path === '/lights') {
      this.searches++;
      Object.assign(this.lights, withUniqueIds(this.unpairedLights));
      this.unpairedLights = {};
      return [{ success: { '/lights': 'Searching for new devices' } }];
    }
    const deleted = method === 'DELETE' && path.match(/^\/lights\/(\w+)$/)?.[1];
    if (deleted && this.lights[deleted]) {
      delete this.lights[deleted];
      for (const group of Object.values(this.groups))
        group.lights = group.lights.filter((id) => id !== deleted);
      return [{ success: `/lights/${deleted} deleted` }];
    }
    if (method === 'PUT' && path === '/config') {
      this.puts.push({ path, body });
      if (this.refuseTouchlink) return error(6, 'parameter, touchlink, not available');
      return Object.keys(body).map((key) => ({ success: { [`/config/${key}`]: body[key] } }));
    }
    if (method === 'PUT') {
      this.puts.push({ path, body });
      const named =
        this.lights[path.match(/^\/lights\/(\w+)$/)?.[1]] ??
        this.groups[path.match(/^\/groups\/(\w+)$/)?.[1]];
      if (named) {
        named.name = body.name;
        return [{ success: { [`${path}/name`]: body.name } }];
      }
      const light = this.lights[path.match(/^\/lights\/(\w+)\/state$/)?.[1]];
      const group = this.groups[path.match(/^\/groups\/(\w+)\/action$/)?.[1]];
      if (!light && !group) return error(3, `resource, ${path}, not available`);
      for (const target of light ? [light] : group.lights.map((id) => this.lights[id])) {
        this.#apply(target.state, body);
      }
      if (group) Object.assign(group.action, body);
      return Object.keys(body).map((key) => ({ success: { [`${path}/${key}`]: body[key] } }));
    }
    return error(4, 'method not available');
  }

  /** Applies a command the way a bulb would: only fields it has, and it tracks the colour mode. */
  #apply(state, body) {
    for (const [key, value] of Object.entries(body)) {
      if (key in state) state[key] = value;
    }
    if ('hue' in body && 'hue' in state) state.colormode = 'hs';
    else if ('ct' in body && 'ct' in state) state.colormode = 'ct';
  }

  #groupsWithState() {
    const result = {};
    for (const [id, group] of Object.entries(this.groups)) {
      const states = group.lights.map((lightId) => this.lights[lightId].state);
      result[id] = {
        ...group,
        state: { any_on: states.some((s) => s.on), all_on: states.every((s) => s.on) },
      };
    }
    return result;
  }
}

/**
 * Gives each light without one the uniqueid a bridge reports ("00:17:88:01:00:00:00:07-0b"), made
 * from its number, so tests and the demo get stable addresses without spelling them out.
 */
function withUniqueIds(lights) {
  for (const [number, light] of Object.entries(lights)) {
    const tail = Number(number).toString(16).padStart(2, '0');
    light.uniqueid ??= `00:17:88:01:00:00:00:${tail}-0b`;
  }
  return lights;
}
