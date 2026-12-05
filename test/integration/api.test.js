// The real server end to end, talking to a fake Hue bridge over HTTP: the page's files, pairing,
// the request guard and failures. The rest of /api/v1 is in v1.test.js.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { Logger } from '../../src/logger.js';
import { FakeBridge } from '../support/fake-bridge.js';
import { lightResources, resourceId } from '../support/fake-hue-resources.js';
import { API, startTestApp } from '../support/test-app.js';
import { TEST_BRIDGE_ID } from '../support/test-certs.js';

const PAIR = `${API}/integrations/hue/pair`;
const UNPAIR = `${API}/integrations/hue/unpair`;
const SEARCH = `${API}/integrations/hue/search`;
const ACTIONS = `${API}/actions`;
/** The first light minted after pairing with the fake bridge: Desk lamp. */
const DESK = '000000000001';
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
  bridge.offline = false;
  bridge.received.length = 0;
  app = await startTestApp();
});
afterEach(() => app.stop());

async function pair(target = app) {
  bridge.linkButtonPressed = true;
  const res = await target.post(PAIR, { ip: bridge.address });
  assert.equal(res.status, 200, JSON.stringify(res.body));
}

/** The Hue integration as the API reports it. */
const hue = async (target = app) => (await target.state()).integrations[0];
const paired = async (target = app) => (await hue(target)).status !== 'setup';
/** Sends one action, e.g. {device: id, set: {on: true}}. */
const act = (action, target = app) => target.post(ACTIONS, { actions: [action] });
/** The first device's id: with one light listed, that light. */
const firstDevice = async (target = app) => (await target.state()).devices[0]?.id;

const logged = (pattern) => app.logs.filter((line) => pattern.test(line));
const savedPairing = (target = app) => {
  target.flush();
  return JSON.parse(fs.readFileSync(path.join(target.dataDir, 'config.json'), 'utf8')).hue;
};
/** Writes a data folder with a pairing saved in it, as an existing install has. */
function savePairing(dataDir, pairing) {
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ hue: pairing }));
}

/** The id a device from startOtherDevice reports at /api/config, so that it gets past the first check. */
const OTHER_DEVICE_ID = '001788FFFE00AAAA';
/** A v2 resource list with one light, as GET /clip/v2/resource answers it. */
const listing = (...resources) => ({ errors: [], data: resources });
const lamp = lightResources(1, { name: 'Lamp', on: true });
const ONE_LIGHT = listing(lamp.device, lamp.connectivity, lamp.light);
const EVENT_STREAM = 'GET /eventstream/clip/v2';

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
    // An event stream is held open without a word, as a bridge with nothing to tell does.
    if (`${req.method} ${req.url}` === EVENT_STREAM) return;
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

