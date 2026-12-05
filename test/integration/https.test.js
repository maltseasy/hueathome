// The real server talking to a fake Hue bridge over verified HTTPS, as it does to a real one.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { before, test } from 'node:test';
import { FakeBridge } from '../support/fake-bridge.js';
import { API, startTestApp } from '../support/test-app.js';
import { makeTestCertificates, TEST_BRIDGE_ID } from '../support/test-certs.js';
import { until } from '../support/wait.js';

const PAIR = `${API}/integrations/hue/pair`;
const ACTIONS = `${API}/actions`;
/** The first light minted after pairing with the fake bridge: Desk lamp. */
const DESK = '000000000001';
const hue = async (app) => (await app.state()).integrations[0];
/** The id on the certificate of the other bridge in test-certs.js. */
const OTHER_BRIDGE_ID = '00178800000000FF';
const FINGERPRINT = '([0-9A-F]{2}:){31}[0-9A-F]{2}';
const notYourBridge = (address) =>
  `The device at ${address} did not prove it is your Hue bridge. If the bridge is old, update it in the Hue app.`;

let certs;
before(() => {
  certs = makeTestCertificates();
});

/** Starts a fake bridge with this certificate for as long as the test runs, on `port` if given. */
async function startBridge(t, options, port) {
  const bridge = new FakeBridge(options);
  await bridge.start(port);
  t.after(() => bridge.stop());
  return bridge;
}

/**
 * The app, trusting only the test root, with a pairing saved before bridge ids were kept:
 * an address and a key, and no id.
 */
async function olderApp(t, pairing) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-test-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ hue: pairing }));
  const app = await startTestApp({ dataDir, ca: [certs.root] });
  t.after(() => app.stop());
  return app;
}

const savedPairing = (app) => {
  app.flush();
  return JSON.parse(fs.readFileSync(path.join(app.dataDir, 'config.json'), 'utf8')).hue;
};

/** The app, trusting only the test root, paired with `bridge`. */
async function pairedApp(t, bridge) {
  const app = await startTestApp({ ca: [certs.root] });
  t.after(() => app.stop());
  bridge.linkButtonPressed = true;
  const res = await app.post(PAIR, { ip: bridge.address });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return app;
}

test('a bridge whose certificate checks out is paired with and controlled over HTTPS', async (t) => {
  const bridge = await startBridge(t, { tls: certs.bridge });
  const app = await pairedApp(t, bridge);

  const { integrations, devices } = await app.state();
  assert.equal(integrations[0].status, 'ok');
  assert.deepEqual(
    devices.map((device) => device.name),
    ['Desk lamp', 'Ceiling', 'Smart plug'],
  );
  const command = await app.post(ACTIONS, { actions: [{ device: DESK, set: { on: false } }] });
  assert.equal(command.status, 200);
  assert.equal(bridge.light(1).on.on, false);
  await until(() => bridge.streams === 1);
  assert.equal(bridge.streams, 1, 'the event stream is open over the same verified HTTPS');
});

test('pairing with a device whose certificate does not check out sends it nothing and says why', async (t) => {
  const app = await startTestApp({ ca: [certs.root] });
  t.after(() => app.stop());
  // The right name signed by an unknown root, the right name signed by itself.
  for (const tls of [certs.stranger, certs.impostor]) {
    const device = await startBridge(t, { tls });
    device.linkButtonPressed = true;
    const res = await app.post(PAIR, { ip: device.address });
    assert.equal(res.status, 502);
    assert.equal(res.body.error.message, notYourBridge(device.address));
    assert.deepEqual(device.received, [], 'not even the question of which bridge it is');
  }
  assert.equal((await hue(app)).status, 'setup');
  const refusals = app.logs.filter((line) => /WARN {2}\[hue\] Refused a certificate/.test(line));
  assert.equal(refusals.length, 2, 'one for each attempt');
  for (const [i, issuer] of ['other-root', 'ecb5fafffe000001'].entries()) {
    assert.match(
      refusals[i],
      new RegExp(`subject=.*CN=ecb5fafffe000001.*issuer=.*CN=${issuer}.*fingerprint=${FINGERPRINT}`),
    );
  }
});

