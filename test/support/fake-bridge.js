import { randomUUID } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { bridgeResources, groupResources, lightResources, merge, resourceId } from './fake-hue-resources.js';
import { TEST_BRIDGE_ID } from './test-certs.js';

/** @returns {Record<number, import('./fake-hue-resources.js').LightSpec>} */
const defaultLights = () => ({
  1: { name: 'Desk lamp', on: true, brightness: 50, mirek: null, xy: { x: 0.7006, y: 0.2993 } },
  2: { name: 'Ceiling', kind: 'ambiance', on: false, brightness: 100, mirek: 400 },
  3: { name: 'Smart plug', kind: 'plug', on: true, reachable: false },
});
const defaultRooms = () => ({ 1: { name: 'Bedroom', lights: [1, 2] } });

const V2 = '/clip/v2/resource';
const EVENTS = '/eventstream/clip/v2';

/**
 * Stands in for a real Hue bridge: speaks just enough of its local API for the tests and for
 * `npm run demo`. v2 for lights, rooms and the event stream; v1 only for what still needs it
 * (pairing, touchlink) and for `/api/config`, which says which bridge answered.
 * Plain HTTP unless given a certificate, from test-certs.js, to serve HTTPS as a real bridge does.
 */
export class FakeBridge {
  username = 'fake-bridge-user';
  /** Every request received, as "METHOD /path", in order. */
  received = [];
  /** Every PUT received, as { path, body }; v1 paths without the /api/<key> in front. */
  puts = [];
  /** Pairing only succeeds while this is true, like the real link button. */
  linkButtonPressed = false;
  /** How many searches for new lights have been started. */
  searches = 0;
  /** Lights a search will find, as LightSpecs keyed by number. They join when a search starts. */
  unpairedLights = {};
  /** While true, the bridge refuses to touchlink, as some firmware does. */
  refuseTouchlink = false;
  /** While true, events are kept back instead of being sent; releaseEvents() sends them. */
  holdEvents = false;
  #server;
  #offline = false;
  #pairAttempts = 0;
  #autoPressAfter;
  /** id -> resource, in the order a bridge lists them. */
  #resources = new Map();
  #streams = new Set();
  #held = [];

  /**
   * @param {object} [options]
   * @param {Record<number, import('./fake-hue-resources.js').LightSpec>} [options.lights]
   * @param {Record<number, {name: string, lights: number[]}>} [options.rooms]
   * @param {Record<number, {name: string, lights: number[]}>} [options.zones]
   * @param {number} [options.autoPressAfter] press the link button by itself after this many
   *   failed pairing attempts (for the demo, where nobody can press it)
   * @param {string} [options.bridgeId] the id it reports, as a real bridge does, in upper case
   * @param {{cert: string, key: string}} [options.tls] serve HTTPS with this certificate
   */
  constructor({
    lights = defaultLights(),
    rooms = defaultRooms(),
    zones = {},
    autoPressAfter = Infinity,
    bridgeId = TEST_BRIDGE_ID,
    tls,
  } = {}) {
    this.bridgeId = bridgeId;
    this.#autoPressAfter = autoPressAfter;
    for (const resource of bridgeResources(bridgeId)) this.#add(resource);
    for (const [n, spec] of Object.entries(lights)) this.addLight(Number(n), spec);
    const deviceOf = (n) => this.light(n).owner.rid;
    for (const [n, room] of Object.entries(rooms)) {
      for (const resource of groupResources('room', n, room, deviceOf)) this.#add(resource);
    }
    for (const [n, zone] of Object.entries(zones)) {
      for (const resource of groupResources('zone', n, zone, deviceOf)) this.#add(resource);
    }
    const handle = (req, res) => this.#handle(req, res);
    this.#server = tls ? https.createServer(tls, handle) : http.createServer(handle);
  }

  /** Address in the form the app expects for a bridge: host:port. */
  get address() {
    return `127.0.0.1:${this.#server.address().port}`;
  }

  /** While true, connections are dropped without an answer, like a bridge that lost power. */
  get offline() {
    return this.#offline;
  }