/** A device that pairs with key "some-key", lists ONE_LIGHT, and answers commands with `command`. */
function pairsThenAnswers(command, lists = () => ONE_LIGHT) {
  return (method, url) => {
    if (method === 'POST' && url === '/api') return { json: [{ success: { username: 'some-key' } }] };
    if (method === 'GET' && url === '/clip/v2/resource') return { json: lists() };
    return command(method, url);
  };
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

// ---- before pairing ------------------------------------------------------------

test('before pairing: Hue asks to be set up, with a Pair action and no devices', async () => {
  const { status, body } = await app.get(`${API}/state`);
  assert.equal(status, 200);
  assert.deepEqual(body.integrations, [
    {
      id: 'hue',
      name: 'Philips Hue',
      status: 'setup',
      message:
        "Type the bridge's IP address below. The Hue app shows it in its settings, with your bridge's " +
        'details. Then press the round link button on top of the bridge and, within 30 seconds, tap Pair.',
      actions: [
        {
          name: 'pair',
          label: 'Pair',
          fields: [{ name: 'ip', label: 'Bridge IP address', placeholder: 'For example 192.168.1.20' }],
        },
      ],
    },
  ]);
  assert.deepEqual(body.devices, []);
  assert.deepEqual(body.groups, []);
});

test('actions Hue does not offer before pairing are refused with 409, and contact nothing', async () => {
  for (const url of [SEARCH, UNPAIR]) {
    const res = await app.post(url);
    assert.equal(res.status, 409, url);
    assert.equal(res.body.error.code, 'conflict');
  }
  assert.deepEqual(bridge.received, []);
});

// ---- pairing --------------------------------------------------------------------

test('pairing without pressing the link button explains what to do', async () => {
  const res = await app.post(PAIR, { ip: bridge.address });
  assert.equal(res.status, 502);
  assert.equal(res.body.error.code, 'device_refused');
  assert.match(res.body.error.message, /link button/i);
  assert.equal(await paired(), false);
});

test('pairing with an address where nothing answers gives a clear error', async () => {
  const res = await app.post(PAIR, { ip: '127.0.0.1:1' });
  assert.equal(res.status, 504);
  assert.equal(res.body.error.code, 'device_unreachable');
  assert.match(res.body.error.message, /Couldn't reach a Hue bridge at 127\.0\.0\.1:1/);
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
    assert.equal(res.body.error.message, `The device at ${device.address} did not respond like a Hue bridge`);
  }
  assert.equal(await paired(), false);
  assert.equal(logged(/ERROR/).length, 0, 'a wrong address is not a server bug');
});

test('an error text a device sends is cut short before it is shown or logged', async (t) => {
  const description = 'x'.repeat(50_000);
  let acceptsPairing = false;
  let listsLights = true;
  const device = await startOtherDevice(t, (method, url) => {
    if (acceptsPairing && method === 'POST' && url === '/api')
      return { json: [{ success: { username: 'k' } }] };
    if (method === 'POST') return { json: [{ error: { type: 7, description } }] };
    if (listsLights && method === 'GET' && url === '/clip/v2/resource') return { json: ONE_LIGHT };
    return { status: 400, json: { errors: [{ description }], data: [] } };
  });

  const atPairing = await app.post(PAIR, { ip: device.address });
  assert.equal(atPairing.status, 502);
  assert.equal(atPairing.body.error.message, 'x'.repeat(200));

  acceptsPairing = true;
  assert.equal((await app.post(PAIR, { ip: device.address })).status, 200);
  const afterwards = await act({ device: await firstDevice(), set: { on: true } });
  assert.equal(afterwards.status, 502);
  assert.equal(afterwards.body.error.message, `The bridge refused: ${'x'.repeat(200)}`);
  listsLights = false;
  await app.sync();
  assert.equal(
    (await hue()).message,
    `The bridge refused: ${'x'.repeat(200)}. If the bridge has a new address, enter it here.`,
  );

  const longest = Math.max(...app.logs.map((line) => line.length));
  assert.ok(longest < 500, `longest log line is ${longest} characters`);
});

test('an error text is cut between characters: never inside an emoji, and not at a line break', async (t) => {
  let description;
  const device = await startOtherDevice(t, () => ({ json: [{ error: { type: 7, description } }] }));
  const shown = async () => (await app.post(PAIR, { ip: device.address })).body.error.message;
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
  const device = await startOtherDevice(
    t,
    pairsThenAnswers(() => ({ json: refusal })),
  );
  assert.equal((await app.post(PAIR, { ip: device.address })).status, 200);

  // The first is a bridge's refusal with the reason left out; the second no bridge sends at all.
  for (refusal of [{ errors: [{}], data: [] }, { errors: [null] }]) {
    const res = await act({ device: await firstDevice(), set: { on: true } });
    assert.equal(res.status, 502, JSON.stringify(refusal));
    assert.equal(res.body.error.message, 'The bridge refused: no reason given');
    assert.deepEqual(res.body.results[0].error, res.body.error);
  }
  assert.equal(logged(/ERROR/).length, 0, 'an odd reply from a paired device is not a server bug');
});

test('whatever key a device hands out at pairing, later requests stay where they were meant to go', async (t) => {
  const device = await startOtherDevice(t, (method, url) => {
    if (method === 'POST' && url === '/api')
      return { json: [{ success: { username: '../elsewhere/x?y=' } }] };
    if (url === '/clip/v2/resource') return { json: listing() };
    return { json: [{ success: {} }] };
  });
  assert.equal((await app.post(PAIR, { ip: device.address })).status, 200);
  assert.equal((await hue()).status, 'ok');
  assert.equal((await app.post(SEARCH)).status, 502, 'this device lists no way to search');
  assert.deepEqual(device.requests.sort(), [
    'GET /api/config',
    'GET /clip/v2/resource',
    EVENT_STREAM,
    'POST /api',
    'PUT /api/..%2Felsewhere%2Fx%3Fy%3D/config',
  ]);
});

test('a light whose id could leave its path is not listed, so no command can carry that id', async (t) => {
  const withId = (id) => ({ ...lamp.light, id });
  const odd = listing(lamp.device, withId('..'), withId('../../config'), withId('1?x=#'), lamp.light);
  const device = await startOtherDevice(
    t,
    pairsThenAnswers(
      () => ({ json: listing({ rid: lamp.light.id, rtype: 'light' }) }),
      () => odd,
    ),
  );
  assert.equal((await app.post(PAIR, { ip: device.address })).status, 200);
  const ids = (await app.state()).devices.map((d) => d.id);
  assert.equal(ids.length, 1);
  assert.equal((await act({ device: ids[0], set: { on: true } })).status, 200);
  assert.deepEqual(
    device.requests.filter((r) => r.startsWith('PUT')),
    [`PUT /clip/v2/resource/light/${lamp.light.id}`],
  );
});

test('a key as long as a real bridge gives, and one at the length limit, are accepted and saved whole', async (t) => {
  let key;
  const device = await startOtherDevice(t, () => ({ json: [{ success: { username: key } }] }));
  // A bridge's key is 40 characters; 128 is the longest one that is kept.
  for (key of ['k'.repeat(40), 'k'.repeat(128)]) {
    const res = await app.post(PAIR, { ip: device.address });
    assert.equal(res.status, 200, `${key.length} characters: ${JSON.stringify(res.body)}`);
    assert.equal(savedPairing().username, key);
    assert.equal((await app.post(UNPAIR)).status, 200);
  }
});

test('pairing rejects things that are not an address, without contacting anything', async () => {
  for (const ip of ['http://evil.example/x', '10.0.0.2/api/../x', 'a b', '10.0.0.2:port']) {
    const res = await app.post(PAIR, { ip });
    assert.equal(res.status, 400, ip);
    assert.equal(res.body.error.code, 'bad_request');
    assert.match(res.body.error.message, /not a valid address/);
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
  assert.match(res.body.error.message, /^"127\.0{196}" is not a valid address/);
  const longest = Math.max(...app.logs.map((line) => line.length));
  assert.ok(longest < 500, `longest log line is ${longest} characters`);

  // No host name is longer than 253 characters.
  assert.equal((await app.post(PAIR, { ip: withHostOf(254) })).status, 400);
  assert.equal(await paired(), false, 'nothing was saved');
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
  assert.match(res.body.error.message, /Couldn't reach a Hue bridge at /);
  assert.deepEqual(redirecting.requests, ['GET /api/config', 'POST /api']);
  assert.deepEqual(elsewhere.requests, [], 'the address it was sent on to is never contacted');
  assert.equal(await paired(), false);
});

test('a paired address that starts redirecting is reported as a problem, and is not followed', async (t) => {
  const elsewhere = await startOtherDevice(t, () => ({ json: ONE_LIGHT }));
  const device = await startOtherDevice(t, (method, url) =>
    method === 'POST' && url === '/api'
      ? { json: [{ success: { username: 'some-key' } }] }
      : { status: 307, headers: { location: `http://${elsewhere.address}/internal` } },
  );
  assert.equal((await app.post(PAIR, { ip: device.address })).status, 200);

  const { integrations, devices } = await app.state();
  assert.equal(integrations[0].status, 'unreachable');
  assert.match(integrations[0].message, /Couldn't reach the Hue bridge at /);
  assert.deepEqual(devices, []);
  assert.deepEqual(elsewhere.requests, []);
});

test('pairing succeeds after the link button, is saved to disk, and is logged', async () => {
  await pair();
  assert.equal((await hue()).status, 'ok');
  assert.deepEqual(savedPairing(), {
    ip: bridge.address,
    username: bridge.username,
    bridgeId: TEST_BRIDGE_ID,
  });
  assert.equal(logged(/INFO {2}\[hue\] Paired with bridge/).length, 1);
  assert.equal(logged(new RegExp(bridge.username)).length, 0, 'the key is never logged');
});

test('once paired, Hue offers to search for lights and to unpair, asking first', async () => {
  await pair();
  assert.deepEqual((await hue()).actions, [
    { name: 'search', label: 'Search for lights' },
    {
      name: 'unpair',
      label: 'Unpair',
      confirm: 'Unpair the Hue bridge? Its lights stay listed as unreachable until you pair again.',
    },
  ]);
  assert.equal((await app.post(PAIR, { ip: bridge.address })).status, 409, 'pairing is not offered now');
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
    assert.equal(res.body.error.message, `The device at ${device.address} did not respond like a Hue bridge`);
  }
  assert.ok(device.requests.every((request) => request === 'GET /api/config'));
  assert.equal(await paired(), false);
});

test('a pairing saved without the bridge id learns it on first use, once, and keeps it', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(app.dataDir, 'older-'));
  savePairing(dataDir, { ip: bridge.address, username: bridge.username });
  const older = await startTestApp({ dataDir });
  t.after(() => older.stop());

  for (let i = 0; i < 3; i++) {
    await older.sync();
    const { integrations, devices } = await older.state();
    assert.equal(integrations[0].status, 'ok');
    assert.equal(devices.length, 3);
  }
  assert.deepEqual(savedPairing(older), {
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

  await older.stop();
  const restarted = await startTestApp({ dataDir });
  t.after(() => restarted.stop());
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
  ['unpaired', (older) => older.post(UNPAIR), () => undefined],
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
    savePairing(dataDir, { ip: slow.address, username: 'old-key' });
    const older = await startTestApp({ dataDir, waitForBridge: false });
    t.after(() => older.stop());

    await slow.wasAsked;
    const res = await change(older);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    slow.release();
    await older.sync();

    assert.deepEqual(savedPairing(older), expected());
  });
}

test('pairing with no address asks for it, says where to find it, and contacts nothing', async () => {
  bridge.linkButtonPressed = true;
  for (const body of [{}, { ip: '' }, { ip: '   ' }, { ip: null }]) {
    const res = await app.post(PAIR, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(
      res.body.error.message,
      "Enter the bridge's IP address. The Hue app shows it in its settings, with your bridge's details",
    );
  }
  assert.deepEqual(bridge.received, []);
  assert.equal(await paired(), false);
});

/** Makes the paired bridge stop answering, and lets the app notice. */
async function loseBridge() {
  bridge.offline = true;
  await app.sync();
  assert.equal((await hue()).status, 'unreachable');
}

test('a bridge that stopped answering can be given its new address, and is used there with the same key', async (t) => {
  await pair();
  bridge.linkButtonPressed = false;
  await loseBridge();
  assert.deepEqual(
    (await hue()).actions.map((action) => [action.name, action.label]),
    [
      ['pair', 'Use this address'],
      ['unpair', 'Unpair'],
    ],
  );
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

  const { integrations, devices } = await app.state();
  assert.equal(integrations[0].status, 'ok');
  assert.equal(devices.length, 3, 'the same lights, not new ones');
  const moves = logged(/INFO {2}\[hue\] Bridge has a new address/);
  assert.equal(moves.length, 1);
  assert.match(moves[0], new RegExp(`from=${bridge.address} ip=${moved.address} bridgeId=${TEST_BRIDGE_ID}`));
});

test('a new address where a different bridge answers is refused, and the pairing is kept', async (t) => {
  await pair();
  await loseBridge();
  const other = new FakeBridge({ bridgeId: '00178800000000FF' });
  await other.start();
  t.after(() => other.stop());
  other.linkButtonPressed = true;

  const res = await app.post(PAIR, { ip: other.address });
  assert.equal(res.status, 409);
  assert.deepEqual(res.body.error, {
    code: 'conflict',
    message: 'That is a different bridge. Unpair first, then pair with it.',
  });
  assert.deepEqual(other.received, ['GET /api/config'], 'it is not asked for a key');

  // Nothing answering, or something that is not a bridge, does not change the pairing either.
  const notBridge = await startOtherDevice(t, () => ({ json: {} }), { reportsId: false });
  assert.equal((await app.post(PAIR, { ip: '127.0.0.1:1' })).status, 504);
  assert.equal((await app.post(PAIR, { ip: notBridge.address })).status, 502);
  assert.deepEqual(savedPairing(), {
    ip: bridge.address,
    username: bridge.username,
    bridgeId: TEST_BRIDGE_ID,
  });
});

test('a pairing saved without the bridge id, given a new address, pairs afresh there', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(app.dataDir, 'older-'));
  savePairing(dataDir, { ip: '127.0.0.1:1', username: 'old-key' });
  const older = await startTestApp({ dataDir });
  t.after(() => older.stop());

  // Its id was never learned, so nothing shows that the bridge there is the same one.
  const res = await older.post(PAIR, { ip: bridge.address });
  assert.equal(res.status, 502);
  assert.match(res.body.error.message, /link button/);
  bridge.linkButtonPressed = true;
  assert.equal((await older.post(PAIR, { ip: bridge.address })).status, 200);
  assert.deepEqual(savedPairing(older), {
    ip: bridge.address,
    username: bridge.username,
    bridgeId: TEST_BRIDGE_ID,
  });
});

test('pairing, lights and their ids survive a restart', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(app.dataDir, 'kept-'));
  const first = await startTestApp({ dataDir });
  await pair(first);
  await first.patch(`${API}/devices/${DESK}`, { name: 'Reading lamp' });
  const before = (await first.state()).devices.map((d) => [d.id, d.name]);
  await first.stop();

  const restarted = await startTestApp({ dataDir });
  t.after(() => restarted.stop());
  const { integrations, devices, groups } = await restarted.state();
  assert.equal(integrations[0].status, 'ok');
  assert.deepEqual(
    devices.map((d) => [d.id, d.name]),
    before,
  );
  assert.equal(groups.length, 1, 'rooms are imported once, not again at each start');
});