test('another bridge at the paired address is sent nothing, and the log says once what it presented', async (t) => {
  const bridge = await startBridge(t, { tls: certs.bridge });
  const app = await pairedApp(t, bridge);
  const { address } = bridge;
  await bridge.stop();
  // A second bridge, with a certificate from the same root, now answers at that address.
  const port = Number(address.split(':')[1]);
  const other = await startBridge(t, { tls: certs.otherBridge, bridgeId: OTHER_BRIDGE_ID }, port);

  for (let i = 0; i < 3; i++) {
    await app.sync();
    const { integrations, devices } = await app.state();
    assert.equal(
      integrations[0].message,
      `${notYourBridge(address).slice(0, -1)}. If the bridge has a new address, enter it here.`,
    );
    assert.ok(devices.every((device) => !device.reachable));
  }
  const command = await app.post(ACTIONS, { actions: [{ device: DESK, set: { on: true } }] });
  assert.equal(command.status, 502);
  assert.equal(command.body.error.message, notYourBridge(address));
  assert.deepEqual(other.received, [], 'the key never reaches it');

  const warnings = app.logs.filter((line) => /WARN {2}\[hue\] /.test(line));
  assert.equal(warnings.length, 1, 'one warning, not one per poll');
  assert.match(
    warnings[0],
    new RegExp(
      'Bridge requests started failing .*subject=.*CN=00178800000000ff.*issuer=.*CN=test-root.*' +
        `fingerprint=${FINGERPRINT}`,
    ),
  );

  // The paired bridge is back at its address.
  await other.stop();
  await startBridge(t, { tls: certs.bridge }, port);
  await app.sync();
  assert.equal((await hue(app)).status, 'ok');
  assert.equal(app.logs.filter((line) => /INFO {2}\[hue\] Bridge requests work again/.test(line)).length, 1);
});

test('a paired bridge is found at its new address over HTTPS, and another bridge there is refused', async (t) => {
  const bridge = await startBridge(t, { tls: certs.bridge });
  const app = await pairedApp(t, bridge);
  bridge.linkButtonPressed = false;
  // A new address is asked for once the bridge stops answering at the old one.
  await bridge.stop();
  await app.sync();

  // Another bridge, whose certificate carries its own id, at the address it is told to use.
  const other = await startBridge(t, { tls: certs.otherBridge, bridgeId: OTHER_BRIDGE_ID });
  const refused = await app.post(PAIR, { ip: other.address });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.message, 'That is a different bridge. Unpair first, then pair with it.');

  // A device that reports the paired id but cannot prove it is refused before it is asked anything.
  const impostor = await startBridge(t, { tls: certs.impostor });
  assert.equal((await app.post(PAIR, { ip: impostor.address })).status, 502);
  assert.deepEqual(impostor.received, []);

  const moved = await startBridge(t, { tls: certs.bridge });
  assert.equal((await app.post(PAIR, { ip: moved.address })).status, 200);
  const { integrations, devices } = await app.state();
  assert.equal(integrations[0].status, 'ok');
  assert.equal(devices.length, 3);
  assert.ok(devices.every((device) => device.name !== 'Smart plug' || !device.reachable));
  assert.equal(savedPairing(app).ip, moved.address);
});

test('an older pairing learns the id of its bridge over HTTPS once the bridge accepts its key', async (t) => {
  const bridge = await startBridge(t, { tls: certs.bridge });
  const app = await olderApp(t, { ip: bridge.address, username: bridge.username });

  const { integrations, devices } = await app.state();
  assert.equal(integrations[0].status, 'ok');
  assert.equal(devices.length, 3);
  assert.equal(savedPairing(app).bridgeId, TEST_BRIDGE_ID);
});

test('an older pairing does not keep the id of a bridge that refuses its key, so the real bridge can be paired with', async (t) => {
  const real = await startBridge(t, { tls: certs.bridge });
  // A second genuine bridge now answers at the old address, and knows nothing of this key.
  const other = await startBridge(t, { tls: certs.otherBridge, bridgeId: OTHER_BRIDGE_ID });
  other.username = 'someone-elses-key';
  const app = await olderApp(t, { ip: other.address, username: real.username });

  assert.match((await hue(app)).message, /unauthorized user/);
  assert.equal(savedPairing(app).bridgeId, undefined);

  const unpressed = await app.post(PAIR, { ip: real.address });
  assert.equal(unpressed.status, 502);
  assert.match(unpressed.body.error.message, /link button/);
  real.linkButtonPressed = true;
  assert.equal((await app.post(PAIR, { ip: real.address })).status, 200);
  assert.equal(savedPairing(app).bridgeId, TEST_BRIDGE_ID);
});