  set offline(value) {
    this.#offline = value;
    if (value) this.#closeStreams();
  }

  /** How many event streams are open. */
  get streams() {
    return this.#streams.size;
  }

  start(port = 0) {
    return new Promise((resolve) => this.#server.listen(port, '127.0.0.1', resolve));
  }

  stop() {
    this.#closeStreams();
    return new Promise((resolve) => {
      this.#server.closeAllConnections();
      this.#server.close(resolve);
    });
  }

  /** The v2 light resource of light number n, as the bridge holds it now. */
  light(n) {
    return this.#resources.get(resourceId('light', n));
  }

  lightId(n) {
    return resourceId('light', n);
  }

  /** Adds a light (and its device) quietly, as if it had always been there. */
  addLight(n, spec) {
    const { light, device, connectivity } = lightResources(n, spec);
    const shared = this.#resources.get(device.id);
    if (shared) shared.services.splice(-1, 0, { rid: light.id, rtype: 'light' });
    else this.#add(device);
    this.#add(light);
    if (!this.#resources.has(connectivity.id)) this.#add(connectivity);
    return light;
  }

  /** Changes a light as the Hue app or a switch would, and tells the event stream. */
  update(n, patch) {
    const light = this.light(n);
    merge(light, structuredClone(patch));
    this.#event('update', [{ ...patch, id: light.id, owner: light.owner, type: 'light' }]);
  }

  /** The light's fitting gains or loses its Zigbee connection, and the event stream is told. */
  setReachable(n, reachable) {
    const device = this.#resources.get(this.light(n).owner.rid);
    const rid = device.services.find((s) => s.rtype === 'zigbee_connectivity').rid;
    const status = reachable ? 'connected' : 'connectivity_issue';
    this.#resources.get(rid).status = status;
    const owner = { rid: device.id, rtype: 'device' };
    this.#event('update', [{ id: rid, owner, status, type: 'zigbee_connectivity' }]);
  }

  /** Takes a light off the bridge without telling anyone, as if it vanished between two reads. */
  forget(n) {
    this.#resources.delete(resourceId('light', n));
  }

  /** Deletes a light's fitting as the Hue app does, and tells the event stream. */
  removeLight(n) {
    this.#removeDevice(this.#resources.get(this.light(n).owner.rid));
  }

  /** Sends the events kept back while holdEvents was true. */
  releaseEvents() {
    this.holdEvents = false;
    for (const chunk of this.#held.splice(0)) this.#write(chunk);
  }

  #add(resource) {
    this.#resources.set(resource.id, resource);
  }

  async #handle(req, res) {
    if (this.#offline) {
      req.socket.destroy();
      return;
    }
    this.received.push(`${req.method} ${req.url}`);
    req.setEncoding('utf8');
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    const authorised = req.headers['hue-application-key'] === this.username;
    if (req.url === EVENTS && req.method === 'GET') return this.#openStream(res, authorised);
    const { status = 200, json } = req.url.startsWith('/clip/v2/')
      ? this.#respondV2(req.method, req.url, body, authorised)
      : { json: this.#respondV1(req.method, req.url, body) };
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(json));
  }

  #respondV1(method, url, body) {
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
    if (method === 'PUT' && path === '/config') {
      this.puts.push({ path, body });
      if (this.refuseTouchlink) return error(6, 'parameter, touchlink, not available');
      return Object.keys(body).map((key) => ({ success: { [`/config/${key}`]: body[key] } }));
    }
    return error(4, 'method not available');
  }