test('unpairing forgets the bridge but keeps its lights, listed as unreachable', async () => {
  await pair();
  assert.equal((await app.post(UNPAIR)).status, 200);
  const { integrations, devices } = await app.state();
  assert.equal(integrations[0].status, 'setup');
  assert.equal(devices.length, 3);
  assert.ok(devices.every((device) => device.reachable === false));
  assert.equal(logged(/INFO {2}\[hue\] Forgot bridge pairing/).length, 1);
});

// ---- adding lights --------------------------------------------------------------------

test('searching for new lights starts a bridge search, says how to help it, and what it finds is added', async (t) => {
  await pair();
  bridge.unpairedLights = { 7: { name: 'New bulb', on: true } };
  t.after(() => bridge.forget(7));

  const res = await app.post(SEARCH);
  assert.deepEqual([res.status, res.body], [200, { ok: true }]);
  assert.equal(bridge.searches, 1);
  assert.deepEqual(bridge.puts, [
    { path: '/config', body: { touchlink: true } },
    {
      path: `/clip/v2/resource/zigbee_device_discovery/${resourceId('zigbee_device_discovery', 1)}`,
      body: { action: { action_type: 'search' } },
    },
  ]);
  assert.equal(logged(/INFO {2}\[hue\] Started search for new lights/).length, 1);
  assert.match((await hue()).message, /Keep the new light switched on and near the bridge/);

  // Pushed by the event stream as the bridge finds it.
  const found = async () => (await app.state()).devices.some((d) => d.name === 'New bulb' && d.reachable);
  for (let tries = 0; tries < 100 && !(await found()); tries++) await pause(10);
  assert.ok(await found());
});

