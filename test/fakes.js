// Stand-ins for the real hardware, so no test ever reaches a real bridge, lamp or stick.
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { hexToXy } from '../src/color.js';
import { hueDriver } from '../src/drivers/hue.js';
import { buildApp } from '../src/main.js';

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until `check` answers something truthy, and answers that. */
export async function until(check, ms = 4000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(20)) {
    const value = await check();
    if (value) return value;
  }
  throw new Error(`Still not true after ${ms} ms: ${check}`);
}

/** Three lights the way a bridge lists them: a colour bulb, a white one that is off, and a colour one. */
const LIGHTS = [
  {
    id: 'light-1',
    name: 'Desk lamp',
    mac: '00:17:88:01:00:00:00:01-0b',
    on: true,
    brightness: 50,
    xy: hexToXy('#ff0000'),
  },
  { id: 'light-2', name: 'Ceiling', mac: '00:17:88:01:00:00:00:02-0b', on: false, brightness: 80 },
  {
    id: 'light-3',
    name: 'Shelf',
    mac: '00:17:88:01:00:00:00:03-0b',
    on: true,
    brightness: 100,
    xy: hexToXy('#0000ff'),
  },
];

function resources(lights) {
  return lights.flatMap(({ id, name, mac, on, brightness, xy, away }) => [
    {
      ...{ id, type: 'light', owner: { rid: `device-${id}` }, on: { on }, dimming: { brightness } },
      color_temperature: {
        mirek: xy ? null : 366,
        mirek_valid: !xy,
        mirek_schema: { mirek_minimum: 153, mirek_maximum: 500 },
      },
      ...(xy ? { color: { xy } } : {}),
    },
    {
      id: `zigbee-${id}`,
      type: 'zigbee_connectivity',
      owner: { rid: `device-${id}` },
      mac_address: mac,
      status: away ? 'connectivity_issue' : 'connected',
    },
    {
      ...{ id: `device-${id}`, type: 'device', metadata: { name } },
      product_data: { product_name: 'Hue color lamp', model_id: 'LCT015' },
      services: [
        { rid: id, rtype: 'light' },
        { rid: `zigbee-${id}`, rtype: 'zigbee_connectivity' },
      ],
    },
  ]);
}

/** A Hue bridge over plain HTTP: the v2 resource list, light commands (kept in `puts`) and the event stream. */
export async function fakeBridge(lights = LIGHTS, port = 0) {
  const data = resources(lights);
  const streams = new Set();
  const bridge = { puts: [], keys: [], held: [], streams };
  const server = http.createServer((req, res) => {
    bridge.keys.push(req.headers['hue-application-key']);
    if (req.url === '/eventstream/clip/v2') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('retry: 50\n\n'); // tests do not wait three seconds for a reconnection
      streams.add(res);
      return req.on('close', () => streams.delete(res));
    }
    if (bridge.stall && req.method === 'GET') return bridge.held.push(res); // a read that hangs
    let text = '';
    req.on('data', (chunk) => (text += chunk));
    return req.on('end', () => {
      const light = data.find((each) => req.url === `/clip/v2/resource/light/${each.id}`);
      if (req.method === 'PUT' && light) {
        const body = JSON.parse(text);
        bridge.puts.push({ id: light.id, body });
        // A bridge reports what it did, and whether the light now shows a white or a colour.
        const { dynamics: _dynamics, ...update } = body;
        if (body.color) update.color_temperature = { mirek: null, mirek_valid: false };
        if (body.color_temperature)
          update.color_temperature = { ...body.color_temperature, mirek_valid: true };
        bridge.push({ ...update, id: light.id, type: 'light' });
      }
      // A real bridge answers this for a lamp without power.
      const lost = req.method === 'PUT' && bridge.lost === light?.id;
      const description = `device (light) ${light?.id} has communication issues, command (.on.on) may not have effect`;
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({ errors: lost ? [{ description }] : [], data: req.method === 'GET' ? data : [] }),
      );
    });
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  bridge.url = `http://127.0.0.1:${server.address().port}`;
  /** Sends one changed resource down the event stream, as a bridge does when a light changes. */
  bridge.push = (update) => {
    const known = data.find((each) => each.id === update.id);
    for (const [key, value] of Object.entries(update)) {
      known[key] = typeof value === 'object' ? { ...known[key], ...value } : value;
    }
    const event = `id: 1:0\ndata: ${JSON.stringify([{ type: 'update', data: [update] }])}\n\n`;
    for (const stream of streams) stream.write(event);
  };
  /** Takes a light off the bridge, as the Hue app does, and says so on the event stream. */
  bridge.remove = (id) => {
    for (const each of data.filter((r) => r.id === `device-${id}` || r.owner?.rid === `device-${id}`))
      data.splice(data.indexOf(each), 1);
    const event = `id: 1:0\ndata: ${JSON.stringify([{ type: 'delete', data: [{ id, type: 'light' }] }])}\n\n`;
    for (const stream of streams) stream.write(event);
  };
  /** Lists more lights, saying nothing: what is read next has them. */
  bridge.add = (more) => data.push(...resources(more));
  /** Cuts the event stream and nothing else, as a bridge does to a stream that has been idle. */
  bridge.endStream = () => streams.forEach((stream) => stream.destroy());
  /** Ends the reads that were left hanging, unanswered. */
  bridge.fail = () => bridge.held.splice(0).forEach((res) => res.destroy());
  bridge.close = () => {
    for (const stream of streams) stream.destroy();
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  };
  return bridge;
}