  #respondV2(method, url, body, authorised) {
    const fail = (status, description) => ({ status, json: { errors: [{ description }], data: [] } });
    if (!authorised) return fail(403, 'unauthorized user');
    if (method === 'GET' && url === V2) {
      return { json: { errors: [], data: structuredClone([...this.#resources.values()]) } };
    }
    const [, type, id] = url.slice(V2.length).split('/');
    const resource = this.#resources.get(id);
    if (!resource || resource.type !== type) return fail(404, 'Not Found');
    const done = { json: { errors: [], data: [{ rid: id, rtype: type }] } };
    if (method === 'PUT') this.puts.push({ path: url, body });
    if (method === 'PUT' && type === 'light') {
      this.#event('update', [this.#command(resource, body)]);
      return done;
    }
    if (method === 'PUT' && type === 'grouped_light') {
      const lights = this.#lightsOf(resource.owner.rid);
      this.#event(
        'update',
        lights.map((light) => this.#command(light, body)),
      );
      return done;
    }
    if (method === 'PUT' && type === 'zigbee_device_discovery' && body?.action?.action_type === 'search') {
      this.#search();
      return done;
    }
    if (method === 'DELETE' && type === 'device') {
      this.#removeDevice(resource);
      return done;
    }
    return fail(405, 'method not available');
  }

  /** Applies a command the way a bulb would: only what it has, keeping its colour mode. Returns the event. */
  #command(light, body) {
    const changed = { id: light.id, id_v1: light.id_v1, owner: light.owner, type: 'light' };
    for (const key of ['on', 'dimming', 'color', 'color_temperature', 'gradient']) {
      if (body[key] && light[key]) changed[key] = merge(light[key], structuredClone(body[key]));
    }
    if (changed.color_temperature) light.color_temperature.mirek_valid = true;
    // A gradient shows its first point as the lamp's colour; a single colour ends the gradient.
    if (changed.gradient?.points?.length && light.color) {
      changed.color = merge(light.color, { xy: { ...changed.gradient.points[0].color.xy } });
    } else if (changed.color && light.gradient) {
      changed.gradient = merge(light.gradient, { points: [] });
    }
    if (changed.color && light.color_temperature) {
      changed.color_temperature = merge(light.color_temperature, { mirek: null, mirek_valid: false });
    }
    const effect = body.effects_v2?.action?.effect ?? body.effects?.effect;
    if (effect) {
      if (light.effects_v2) changed.effects_v2 = merge(light.effects_v2, { status: { effect } });
      if (light.effects) changed.effects = merge(light.effects, { status: effect });
    }
    return structuredClone(changed);
  }

  /** The lights a room, zone or the bridge home reaches. */
  #lightsOf(groupId) {
    const group = this.#resources.get(groupId);
    const all = [...this.#resources.values()].filter((r) => r.type === 'light');
    if (group.type === 'bridge_home') return all;
    const ids = new Set(group.children.map((child) => child.rid));
    return all.filter((light) => ids.has(light.id) || ids.has(light.owner.rid));
  }

  #search() {
    this.searches++;
    const specs = Object.entries(this.unpairedLights);
    this.unpairedLights = {};
    for (const [n, spec] of specs) {
      const light = this.addLight(Number(n), spec);
      const device = this.#resources.get(light.owner.rid);
      const connectivity = this.#resources.get(device.services.at(-1).rid);
      this.#event('add', structuredClone([device, connectivity, light]));
    }
  }

  #removeDevice(device) {
    const gone = [device.id, ...device.services.map((service) => service.rid)];
    const types = new Map(gone.map((id) => [id, this.#resources.get(id)?.type]));
    for (const id of gone) this.#resources.delete(id);
    for (const group of this.#resources.values()) {
      if (group.children) group.children = group.children.filter((child) => !gone.includes(child.rid));
    }
    this.#event(
      'delete',
      gone.map((id) => ({ id, type: types.get(id) })),
    );
  }

  #openStream(res, authorised) {
    if (!authorised) {
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ errors: [{ description: 'unauthorized user' }], data: [] }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    res.write(': hi\n\n');
    this.#streams.add(res);
    res.once('close', () => this.#streams.delete(res));
  }

  #event(type, data) {
    if (data.length === 0) return;
    const message = [{ creationtime: new Date().toISOString(), data, id: randomUUID(), type }];
    const chunk = `id: ${Math.floor(Date.now() / 1000)}:0\ndata: ${JSON.stringify(message)}\n\n`;
    if (this.holdEvents) this.#held.push(chunk);
    else this.#write(chunk);
  }

  #write(chunk) {
    for (const stream of this.#streams) stream.write(chunk);
  }

  #closeStreams() {
    for (const stream of this.#streams) stream.destroy();
    this.#streams.clear();
  }
}
