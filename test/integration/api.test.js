// The real server end to end, talking to a fake Hue bridge over HTTP.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { ConfigStore } from '../../src/config-store.js';
import { createHttpServer } from '../../src/http-server.js';
import { Logger } from '../../src/logger.js';
import { FakeBridge } from '../support/fake-bridge.js';
import { startTestApp } from '../support/test-app.js';
import { TEST_BRIDGE_ID } from '../support/test-certs.js';

const PAIR = '/api/drivers/hue/actions/pair';
const JSON_BODY = { 'content-type': 'application/json' };
/** Long enough for the server to have read one piece of a request before the next one arrives. */
const PIECE_GAP_MS = 50;
let bridge;
let app;

before(async () => {
  bridge = new FakeBridge();
  await bridge.start();
});
after(() => bridge.stop());

beforeEach(async () => {
  bridge.linkButtonPressed = false;
  bridge.puts.length = 0;
  bridge.searches = 0;
  bridge.refuseTouchlink = false;
  bridge.received.length = 0;
  app = await startTestApp();
});
afterEach(() => app.stop());

async function pair(target = app) {
  bridge.linkButtonPressed = true;
  const res = await target.post(PAIR, { ip: bridge.address });
  assert.equal(res.status, 200, JSON.stringify(res.body));
}

const logged = (pattern) => app.logs.filter((line) => pattern.test(line));
const savedPairing = (dataDir = app.dataDir) =>
  JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8')).hue;

/** The id a device from startOtherDevice reports at /api/config, so that it gets past the first check. */
const OTHER_DEVICE_ID = '001788FFFE00AAAA';

/**
 * Starts something on the network that is not the fake bridge, for as long as the test runs.
 * `answer(method, url)` decides each reply, as { status, headers, json }. Unless `reportsId` is
 * false, GET /api/config reports a bridge id the way a bridge does, without asking `answer`.
 * `requests` lists what it was asked.
 */
async function startOtherDevice(t, answer, { reportsId = true } = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    const identifies = reportsId && req.method === 'GET' && req.url === '/api/config';
    const {
      status = 200,
      headers = {},
      json,
    } = identifies ? { json: { bridgeid: OTHER_DEVICE_ID } } : answer(req.method, req.url);
    req.resume();
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(json));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  return { address: `127.0.0.1:${server.address().port}`, requests };
}

// ---- the web page ------------------------------------------------------------