/** A Zigbee driver that reports what a test tells it to and keeps what it is sent. */
export function stubDriver(id = 'zigbee') {
  const stub = {
    id,
    name: id,
    sets: [],
    actions: {},
    status: () => ({ status: 'ok', message: null, actions: [] }),
  };
  stub.start = async (report) => (stub.report = report);
  stub.stop = async () => {};
  stub.set = async (nativeId, change) => stub.sets.push({ nativeId, change });
  return stub;
}

/** The server on an empty data folder with a fake bridge (and whatever other drivers a test adds). */
export async function startApp(t, { home, extraDrivers = [], lights, pace, leftMs = 0, blinkMs = 20 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-'));
  const bridge = await fakeBridge(lights);
  const hue = { ip: bridge.url, username: 'test-key', bridgeId: 'TESTBRIDGE' };
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ hue, hostname: 'lights.example.org' }));
  if (home) fs.writeFileSync(path.join(dir, 'home.json'), JSON.stringify(home));
  const makeDrivers = (options) => [hueDriver(options), ...extraDrivers];
  const starting = buildApp({ dir, level: 'silent', makeDrivers, pace, leftMs, blinkMs });
  // The bridge is closed even when the app does not start, or the test would never end.
  t.after(async () => {
    await starting.then((app) => app.close()).catch(() => {});
    await bridge.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const app = await starting;
  const api = async (method, url, payload, headers = {}) => {
    const res = await app.inject({ method, url: `/api/v1${url}`, payload, headers });
    return { status: res.statusCode, body: res.body ? res.json() : null };
  };
  const state = async () => (await api('GET', '/state')).body;
  const device = async (name) => (await state()).devices.find((each) => each.name === name);
  const act = (...actions) => api('POST', '/actions', { actions });
  await until(async () => (await state()).devices.filter((each) => each.reachable).length >= 3);
  return { app, dir, bridge, api, state, device, act };
}

/** An ESPHome board's web server: dimmable lights on its event stream, and the requests it was sent. */
export async function fakeBoard(names = ['Shelf strip']) {
  const lights = names.map((name) => ({ id: `light/${name}`, state: 'ON', brightness: 153 }));
  const board = { got: [] };
  const streams = new Set();
  const send = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const server = http.createServer((req, res) => {
    if (req.url === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('event: ping\ndata: \n\n'); // older firmware pings with nothing
      send(res, 'ping', { title: 'shelf' });
      for (const light of lights) send(res, 'state', { ...light, name: light.id.slice(6), domain: 'light' });
      streams.add(res);
      return req.on('close', () => streams.delete(res));
    }
    board.got.push(`${req.method} ${req.url}`);
    // A board reports what it now shows, unless its event stream has stalled (`board.stalled`).
    const { pathname, searchParams } = new URL(req.url, 'http://board');
    const light = lights.find((each) => decodeURIComponent(pathname).startsWith(`/${each.id}/`));
    light.state = pathname.endsWith('/turn_off') ? 'OFF' : 'ON';
    if (searchParams.has('brightness')) light.brightness = Number(searchParams.get('brightness'));
    if (!board.stalled) for (const stream of streams) send(stream, 'state', light);
    return res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  board.host = `127.0.0.1:${server.address().port}`;
  board.close = () => {
    for (const stream of streams) stream.destroy();
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  };
  return board;
}

/** A Govee floor lamp on the loopback address: answers scans and status requests, keeps its commands. */
export async function fakeLamp() {
  const socket = dgram.createSocket('udp4');
  const lamp = {
    got: [],
    status: { onOff: 1, brightness: 70, color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 0 },
  };
  const id = { ip: '127.0.0.1', device: 'AA:BB:CC:DD:EE:FF:00:11', sku: 'H60B0' };
  socket.on('message', (text, from) => {
    const { cmd, data } = JSON.parse(text).msg;
    const answer = { scan: id, devStatus: lamp.status }[cmd];
    if (!answer) return lamp.got.push({ cmd, data });
    return socket.send(JSON.stringify({ msg: { cmd, data: answer } }), from.port, from.address);
  });
  await new Promise((resolve) => socket.bind(0, '127.0.0.1', resolve));
  const { port } = socket.address();
  lamp.net = { scanAddress: '127.0.0.1', scanPort: port, listenPort: 0, commandPort: port };
  /** The frames of every `ptReal` command so far, as lists of their meaningful bytes after 0x33. */
  lamp.frames = () =>
    lamp.got
      .filter((each) => each.cmd === 'ptReal')
      .flatMap((each) => each.data.command)
      .map((frame) => [...Buffer.from(frame, 'base64').subarray(1, 19)].join(' ').replace(/( 0)+$/, ''));
  lamp.close = () => socket.close();
  return lamp;
}