test('a bridge that refuses touchlink still searches, and the refusal is logged', async () => {
  await pair();
  bridge.refuseTouchlink = true;
  assert.equal((await app.post(SEARCH)).status, 200);
  assert.equal(bridge.searches, 1);
  assert.equal(logged(/WARN {2}\[hue\] Touchlink failed/).length, 1);
});

test('searching with the bridge away is not offered, and searches nothing', async () => {
  await pair();
  await loseBridge();
  const res = await app.post(SEARCH);
  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /Couldn't reach the Hue bridge/);
  bridge.offline = false;
  assert.equal(bridge.searches, 0);
});

// ---- bad requests ---------------------------------------------------------------------

test('unknown integrations, actions and addresses are 404', async () => {
  assert.equal((await app.post(`${API}/integrations/hue/nope`)).status, 404);
  assert.equal((await app.post(`${API}/integrations/hue/constructor`)).status, 404);
  assert.equal((await app.post(`${API}/integrations/nope/pair`)).status, 404);
  assert.equal((await app.get(`${API}/nope`)).status, 404);
  assert.equal((await app.get(`${API}/state/extra`)).status, 404);
  assert.equal((await app.post(`${API}/state`)).status, 404);
  assert.equal((await app.get('/api/state')).status, 404, 'the API before v1 is gone');
  assert.equal((await app.post('/api/devices/hue/1', { on: true })).status, 404);
  const res = await app.get(`${API}/devices/nope`);
  assert.deepEqual(
    [res.status, res.body],
    [404, { error: { code: 'not_found', message: 'There is no device "nope"' } }],
  );
});