test('serves the page and its assets with the right content types', async () => {
  const page = await app.get('/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /^text\/html/);
  assert.match(page.body, /<title>Home<\/title>/);

  assert.match((await app.get('/styles.css')).headers.get('content-type'), /^text\/css/);
  const script = await app.get('/js/main.js');
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type'), /^text\/javascript/);
});

test('every file the page loads actually exists', async () => {
  const page = (await app.get('/')).body;
  const urls = [...page.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(urls.length >= 2);
  for (const url of urls) assert.equal((await app.get(url)).status, 200, url);
});

test('the page can be added to a phone home screen: manifest and its icons are served', async () => {
  const manifest = await app.get('/app.webmanifest');
  assert.equal(manifest.status, 200);
  assert.match(manifest.headers.get('content-type'), /^application\/manifest\+json/);
  assert.equal(manifest.body.display, 'standalone');
  for (const icon of manifest.body.icons) {
    const res = await fetch(app.base + icon.src);
    assert.equal(res.status, 200, icon.src);
    assert.equal(res.headers.get('content-type'), icon.type);
  }
});

test('missing files are 404, and nothing outside the public folder is served', async () => {
  for (const url of [
    '/nope.js',
    '/js',
    '/js/',
    '/..%2Fpackage.json',
    '/%2e%2e/package.json',
    '/js/..%2F..%2Fpackage.json',
    '/index.html/x',
    '/%00',
    '/index.html%00',
    `/${'a'.repeat(300)}`,
  ]) {
    const res = await app.get(url);
    assert.equal(res.status, 404, url);
    assert.equal(JSON.stringify(res.body).includes('hueathome'), false, url);
  }
});

test('HEAD works for the page; other methods on files are refused', async () => {
  const head = await fetch(`${app.base}/`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal((await app.post('/')).status, 404);
});

// ---- before pairing ------------------------------------------------------------

test('before pairing: Hue is listed as not configured, with no devices', async () => {
  const { status, body } = await app.get('/api/state');
  assert.equal(status, 200);
  assert.deepEqual(body, {
    drivers: [{ id: 'hue', name: 'Philips Hue', configured: false, ip: null, error: null }],
    devices: [],
    groups: [],
  });
});

test('controlling lights before pairing is a clear error', async () => {
  const res = await app.post('/api/devices/hue/1', { on: true });
  assert.equal(res.status, 502);
  assert.match(res.body.error, /not paired/i);
});

// ---- pairing --------------------------------------------------------------------

test('pairing without pressing the link button explains what to do', async () => {
  const res = await app.post(PAIR, { ip: bridge.address });
  assert.equal(res.status, 502);
  assert.match(res.body.error, /link button/i);
  assert.equal((await app.get('/api/state')).body.drivers[0].configured, false);
});

test('pairing with an address where nothing answers gives a clear error', async () => {
  const res = await app.post(PAIR, { ip: '127.0.0.1:1' });
  assert.equal(res.status, 502);
  assert.match(res.body.error, /Couldn't reach a Hue bridge at 127\.0\.0\.1:1/);
});

test('pairing with a device that answers but is not a Hue bridge says so', async (t) => {
  let reply;
  const device = await startOtherDevice(t, () => ({ json: reply }));
  const withKey = (username) => [{ success: { username } }];
  const replies = [{ error: 'not found' }, {}, null, 42, 'hello', [], [null]];
  // A bridge's key is text that can go in a URL; these are not.
  replies.push(withKey(5), withKey(['a']), withKey(''), withKey('\ud800'));
  // Nor are a key a URL reads as "here" or "one level up", and one far longer than any bridge's.
  replies.push(withKey('.'), withKey('..'), withKey('k'.repeat(129)));
  // A bridge explains an error in words; these explain nothing a person could read.
  replies.push([{ error: { description: 5 } }], [{ error: { description: '' } }]);
  for (reply of replies) {
    const res = await app.post(PAIR, { ip: device.address });
    assert.equal(res.status, 502, JSON.stringify(reply));
    assert.equal(res.body.error, `The device at ${device.address} did not respond like a Hue bridge`);
  }
  assert.equal((await app.get('/api/state')).body.drivers[0].configured, false);
  assert.equal(logged(/ERROR/).length, 0, 'a wrong address is not a server bug');
});

test('an error text a device sends is cut short before it is shown or logged', async (t) => {
  const refusal = { json: [{ error: { type: 7, description: 'x'.repeat(50_000) } }] };
  let acceptsPairing = false;
  const device = await startOtherDevice(t, (method, url) =>
    acceptsPairing && method === 'POST' && url === '/api'
      ? { json: [{ success: { username: 'some-key' } }] }
      : refusal,
  );

  const atPairing = await app.post(PAIR, { ip: device.address });
  assert.equal(atPairing.status, 502);
  assert.equal(atPairing.body.error, 'x'.repeat(200));

  acceptsPairing = true;
  assert.equal((await app.post(PAIR, { ip: device.address })).status, 200);
  const afterwards = await app.post('/api/devices/hue/1', { on: true });
  assert.equal(afterwards.status, 502);
  assert.equal(afterwards.body.error, `The bridge refused: ${'x'.repeat(200)}`);
  assert.equal((await app.get('/api/state')).body.drivers[0].error, `The bridge refused: ${'x'.repeat(200)}`);

  const longest = Math.max(...app.logs.map((line) => line.length));
  assert.ok(longest < 500, `longest log line is ${longest} characters`);
});

test('an error text is cut between characters: never inside an emoji, and not at a line break', async (t) => {
  let description;
  const device = await startOtherDevice(t, () => ({ json: [{ error: { type: 7, description } }] }));
  const shown = async () => (await app.post(PAIR, { ip: device.address })).body.error;
  // An emoji is stored as two units, so a cut by length can leave half of one: a broken character.
  const bulb = '\u{1F4A1}';

  description = `${'x'.repeat(199)}${bulb} and more`;
  assert.equal(await shown(), `${'x'.repeat(199)}${bulb}`);
  description = bulb.repeat(300);
  assert.equal(await shown(), bulb.repeat(200));
  description = 'Two lines\nare kept as they are';
  assert.equal(await shown(), description);
});

test('a command refused without a reason says that none was given', async (t) => {
  let refusal;
  const device = await startOtherDevice(t, (method, url) =>
    method === 'POST' && url === '/api'
      ? { json: [{ success: { username: 'some-key' } }] }
      : { json: refusal },
  );
  assert.equal((await app.post(PAIR, { ip: device.address })).status, 200);

  // The first is a bridge's refusal with the reason left out; the second no bridge sends at all.
  for (refusal of [[{ error: { type: 7 } }], [null]]) {
    const res = await app.post('/api/devices/hue/1', { on: true });
    assert.equal(res.status, 502, JSON.stringify(refusal));
    assert.equal(res.body.error, 'The bridge refused: no reason given');
    assert.equal((await app.get('/api/state')).body.drivers[0].error, 'The bridge refused: no reason given');
  }
  assert.equal(logged(/ERROR/).length, 0, 'an odd reply from a paired device is not a server bug');
});

test('whatever key a device hands out at pairing, later requests stay under /api/<key>', async (t) => {
  const device = await startOtherDevice(t, (method, url) =>
    method === 'POST' && url === '/api'
      ? { json: [{ success: { username: '../elsewhere/x?y=' } }] }
      : { json: {} },
  );
  assert.equal((await app.post(PAIR, { ip: device.address })).status, 200);
  assert.equal((await app.get('/api/state')).body.drivers[0].error, null);
  assert.deepEqual(device.requests.sort(), [
    'GET /api/..%2Felsewhere%2Fx%3Fy%3D/groups',
    'GET /api/..%2Felsewhere%2Fx%3Fy%3D/lights',
    'GET /api/config',
    'POST /api',
  ]);
});

test('whatever id a request names, the command stays on one light or room of the bridge', async (t) => {
  const device = await startOtherDevice(t, (method, url) =>
    method === 'POST' && url === '/api'
      ? { json: [{ success: { username: 'some-key' } }] }
      : { json: [{ success: {} }] },
  );
  assert.equal((await app.post(PAIR, { ip: device.address })).status, 200);

  await app.post('/api/devices/hue/..%2F..%2Fconfig', { on: true });
  await app.post('/api/groups/hue/1%3Fx%3D%23', { on: true });
  await app.post('/api/devices/hue/..%2F..%2Fconfig/name', { name: 'Desk' });
  await app.post('/api/groups/hue/1%2Faction/name', { name: 'Desk' });

  assert.deepEqual(device.requests, [
    'GET /api/config',
    'POST /api',
    'PUT /api/some-key/lights/..%2F..%2Fconfig/state',
    'PUT /api/some-key/groups/1%3Fx%3D%23/action',
    'PUT /api/some-key/lights/..%2F..%2Fconfig',
    'PUT /api/some-key/groups/1%2Faction',
  ]);
});

test('a key as long as a real bridge gives, and one at the length limit, are accepted and saved whole', async (t) => {
  let key;
  const device = await startOtherDevice(t, () => ({ json: [{ success: { username: key } }] }));
  // A bridge's key is 40 characters; 128 is the longest one that is kept.
  for (key of ['k'.repeat(40), 'k'.repeat(128)]) {
    const res = await app.post(PAIR, { ip: device.address });
    assert.equal(res.status, 200, `${key.length} characters: ${JSON.stringify(res.body)}`);
    assert.equal(savedPairing().username, key);
    await app.post(UNPAIR);
  }
});

test('pairing rejects things that are not an address, without contacting anything', async () => {
  for (const ip of ['http://evil.example/x', '10.0.0.2/api/../x', 'a b', '10.0.0.2:port']) {
    const res = await app.post(PAIR, { ip });
    assert.equal(res.status, 400, ip);
    assert.match(res.body.error, /not a valid address/);
  }
});

test('pairing rejects an address longer than any host name, and repeats back only its start', async () => {
  bridge.linkButtonPressed = true;
  // Each of these is still the fake bridge's own address: the zeros are one part of 127.0.0.1, which
  // is 0 however it is read. (Zeros in front of 177 would not do: one reading takes that as octal 127,
  // another as 177, an address on the internet.) So one that is accepted contacts only the fake bridge.
  const port = bridge.address.split(':')[1];
  const withHostOf = (chars) => `127.${'0'.repeat(chars - '127..0.1'.length)}.0.1:${port}`;

  const res = await app.post(PAIR, { ip: withHostOf(50_000) });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /^"127\.0{196}" is not a valid address/);
  const longest = Math.max(...app.logs.map((line) => line.length));
  assert.ok(longest < 500, `longest log line is ${longest} characters`);

  // No host name is longer than 253 characters.
  assert.equal((await app.post(PAIR, { ip: withHostOf(254) })).status, 400);
  assert.equal((await app.get('/api/state')).body.drivers[0].configured, false, 'nothing was saved');
  assert.equal((await app.post(PAIR, { ip: withHostOf(253) })).status, 200);
});

test('pairing does not follow a redirect', async (t) => {
  const elsewhere = await startOtherDevice(t, () => ({ json: [{ success: { username: 'someone-else' } }] }));
  const redirecting = await startOtherDevice(t, () => ({
    status: 307,
    headers: { location: `http://${elsewhere.address}/internal` },
  }));

  const res = await app.post(PAIR, { ip: redirecting.address });
  assert.equal(res.status, 502);
  assert.match(res.body.error, /Couldn't reach a Hue bridge at /);
  assert.deepEqual(redirecting.requests, ['GET /api/config', 'POST /api']);
  assert.deepEqual(elsewhere.requests, [], 'the address it was sent on to is never contacted');
  assert.equal((await app.get('/api/state')).body.drivers[0].configured, false);
});

test('a paired address that starts redirecting is reported as a problem, and is not followed', async (t) => {
  const elsewhere = await startOtherDevice(t, () => ({
    json: { 1: { name: 'Read from elsewhere', state: { on: true, reachable: true } } },
  }));
  const device = await startOtherDevice(t, (method, url) =>
    method === 'POST' && url === '/api'
      ? { json: [{ success: { username: 'some-key' } }] }
      : { status: 307, headers: { location: `http://${elsewhere.address}/internal` } },
  );
  assert.equal((await app.post(PAIR, { ip: device.address })).status, 200);

  const { body } = await app.get('/api/state');
  assert.match(body.drivers[0].error, /Couldn't reach the Hue bridge at /);
  assert.deepEqual(body.devices, []);
  assert.equal((await app.post('/api/devices/hue/1', { on: true })).status, 502);
  assert.deepEqual(elsewhere.requests, []);
});

test('pairing succeeds after the link button, is saved to disk, and is logged', async () => {
  await pair();
  const { body } = await app.get('/api/state');
  assert.equal(body.drivers[0].configured, true);
  assert.equal(body.drivers[0].ip, bridge.address);

  assert.deepEqual(savedPairing(), {
    ip: bridge.address,
    username: bridge.username,
    bridgeId: TEST_BRIDGE_ID,
  });
  assert.equal(logged(/INFO {2}\[hue\] Paired with bridge/).length, 1);
  assert.equal(logged(new RegExp(bridge.username)).length, 0, 'the key is never logged');
});

test('pairing first asks the address which bridge it is, and only then asks for a key', async () => {
  await pair();
  assert.deepEqual(bridge.received.slice(0, 2), ['GET /api/config', 'POST /api']);
});

test('a device that does not say which bridge it is is not asked for a key', async (t) => {
  let config;
  const device = await startOtherDevice(t, () => ({ json: config }), { reportsId: false });
  for (config of [{}, { bridgeid: 5 }, { bridgeid: '' }, [], null]) {
    const res = await app.post(PAIR, { ip: device.address });
    assert.equal(res.status, 502, JSON.stringify(config));
    assert.equal(res.body.error, `The device at ${device.address} did not respond like a Hue bridge`);
  }
  assert.ok(device.requests.every((request) => request === 'GET /api/config'));
  assert.equal((await app.get('/api/state')).body.drivers[0].configured, false);
});

test('a pairing saved without the bridge id learns it on first use, once, and keeps it', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(app.dataDir, 'older-'));
  new ConfigStore(dataDir).set('hue', { ip: bridge.address, username: bridge.username });
  const older = await startTestApp({ dataDir });
  t.after(() => older.stop());

  for (let i = 0; i < 3; i++) {
    const { body } = await older.get('/api/state');
    assert.equal(body.drivers[0].error, null);
    assert.equal(body.devices.length, 3);
  }
  assert.deepEqual(savedPairing(dataDir), {
    ip: bridge.address,
    username: bridge.username,
    bridgeId: TEST_BRIDGE_ID,
  });
  const learned = older.logs.filter((line) => /INFO {2}\[hue\] Learned the bridge id/.test(line));
  assert.equal(learned.length, 1);
  assert.match(learned[0], new RegExp(`bridgeId=${TEST_BRIDGE_ID}`));
  assert.ok(
    older.logs.every((line) => !line.includes(bridge.username)),
    'the key is never logged',
  );

  const restarted = await startTestApp({ dataDir });
  t.after(() => restarted.stop());
  await restarted.get('/api/state');
  assert.equal(bridge.received.filter((request) => request === 'GET /api/config').length, 1);
});

/** A device that names itself as a bridge, but answers GET /api/config only once release() is called. */
async function startSlowToIdentify(t) {
  let release;
  let asked;
  const held = new Promise((resolve) => (release = resolve));
  const wasAsked = new Promise((resolve) => (asked = resolve));
  const server = http.createServer(async (req, res) => {
    req.resume();
    const identifying = req.url === '/api/config';
    if (identifying) {
      asked();
      await held;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(identifying ? { bridgeid: OTHER_DEVICE_ID } : {}));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  return { address: `127.0.0.1:${server.address().port}`, release, wasAsked };
}

for (const [what, change, expected] of [
  ['unpaired', (older) => older.post('/api/drivers/hue/actions/unpair'), () => undefined],
  [
    'paired with another bridge',
    (older) => {
      bridge.linkButtonPressed = true;
      return older.post(PAIR, { ip: bridge.address });
    },
    () => ({ ip: bridge.address, username: bridge.username, bridgeId: TEST_BRIDGE_ID }),
  ],
]) {
  test(`a bridge id learned for an older pairing is not saved if it was ${what} meanwhile`, async (t) => {
    const slow = await startSlowToIdentify(t);
    const dataDir = fs.mkdtempSync(path.join(app.dataDir, 'older-'));
    new ConfigStore(dataDir).set('hue', { ip: slow.address, username: 'old-key' });
    const older = await startTestApp({ dataDir });
    t.after(() => older.stop());

    const listing = older.get('/api/state');
    await slow.wasAsked;
    assert.equal((await change(older)).status, 200);
    slow.release();
    await listing;

    assert.deepEqual(savedPairing(dataDir), expected());
  });
}

test('pairing with no address asks for it, says where to find it, and contacts nothing', async () => {
  bridge.linkButtonPressed = true;
  for (const body of [{}, { ip: '' }, { ip: '   ' }, { ip: null }]) {
    const res = await app.post(PAIR, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(
      res.body.error,
      "Enter the bridge's IP address. The Hue app shows it in its settings, with your bridge's details",
    );
  }
  assert.deepEqual(bridge.received, []);
  assert.equal((await app.get('/api/state')).body.drivers[0].configured, false);
});

test('a paired bridge given its new address is used there with the same key, without the link button', async (t) => {
  await pair();
  bridge.linkButtonPressed = false;
  // The same bridge (same id, same key) after the router gave it another address.
  const moved = new FakeBridge();
  await moved.start();
  t.after(() => moved.stop());

  const res = await app.post(PAIR, { ip: moved.address });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(savedPairing(), {
    ip: moved.address,
    username: bridge.username,
    bridgeId: TEST_BRIDGE_ID,
  });
  assert.deepEqual(moved.received.slice(0, 1), ['GET /api/config']);
  assert.ok(!moved.received.includes('POST /api'), 'no new key is asked for');

  const { body } = await app.get('/api/state');
  assert.equal(body.drivers[0].ip, moved.address);
  assert.equal(body.devices.length, 3);
  // Given the address it already has, it checks the bridge there and changes nothing.
  assert.equal((await app.post(PAIR, { ip: moved.address })).status, 200);
  const moves = logged(/INFO {2}\[hue\] Bridge has a new address/);
  assert.equal(moves.length, 1);
  assert.match(moves[0], new RegExp(`from=${bridge.address} ip=${moved.address} bridgeId=${TEST_BRIDGE_ID}`));
});

test('a new address where a different bridge answers is refused, and the pairing is kept', async (t) => {
  await pair();
  const other = new FakeBridge({ bridgeId: '00178800000000FF' });
  await other.start();
  t.after(() => other.stop());
  other.linkButtonPressed = true;

  const res = await app.post(PAIR, { ip: other.address });
  assert.equal(res.status, 409);
  assert.equal(res.body.error, 'That is a different bridge. Unpair first, then pair with it.');
  assert.deepEqual(other.received, ['GET /api/config'], 'it is not asked for a key');

  // Nothing answering, or something that is not a bridge, does not change the pairing either.
  const notBridge = await startOtherDevice(t, () => ({ json: {} }), { reportsId: false });
  assert.equal((await app.post(PAIR, { ip: '127.0.0.1:1' })).status, 502);
  assert.equal((await app.post(PAIR, { ip: notBridge.address })).status, 502);
  assert.deepEqual(savedPairing(), {
    ip: bridge.address,
    username: bridge.username,
    bridgeId: TEST_BRIDGE_ID,
  });
});

test('a pairing saved without the bridge id, given a new address, pairs afresh there', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(app.dataDir, 'older-'));
  new ConfigStore(dataDir).set('hue', { ip: '127.0.0.1:1', username: 'old-key' });
  const older = await startTestApp({ dataDir });
  t.after(() => older.stop());

  // Its id was never learned, so nothing shows that the bridge there is the same one.
  const res = await older.post(PAIR, { ip: bridge.address });
  assert.equal(res.status, 502);
  assert.match(res.body.error, /link button/);
  bridge.linkButtonPressed = true;
  assert.equal((await older.post(PAIR, { ip: bridge.address })).status, 200);
  assert.deepEqual(savedPairing(dataDir), {
    ip: bridge.address,
    username: bridge.username,
    bridgeId: TEST_BRIDGE_ID,
  });
});

test('pairing survives a restart', async () => {
  await pair();
  const restarted = await startTestApp({ dataDir: app.dataDir });
  try {
    const { body } = await restarted.get('/api/state');
    assert.equal(body.drivers[0].configured, true);
    assert.equal(body.devices.length, 3);
  } finally {
    await restarted.stop();
  }
});

test('unpairing forgets the bridge', async () => {
  await pair();
  assert.equal((await app.post('/api/drivers/hue/actions/unpair')).status, 200);
  const { body } = await app.get('/api/state');
  assert.equal(body.drivers[0].configured, false);
  assert.deepEqual(body.devices, []);
  assert.equal((await app.post('/api/devices/hue/1', { on: true })).status, 502);
});

// ---- reading state ----------------------------------------------------------------

test('state lists lights sorted by name with their controls', async () => {
  await pair();
  const { body } = await app.get('/api/state');
  assert.deepEqual(
    body.devices.map((d) => d.name),
    ['Ceiling', 'Desk lamp', 'Smart plug'],
  );
  assert.deepEqual(body.devices[1], {
    driver: 'hue',
    id: '1',
    name: 'Desk lamp',
    reachable: true,
    on: true,
    capabilities: ['brightness', 'kelvin', 'color'],
    color: '#ff0000',
    brightness: 50,
    kelvin: 3333,
  });
  assert.equal(body.devices[2].reachable, false);
  assert.deepEqual(body.devices[2].capabilities, []);
});

test('state lists rooms but not entertainment areas; a room is on if any of its lights is', async () => {
  await pair();
  const { body } = await app.get('/api/state');
  assert.equal(body.groups.length, 1);
  const [room] = body.groups;
  assert.equal(room.name, 'Bedroom');
  assert.equal(room.type, 'room');
  assert.deepEqual(room.deviceIds, ['1', '2']);
  assert.equal(room.on, true, 'the last room command was "off", but Desk lamp is on');
  assert.equal(room.brightness, 79);
});

// ---- commands ----------------------------------------------------------------------

test('changing a light sends the right command to the bridge and logs it', async () => {
  await pair();
  const res = await app.post('/api/devices/hue/2', { brightness: 100 });
  assert.deepEqual([res.status, res.body], [200, { ok: true }]);
  assert.deepEqual(bridge.puts, [
    { path: '/lights/2/state', body: { transitiontime: 2, on: true, bri: 254 } },
  ]);

  const ceiling = (await app.get('/api/state')).body.devices.find((d) => d.id === '2');
  assert.deepEqual([ceiling.on, ceiling.brightness], [true, 100]);
  assert.equal(logged(/INFO {2}\[hub\] Changed device driver=hue device=2 brightness=100$/).length, 1);
});

test('changing colour and temperature', async () => {
  await pair();
  await app.post('/api/devices/hue/1', { color: '#00FF00' });
  await app.post('/api/devices/hue/1', { kelvin: 2700 });
  assert.deepEqual(
    bridge.puts.map((p) => p.body),
    [
      { transitiontime: 2, on: true, hue: 21845, sat: 254 },
      { transitiontime: 2, on: true, ct: 370 },
    ],
  );
});

test('changing a room sends one group command and affects its lights', async () => {
  await pair();
  const res = await app.post('/api/groups/hue/1', { on: false });
  assert.equal(res.status, 200);
  assert.deepEqual(bridge.puts, [{ path: '/groups/1/action', body: { transitiontime: 2, on: false } }]);

  const { body } = await app.get('/api/state');
  assert.equal(body.groups[0].on, false);
  assert.equal(body.devices.find((d) => d.id === '1').on, false);
  assert.equal(logged(/\[hub\] Changed group driver=hue group=1 on=false$/).length, 1);
});

test('invalid changes are rejected before anything reaches the bridge', async () => {
  await pair();
  for (const change of [{}, { brightness: 500 }, { on: 'yes' }, { color: 'red' }, [1], 'text']) {
    const res = await app.post('/api/devices/hue/1', change);
    assert.equal(res.status, 400, JSON.stringify(change));
    assert.ok(res.body.error);
  }
  assert.equal((await app.post('/api/groups/hue/1', { kelvin: 1 })).status, 400);
  assert.deepEqual(bridge.puts, []);
});

test('renaming a light and a room saves the name on the bridge and logs it', async (t) => {
  await pair();
  t.after(() => {
    bridge.lights[1].name = 'Desk lamp';
    bridge.groups[1].name = 'Bedroom';
  });
  const light = await app.post('/api/devices/hue/1/name', { name: '  Reading   lamp ' });
  const room = await app.post('/api/groups/hue/1/name', { name: 'Main bedroom' });
  assert.deepEqual([light.status, light.body], [200, { ok: true }]);
  assert.equal(room.status, 200);
  assert.deepEqual(bridge.puts, [
    { path: '/lights/1', body: { name: 'Reading lamp' } },
    { path: '/groups/1', body: { name: 'Main bedroom' } },
  ]);

  const { body } = await app.get('/api/state');
  assert.equal(body.devices.find((d) => d.id === '1').name, 'Reading lamp');
  assert.equal(body.groups[0].name, 'Main bedroom');
  assert.equal(logged(/INFO {2}\[hub\] Renamed device driver=hue device=1 name="Reading lamp"$/).length, 1);
  assert.equal(logged(/INFO {2}\[hub\] Renamed group driver=hue group=1 name="Main bedroom"$/).length, 1);
});

test('a name with an accent survives arriving in two pieces', async (t) => {
  await pair();
  t.after(() => {
    bridge.lights[1].name = 'Desk lamp';
  });
  const body = Buffer.from(JSON.stringify({ name: 'Küche' }));
  const insideTheUmlaut = body.indexOf('ü') + 1;
  async function* inTwoPieces() {
    yield body.subarray(0, insideTheUmlaut);
    await pause(PIECE_GAP_MS);
    yield body.subarray(insideTheUmlaut);
  }

  const res = await app.send('POST', '/api/devices/hue/1/name', { headers: JSON_BODY, body: inTwoPieces() });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(bridge.puts, [{ path: '/lights/1', body: { name: 'Küche' } }]);
});

test('invalid names are rejected before anything reaches the bridge', async () => {
  await pair();
  const clearsTheScreen = '\u001b[2J';
  for (const body of [
    {},
    { name: '' },
    { name: '   ' },
    { name: 5 },
    { name: 'x'.repeat(33) },
    { name: `${clearsTheScreen}Lamp` },
    [1],
  ]) {
    const res = await app.post('/api/devices/hue/1/name', body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.match(res.body.error, /"name"/);
  }
  assert.equal((await app.post('/api/groups/hue/1/name', {})).status, 400);
  assert.deepEqual(bridge.puts, []);
});

test('renaming something the bridge does not have is reported with its reason', async () => {
  await pair();
  const res = await app.post('/api/devices/hue/999/name', { name: 'Ghost' });
  assert.equal(res.status, 502);
  assert.match(res.body.error, /The bridge refused: .*not available/);
  assert.equal((await app.post('/api/devices/hue/1/nope', { name: 'x' })).status, 404);
});

test('a command the bridge refuses is reported with its reason', async () => {
  await pair();
  const res = await app.post('/api/devices/hue/999', { on: true });
  assert.equal(res.status, 502);
  assert.match(res.body.error, /The bridge refused: .*not available/);
  assert.equal(logged(/WARN {2}\[http\] Request failed .*status=502/).length, 1);
});

// ---- adding lights --------------------------------------------------------------------

const SEARCH = '/api/drivers/hue/actions/search';
const newBulb = () => ({ name: 'New bulb', state: { on: true, bri: 254, reachable: true } });

test('searching for new lights starts a bridge search, and what it finds shows up in state', async (t) => {
  await pair();
  bridge.unpairedLights = { 7: newBulb() };
  t.after(() => delete bridge.lights[7]);

  const res = await app.post(SEARCH);
  assert.equal(res.status, 200);
  assert.equal(bridge.searches, 1);
  assert.deepEqual(bridge.puts, [{ path: '/config', body: { touchlink: true } }]);
  assert.equal(logged(/INFO {2}\[hue\] Started search for new lights/).length, 1);

  const { devices } = (await app.get('/api/state')).body;
  assert.ok(devices.some((device) => device.id === '7' && device.name === 'New bulb'));
});

test('a bridge that refuses touchlink still searches, and the refusal is logged', async () => {
  await pair();
  bridge.refuseTouchlink = true;
  assert.equal((await app.post(SEARCH)).status, 200);
  assert.equal(bridge.searches, 1);
  assert.equal(logged(/WARN {2}\[hue\] Touchlink failed/).length, 1);
});

test('searching before pairing, or with the bridge away, is reported and searches nothing', async () => {
  const unpaired = await app.post(SEARCH);
  assert.equal(unpaired.status, 502);
  assert.match(unpaired.body.error, /not paired yet/);

  await pair();
  bridge.offline = true;
  try {
    const res = await app.post(SEARCH);
    assert.equal(res.status, 502);
    assert.match(res.body.error, /Couldn't reach the Hue bridge/);
  } finally {
    bridge.offline = false;
  }
  assert.equal(bridge.searches, 0);
});

// ---- bad requests ---------------------------------------------------------------------

test('unknown drivers, actions and addresses are 404', async () => {
  assert.equal((await app.post('/api/devices/nope/1', { on: true })).status, 404);
  assert.equal((await app.post('/api/groups/nope/1', { on: true })).status, 404);
  assert.equal((await app.post('/api/drivers/hue/actions/nope')).status, 404);
  assert.equal((await app.post('/api/drivers/hue/actions/constructor')).status, 404);
  assert.equal((await app.post('/api/drivers/nope/actions/pair')).status, 404);
  assert.equal((await app.get('/api/nope')).status, 404);
  assert.equal((await app.get('/api/state/extra')).status, 404);
  assert.equal((await app.post('/api/state')).status, 404);
  assert.equal((await app.get('/api/devices/hue/1')).status, 404);
});

test('a driver action sent anything but a JSON object is rejected and does nothing', async () => {
  bridge.linkButtonPressed = true;
  for (const body of ['null', '[]', '[{"ip":"10.0.0.2"}]', '5', '"text"', 'true']) {
    const res = await app.post(PAIR, body);
    assert.equal(res.status, 400, body);
    assert.equal(res.body.error, 'Expected a JSON object');
  }
  assert.equal((await app.get('/api/state')).body.drivers[0].configured, false, 'nothing was paired');

  await pair();
  assert.equal((await app.post('/api/drivers/hue/actions/unpair', 'null')).status, 400);
  assert.equal((await app.post(SEARCH, '[]')).status, 400);
  assert.equal((await app.get('/api/state')).body.drivers[0].configured, true, 'still paired');
  assert.equal(bridge.searches, 0);
  assert.equal(logged(/ERROR/).length, 0, 'bad input is not a server bug');
});

test('malformed requests get a 400, not a hang or a crash', async () => {
  assert.equal((await app.post('/api/devices/hue/1', '{not json')).status, 400);
  assert.equal((await app.post('/api/devices/hue/%E0%A4%A', { on: true })).status, 400);
  assert.equal((await app.get('//')).status, 400);
  const wide = await app.post('/api/devices/hue/1/name', { name: 'ü'.repeat(60_000) });
  assert.match(wide.body.error, /too large/, 'the size limit counts bytes, not characters');
  assert.equal(
    (await app.post('/api/devices/hue/1', JSON.stringify({ on: true, pad: 'x'.repeat(200_000) }))).status,
    400,
  );
  assert.equal((await app.get('/api/state')).status, 200, 'server still healthy afterwards');
  assert.equal(logged(/ERROR/).length, 0, 'none of these is a server bug');
});

test('an upload cut off part-way is a failed request, not a server error', { timeout: 5000 }, async () => {
  const { hostname, port, host } = new URL(app.base);
  const head = [
    'POST /api/devices/hue/1 HTTP/1.1',
    `Host: ${host}`,
    'Content-Type: application/json',
    'Content-Length: 1000',
  ];
  // 1000 bytes are promised, but the client goes away after the first six.
  const socket = net.connect(port, hostname);
  socket.write(`${head.join('\r\n')}\r\n\r\n{"on":`, () => socket.destroy());

  while (logged(/\[http\] Request failed/).length === 0) await pause(5);
  assert.equal(logged(/ERROR/).length, 0);
  assert.equal(logged(/WARN {2}\[http\] Request failed .*status=400 .*cut off/).length, 1);
  assert.equal((await app.get('/api/state')).status, 200, 'server still healthy afterwards');
});

test('after a request that was too large, the next one on the same connection is answered', async () => {
  const tooLarge = await app.send('POST', '/api/devices/hue/1', {
    headers: JSON_BODY,
    body: JSON.stringify({ on: true, pad: 'x'.repeat(200_000) }),
  });
  assert.equal(tooLarge.status, 400);
  assert.match(tooLarge.body.error, /too large/);
  // Node keeps the connection open and reuses it here, as a browser would.
  assert.equal((await app.send('GET', '/api/state')).status, 200);
});

// ---- other websites -------------------------------------------------------------------
// There is no login. What stops a website that is open in someone's browser from driving the
// lights is that the server answers only to its own addresses, takes commands only from its
// own page, and takes them only as JSON, which a browser will not send for another site.

const LIGHT = '/api/devices/hue/1';
const UNPAIR = '/api/drivers/hue/actions/unpair';
const TURN_ON = JSON.stringify({ on: true });
const stillPaired = async () => (await app.get('/api/state')).body.drivers[0].configured;

test('the page and curl can use the API by short name, IP address or localhost', async () => {
  await pair();
  const hosts = [
    'localhost:8787',
    'some-mac:8787',
    'some-mac',
    'Some-Mac:8787',
    '10.0.0.2:8787',
    '100.64.0.2:8787',
    '[::1]:8787',
    '[fd00::2]:8787',
    'some-mac.local:8787',
    'some-mac.example-tailnet.ts.net:8787',
  ];
  for (const host of hosts) {
    const page = await app.send('GET', '/', { headers: { host } });
    const state = await app.send('GET', '/api/state', { headers: { host } });
    // curl sends no Origin; the page's browser sends the address the page was opened at.
    const curl = { host, ...JSON_BODY };
    const browser = { ...curl, origin: `http://${host.toLowerCase()}` };
    const fromCurl = await app.send('POST', LIGHT, { headers: curl, body: TURN_ON });
    const fromPage = await app.send('POST', LIGHT, { headers: browser, body: TURN_ON });
    assert.deepEqual(
      [page.status, state.status, fromCurl.status, fromPage.status],
      [200, 200, 200, 200],
      host,
    );
  }
  assert.equal(bridge.puts.length, hosts.length * 2);
});

test('the page still works behind an HTTPS proxy, and JSON may say its character set', async () => {
  await pair();
  const host = 'some-mac.example-tailnet.ts.net';
  for (const type of ['application/json; charset=utf-8', 'Application/JSON']) {
    const headers = { host, origin: `https://${host}`, 'content-type': type };
    assert.equal((await app.send('POST', LIGHT, { headers, body: TURN_ON })).status, 200, type);
  }
});

test('an address that could belong to another website is refused, even for reading', async () => {
  await pair();
  for (const host of [
    'evil.example',
    'evil.example:8787',
    'localhost.evil.example:8787',
    'some-mac.local.evil.example',
    '10.0.0.2.evil.example:8787',
    'evil-ts.net',
    'ts.net.evil.example',
  ]) {
    // The other site's page would be "the page" here: same address in Host and Origin.
    const browser = { host, origin: `http://${host}`, ...JSON_BODY };
    const replies = [
      await app.send('GET', '/', { headers: { host } }),
      await app.send('GET', '/api/state', { headers: { host } }),
      await app.send('POST', LIGHT, { headers: browser, body: TURN_ON }),
      await app.send('POST', UNPAIR, { headers: browser, body: '{}' }),
    ];
    for (const { status, body } of replies) {
      assert.equal(status, 403, host);
      assert.match(body.error, /short name .* or its IP address$/, 'says how to open the page instead');
      assert.equal('drivers' in body, false, 'no state is given away');
    }
  }
  assert.deepEqual(bridge.puts, []);
  assert.equal(await stillPaired(), true);
});

test('a request that does not say which address it is for is refused', async () => {
  const { hostname, port } = new URL(app.base);
  const socket = net.connect(port, hostname);
  socket.end('GET /api/state HTTP/1.0\r\n\r\n');
  assert.match(await text(socket), /^HTTP\/1\.1 403 /);
});

test('a command sent by another website is refused and never reaches the bridge', async () => {
  await pair();
  const host = 'some-mac:8787';
  for (const origin of [
    'https://evil.example',
    'http://evil.example:8787',
    'http://localhost:8787',
    'http://some-mac:9999',
    'http://some-mac',
    'null',
  ]) {
    const headers = { host, origin, ...JSON_BODY };
    for (const [url, body] of [
      [LIGHT, TURN_ON],
      [UNPAIR, '{}'],
    ]) {
      const res = await app.send('POST', url, { headers, body });
      assert.equal(res.status, 403, origin);
      assert.match(res.body.error, /another site .* only accepted from the page this server serves$/);
    }
  }
  assert.deepEqual(bridge.puts, []);
  assert.equal(await stillPaired(), true);
});

test('a command that is not sent as JSON, as a web form would send it, is refused', async () => {
  await pair();
  for (const type of [
    'text/plain',
    'text/plain;charset=UTF-8',
    'application/x-www-form-urlencoded',
    'multipart/form-data; boundary=x',
    undefined,
  ]) {
    const res = await app.send('POST', LIGHT, {
      headers: type ? { 'content-type': type } : {},
      body: TURN_ON,
    });
    assert.equal(res.status, 415, type);
    assert.match(res.body.error, /Content-Type: application\/json/);
  }
  // A form with no fields, or a script that posts nothing: no body and no content type at all.
  assert.equal((await app.send('POST', UNPAIR)).status, 415);
  assert.equal((await app.send('POST', SEARCH)).status, 415);
  assert.deepEqual(bridge.puts, []);
  assert.equal(bridge.searches, 0);
  assert.equal(await stillPaired(), true);
});

test('a browser asking permission to send JSON for another website is given none', async () => {
  const headers = { origin: 'https://evil.example', 'access-control-request-method': 'POST' };
  const res = await app.send('OPTIONS', LIGHT, { headers });
  assert.equal(res.status, 404);
  assert.deepEqual(
    Object.keys(res.headers).filter((name) => name.startsWith('access-control-')),
    [],
  );
});

test('every answer tells the browser never to show this page inside another site', async () => {
  // A site could otherwise put the page in a hidden frame and trick a tap onto a switch: that
  // tap comes from the server's own page, so none of the request checks would refuse it.
  await pair();
  const answers = [
    await app.send('GET', '/'),
    await app.send('GET', '/api/state'),
    await app.send('POST', LIGHT, { headers: JSON_BODY, body: TURN_ON }),
    await app.send('GET', '/', { headers: { host: 'evil.example' } }),
    await app.send('GET', '/no-such-file'),
  ];
  assert.deepEqual(
    answers.map((res) => res.status),
    [200, 200, 200, 403, 404],
  );
  for (const res of answers) {
    assert.equal(res.headers['content-security-policy'], "frame-ancestors 'none'");
  }
});

test('a refused request is logged as a warning with its reason, not as a server error', async () => {
  await app.send('GET', '/api/state', { headers: { host: 'evil.example' } });
  await app.send('POST', LIGHT, { headers: { origin: 'https://evil.example', ...JSON_BODY }, body: TURN_ON });
  await app.send('POST', LIGHT, { headers: { 'content-type': 'text/plain' }, body: TURN_ON });

  const warnings = logged(/WARN {2}\[http\] Request failed /);
  assert.equal(warnings.length, 3);
  assert.match(warnings[0], /status=403 .*error=.*evil\.example.* is not an address this server answers to/);
  assert.match(warnings[1], /status=403 .*error=.*another site \(https:\/\/evil\.example\)/);
  assert.match(warnings[2], /status=415 .*error=.*Content-Type: application\/json/);
  assert.equal(logged(/ERROR/).length, 0);
});

// ---- when things break ----------------------------------------------------------------

test('if the bridge goes away, state still loads, reports the problem, and logs it once', async () => {
  const flaky = new FakeBridge();
  await flaky.start();
  flaky.linkButtonPressed = true;
  await app.post(PAIR, { ip: flaky.address });
  await flaky.stop();

  for (let i = 0; i < 3; i++) {
    const { status, body } = await app.get('/api/state');
    assert.equal(status, 200);
    assert.equal(body.drivers[0].configured, true);
    assert.match(body.drivers[0].error, /Couldn't reach the Hue bridge/);
    assert.deepEqual(body.devices, []);
  }
  assert.equal(
    logged(/WARN {2}\[hue\] Bridge requests started failing/).length,
    1,
    'one warning, not one per poll',
  );

  const command = await app.post('/api/devices/hue/1', { on: true });
  assert.equal(command.status, 502);
});

test('if the bridge no longer accepts the saved key, the log says requests fail, not that it stopped responding', async (t) => {
  const reset = new FakeBridge();
  await reset.start();
  t.after(() => reset.stop());
  reset.linkButtonPressed = true;
  await app.post(PAIR, { ip: reset.address });
  // A bridge that has been reset hands out new keys and no longer knows the old one.
  reset.username = 'key-after-reset';

  for (let i = 0; i < 3; i++) {
    const { body } = await app.get('/api/state');
    assert.equal(body.drivers[0].error, 'The bridge refused: unauthorized user');
  }
  const warnings = logged(/WARN {2}\[hue\] /);
  assert.equal(warnings.length, 1, 'one warning, not one per poll');
  assert.match(warnings[0], /Bridge requests started failing error="The bridge refused: unauthorized user"/);
});

test('when the bridge comes back, state recovers and that is logged', async () => {
  await pair();
  bridge.offline = true;
  try {
    assert.ok((await app.get('/api/state')).body.drivers[0].error);
  } finally {
    bridge.offline = false;
  }
  const { body } = await app.get('/api/state');
  assert.equal(body.drivers[0].error, null);
  assert.equal(body.devices.length, 3);
  assert.equal(logged(/INFO {2}\[hue\] Bridge requests work again/).length, 1);
});

test('a driver bug is kept off the page and logged once with its stack, not on every poll', async (t) => {
  // A light with no "state" is something the Hue driver does not expect from a bridge.
  const odd = new FakeBridge({ lights: { 1: { name: 'No state' } }, groups: {} });
  await odd.start();
  t.after(() => odd.stop());
  odd.linkButtonPressed = true;
  await app.post(PAIR, { ip: odd.address });
  const bugsLogged = () => logged(/ERROR \[hub\] Driver failed unexpectedly/);

  for (let i = 0; i < 3; i++) {
    const { status, body } = await app.get('/api/state');
    assert.equal(status, 200);
    assert.equal(body.drivers[0].error, 'Something went wrong on the server. Its log has the details');
  }
  assert.equal(bugsLogged().length, 1, 'one error, not one per poll');
  assert.match(bugsLogged()[0], /driver=hue error=.*TypeError.*hue-driver\.js/);

  odd.lights[1].state = { on: true, reachable: true };
  assert.equal((await app.get('/api/state')).body.drivers[0].error, null);
  delete odd.lights[1].state;
  await app.get('/api/state');
  assert.equal(bugsLogged().length, 2, 'logged again when it comes back after working');
});

test('lights and rooms a bridge lists without a name are shown under their id, and state still loads', async (t) => {
  const state = { on: true, bri: 100, reachable: true };
  const odd = new FakeBridge({
    lights: { 1: { state }, 2: { state }, 3: { name: 7, state } },
    groups: {
      1: { type: 'Room', lights: ['1'], action: { on: true } },
      2: { type: 'Zone', lights: ['2'], action: { on: true } },
    },
  });
  await odd.start();
  t.after(() => odd.stop());
  odd.linkButtonPressed = true;
  await app.post(PAIR, { ip: odd.address });

  for (let i = 0; i < 3; i++) {
    const { status, body } = await app.get('/api/state');
    assert.equal(status, 200);
    assert.equal(body.drivers[0].error, null);
    assert.deepEqual(
      body.devices.map((device) => device.name),
      ['1', '2', '7'],
    );
    assert.deepEqual(
      body.groups.map((group) => group.name),
      ['1', '2'],
    );
  }
  assert.equal(logged(/ERROR/).length, 0);
});

test('a room a device lists without its lights is sent to the page with an empty list of lights', async (t) => {
  const light = { name: 'Lamp', state: { on: true, bri: 100, reachable: true } };
  const room = { name: 'Den', type: 'Room', action: { on: true } };
  const listings = {
    '/api/some-key/lights': { 1: light },
    '/api/some-key/groups': {
      1: room,
      2: { ...room, lights: null },
      3: { ...room, lights: 5 },
      4: { ...room, lights: {} },
      5: { ...room, lights: [1] },
    },
  };
  const device = await startOtherDevice(t, (method, url) =>
    method === 'POST' ? { json: [{ success: { username: 'some-key' } }] } : { json: listings[url] },
  );
  assert.equal((await app.post(PAIR, { ip: device.address })).status, 200);

  const { status, body } = await app.get('/api/state');
  assert.equal(status, 200);
  assert.equal(body.drivers[0].error, null);
  assert.deepEqual(
    body.groups.map((group) => group.deviceIds),
    [[], [], [], [], ['1']],
  );
});

test('routine polling is logged at debug level only', async () => {
  await app.get('/api/state');
  const lines = logged(/\/api\/state/);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /DEBUG \[http\] Request method=GET url=\/api\/state status=200 ms=\d+$/);
});

test('an unexpected bug becomes a generic 500 and a full error log, without leaking details', async () => {
  const lines = [];
  const server = createHttpServer({
    hub: {
      state() {
        throw new Error('secret internal detail');
      },
    },
    logger: new Logger({ write: (line) => lines.push(line) }),
    publicDir: '/nonexistent',
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/state`);
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: 'Something went wrong on the server' });
    assert.ok(lines.some((line) => /ERROR \[app\] Unexpected error .*secret internal detail/.test(line)));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