test('an integration action sent anything but a JSON object is rejected and does nothing', async () => {
  bridge.linkButtonPressed = true;
  for (const body of ['null', '[]', '[{"ip":"10.0.0.2"}]', '5', '"text"', 'true']) {
    const res = await app.post(PAIR, body);
    assert.equal(res.status, 400, body);
    assert.equal(res.body.error.message, 'Expected a JSON object');
  }
  assert.equal(await paired(), false, 'nothing was paired');

  await pair();
  assert.equal((await app.post(UNPAIR, 'null')).status, 400);
  assert.equal((await app.post(SEARCH, '[]')).status, 400);
  assert.equal(await paired(), true, 'still paired');
  assert.equal(bridge.searches, 0);
  assert.equal(logged(/ERROR/).length, 0, 'bad input is not a server bug');
});

test('malformed requests get a 400, not a hang or a crash', async () => {
  assert.equal((await app.post(ACTIONS, '{not json')).status, 400);
  assert.equal((await app.patch(`${API}/devices/%E0%A4%A`, { name: 'x' })).status, 400);
  assert.equal((await app.get('//')).status, 400);
  const wide = await app.patch(`${API}/home`, { timeZone: 'ü'.repeat(60_000) });
  assert.match(wide.body.error.message, /too large/, 'the size limit counts bytes, not characters');
  assert.equal(
    (await app.post(ACTIONS, JSON.stringify({ actions: [], pad: 'x'.repeat(200_000) }))).status,
    400,
  );
  assert.equal((await app.get(`${API}/state`)).status, 200, 'server still healthy afterwards');
  assert.equal(logged(/ERROR/).length, 0, 'none of these is a server bug');
});

test('a name with an accent survives arriving in two pieces', async () => {
  await pair();
  const body = Buffer.from(JSON.stringify({ name: 'Küche' }));
  const insideTheUmlaut = body.indexOf('ü') + 1;
  async function* inTwoPieces() {
    yield body.subarray(0, insideTheUmlaut);
    await pause(PIECE_GAP_MS);
    yield body.subarray(insideTheUmlaut);
  }

  const res = await app.send('PATCH', `${API}/devices/${DESK}`, { headers: JSON_BODY, body: inTwoPieces() });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.name, 'Küche');
});

test('an upload cut off part-way is a failed request, not a server error', { timeout: 5000 }, async () => {
  const { hostname, port, host } = new URL(app.base);
  const head = [
    `POST ${ACTIONS} HTTP/1.1`,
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
  assert.equal((await app.get(`${API}/state`)).status, 200, 'server still healthy afterwards');
});

test('after a request that was too large, the next one on the same connection is answered', async () => {
  const tooLarge = await app.send('POST', ACTIONS, {
    headers: JSON_BODY,
    body: JSON.stringify({ actions: [], pad: 'x'.repeat(200_000) }),
  });
  assert.equal(tooLarge.status, 400);
  assert.match(tooLarge.body.error.message, /too large/);
  // Node keeps the connection open and reuses it here, as a browser would.
  assert.equal((await app.send('GET', `${API}/state`)).status, 200);
});

// ---- other websites -------------------------------------------------------------------
// There is no login. What stops a website that is open in someone's browser from driving the
// lights is that the server answers only to its own addresses, takes commands only from its
// own page, and takes them only as JSON, which a browser will not send for another site.

const TURN_ON = JSON.stringify({ actions: [{ device: DESK, set: { on: true } }] });
const RENAME = JSON.stringify({ name: 'Renamed' });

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
    const state = await app.send('GET', `${API}/state`, { headers: { host } });
    // curl sends no Origin; the page's browser sends the address the page was opened at.
    const curl = { host, ...JSON_BODY };
    const browser = { ...curl, origin: `http://${host.toLowerCase()}` };
    const fromCurl = await app.send('POST', ACTIONS, { headers: curl, body: TURN_ON });
    const fromPage = await app.send('POST', ACTIONS, { headers: browser, body: TURN_ON });
    const renamed = await app.send('PATCH', `${API}/devices/${DESK}`, { headers: browser, body: RENAME });
    assert.deepEqual(
      [page.status, state.status, fromCurl.status, fromPage.status, renamed.status],
      [200, 200, 200, 200, 200],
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
    assert.equal((await app.send('POST', ACTIONS, { headers, body: TURN_ON })).status, 200, type);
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
      await app.send('GET', `${API}/state`, { headers: { host } }),
      await app.send('GET', `${API}/events`, { headers: { host } }),
      await app.send('POST', ACTIONS, { headers: browser, body: TURN_ON }),
      await app.send('POST', UNPAIR, { headers: browser, body: '{}' }),
    ];
    for (const { status, body } of replies) {
      assert.equal(status, 403, host);
      assert.equal(body.error.code, 'forbidden');
      assert.match(
        body.error.message,
        /short name .* or its IP address$/,
        'says how to open the page instead',
      );
      assert.equal('devices' in body, false, 'no state is given away');
    }
  }
  assert.deepEqual(bridge.puts, []);
  assert.equal(await paired(), true);
});

test('a request that does not say which address it is for is refused', async () => {
  const { hostname, port } = new URL(app.base);
  const socket = net.connect(port, hostname);
  socket.end(`GET ${API}/state HTTP/1.0\r\n\r\n`);
  assert.match(await text(socket), /^HTTP\/1\.1 403 /);
});

test('a command sent by another website is refused, whatever its method, and never reaches the bridge', async () => {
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
    for (const [method, url, body] of [
      ['POST', ACTIONS, TURN_ON],
      ['POST', UNPAIR, '{}'],
      ['PATCH', `${API}/devices/${DESK}`, RENAME],
      ['DELETE', `${API}/devices/${DESK}`, ''],
    ]) {
      const res = await app.send(method, url, { headers, body });
      assert.equal(res.status, 403, `${method} ${origin}`);
      assert.match(res.body.error.message, /another site .* only accepted from the page this server serves$/);
    }
  }
  assert.deepEqual(bridge.puts, []);
  assert.equal(await paired(), true);
  assert.equal((await app.state()).devices.find((d) => d.id === DESK).name, 'Desk lamp');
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
    const headers = type ? { 'content-type': type } : {};
    for (const [method, url, body] of [
      ['POST', ACTIONS, TURN_ON],
      ['PATCH', `${API}/devices/${DESK}`, RENAME],
    ]) {
      const res = await app.send(method, url, { headers, body });
      assert.equal(res.status, 415, `${method} ${type}`);
      assert.equal(res.body.error.code, 'unsupported_media_type');
      assert.match(res.body.error.message, /Content-Type: application\/json/);
    }
  }
  // A form with no fields, or a script that posts nothing: no body and no content type at all.
  assert.equal((await app.send('POST', UNPAIR)).status, 415);
  assert.equal((await app.send('POST', SEARCH)).status, 415);
  assert.deepEqual(bridge.puts, []);
  assert.equal(bridge.searches, 0);
  assert.equal(await paired(), true);
});

test('a browser asking permission to send JSON for another website is given none', async () => {
  const headers = { origin: 'https://evil.example', 'access-control-request-method': 'POST' };
  const res = await app.send('OPTIONS', ACTIONS, { headers });
  assert.equal(res.status, 403);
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
    await app.send('GET', `${API}/state`),
    await app.send('POST', ACTIONS, { headers: JSON_BODY, body: TURN_ON }),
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
  await app.send('GET', `${API}/state`, { headers: { host: 'evil.example' } });
  await app.send('POST', ACTIONS, {
    headers: { origin: 'https://evil.example', ...JSON_BODY },
    body: TURN_ON,
  });
  await app.send('POST', ACTIONS, { headers: { 'content-type': 'text/plain' }, body: TURN_ON });

  const warnings = logged(/WARN {2}\[http\] Request failed /);
  assert.equal(warnings.length, 3);
  assert.match(warnings[0], /status=403 .*error=.*evil\.example.* is not an address this server answers to/);
  assert.match(warnings[1], /status=403 .*error=.*another site \(https:\/\/evil\.example\)/);
  assert.match(warnings[2], /status=415 .*error=.*Content-Type: application\/json/);
  assert.equal(logged(/ERROR/).length, 0);
});

// ---- when things break ----------------------------------------------------------------

test('if the bridge goes away, its lights stay listed as unreachable, and that is logged once', async () => {
  const flaky = new FakeBridge();
  await flaky.start();
  flaky.linkButtonPressed = true;
  await app.post(PAIR, { ip: flaky.address });
  await flaky.stop();

  for (let i = 0; i < 3; i++) {
    await app.sync();
    const { status, body } = await app.get(`${API}/state`);
    assert.equal(status, 200);
    assert.equal(body.integrations[0].status, 'unreachable');
    assert.match(
      body.integrations[0].message,
      /^Couldn't reach the Hue bridge at .*If the bridge has a new address/,
    );
    assert.equal(body.devices.length, 3);
    assert.ok(body.devices.every((device) => !device.reachable));
  }
  assert.equal(
    logged(/WARN {2}\[hue\] Bridge requests started failing/).length,
    1,
    'one warning, not one per poll',
  );

  // Asked for by id, a light is tried even though it reads unreachable.
  const command = await act({ device: DESK, set: { on: false } });
  assert.equal(command.status, 504);
  assert.equal(command.body.error.code, 'device_unreachable');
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
    await app.sync();
    assert.equal(
      (await hue()).message,
      'The bridge refused: unauthorized user. If the bridge has a new address, enter it here.',
    );
  }
  const warnings = logged(/WARN {2}\[hue\] /);
  assert.equal(warnings.length, 1, 'one warning, not one per poll');
  assert.match(warnings[0], /Bridge requests started failing error="The bridge refused: unauthorized user"/);
});

test('when the bridge comes back, its lights are reachable again and that is logged', async () => {
  await pair();
  await loseBridge();
  bridge.offline = false;
  await app.sync();
  const { integrations, devices } = await app.state();
  assert.deepEqual([integrations[0].status, integrations[0].message], ['ok', null]);
  assert.deepEqual(
    devices.map((d) => d.reachable),
    [true, true, false],
    'the plug was unreachable all along',
  );
  assert.equal(logged(/INFO {2}\[hue\] Bridge requests work again/).length, 1);
});

test('a driver bug is kept off the page and logged once with its stack, not on every poll', async (t) => {
  // A gradient point without a colour: no bridge sends that, and the driver does not expect it.
  const broken = listing(lamp.device, { ...lamp.light, gradient: { points: [null] } });
  let lights = broken;
  const odd = await startOtherDevice(
    t,
    pairsThenAnswers(
      () => ({ json: {} }),
      () => lights,
    ),
  );
  await app.post(PAIR, { ip: odd.address });
  const bugsLogged = () => logged(/ERROR \[hue\] Reading the bridge failed unexpectedly/);

  for (let i = 0; i < 3; i++) {
    await app.sync();
    const { status, body } = await app.get(`${API}/state`);
    assert.equal(status, 200);
    assert.equal(body.integrations[0].message, 'Something went wrong on the server. Its log has the details');
  }
  assert.equal(bugsLogged().length, 1, 'one error, not one per poll');
  assert.match(bugsLogged()[0], /error=.*TypeError.*hue-/);

  lights = ONE_LIGHT;
  await app.sync();
  assert.equal((await hue()).status, 'ok');
  lights = broken;
  await app.sync();
  assert.equal(bugsLogged().length, 2, 'logged again when it comes back after working');
});

test('lights and rooms a bridge lists without a name get one, and state still loads', async (t) => {
  const odd = new FakeBridge({
    lights: { 1: {}, 2: { name: '' }, 3: { name: 7 }, 4: { name: '\u001b[2J' } },
    rooms: { 1: { lights: [1] } },
    zones: { 1: { name: null, lights: [2] } },
  });
  for (const n of [1, 2]) odd.light(n).metadata = {};
  await odd.start();
  t.after(() => odd.stop());
  odd.linkButtonPressed = true;
  await app.post(PAIR, { ip: odd.address });

  const { integrations, devices, groups } = await app.state();
  assert.equal(integrations[0].status, 'ok');
  assert.deepEqual(
    devices.map((device) => device.name),
    ['Light 1', 'Light 2', '7', '[2J'],
  );
  assert.deepEqual(
    groups.map((group) => group.name),
    ['Room', 'Zone'],
  );
  assert.equal(logged(/ERROR/).length, 0);
});

test('a room a bridge lists without its lights is imported with no lights', async (t) => {
  const room = (n, children) => ({
    id: resourceId('room', n),
    metadata: { name: 'Den' },
    children,
    type: 'room',
  });
  const device = await startOtherDevice(
    t,
    pairsThenAnswers(
      () => ({ json: {} }),
      () =>
        listing(
          ...ONE_LIGHT.data,
          room(1),
          room(2, null),
          room(3, 5),
          room(4, {}),
          room(5, [{ rid: lamp.device.id, rtype: 'device' }]),
        ),
    ),
  );
  assert.equal((await app.post(PAIR, { ip: device.address })).status, 200);

  const { devices, groups: imported } = await app.state();
  assert.deepEqual(
    imported.map((group) => group.deviceIds),
    [[], [], [], [], [devices[0].id]],
  );
});

test('routine reading is logged at debug level only', async () => {
  await app.get(`${API}/state`);
  const lines = logged(/\/api\/v1\/state/);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /DEBUG \[http\] Request method=GET url=\/api\/v1\/state status=200 ms=\d+$/);
});

test('an unexpected bug becomes a generic 500 and a full error log, without leaking details', async (t) => {
  const lines = [];
  const broken = buildApp({
    config: {
      ...loadConfig({}),
      port: 0,
      host: '127.0.0.1',
      dataDir: fs.mkdtempSync(path.join(app.dataDir, 'x-')),
    },
    logger: new Logger({ write: (line) => lines.push(line) }),
    drivers: () => [],
    interfaces: {},
  });
  broken.hub.devices = () => {
    throw new Error('secret internal detail');
  };
  await broken.start();
  t.after(() => broken.stop());
  const res = await fetch(`${broken.url}${API}/state`);
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), {
    error: { code: 'internal', message: 'Something went wrong on the server. Its log has the details' },
  });
  assert.ok(lines.some((line) => /ERROR \[http\] Unexpected error .*secret internal detail/.test(line)));
});
