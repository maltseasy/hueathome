import assert from 'node:assert/strict';
import https from 'node:https';
import { before, test } from 'node:test';
import { signifyRoots } from '../../src/drivers/hue/bridge-certificate.js';
import { BridgeRequestError, HueClient } from '../../src/drivers/hue/hue-client.js';
import { makeTestCertificates, TEST_BRIDGE_ID } from '../support/test-certs.js';

let certs;
before(() => {
  certs = makeTestCertificates();
});

/**
 * An HTTPS server on localhost with the given certificate. `answer(req, res, count)` handles each
 * request; `received` lists what arrived, so a test can show that nothing did.
 */
async function startServer(t, identity, answer = (req, res) => res.end('{}')) {
  const received = [];
  const server = https.createServer(identity, (req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      received.push({ method: req.method, url: req.url, key: req.headers['hue-application-key'], body });
      answer(req, res, received.length);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { address: `127.0.0.1:${server.address().port}`, received };
}

function newClient(t, options = {}) {
  const client = new HueClient({ ca: [certs.root], retryDelayMs: 1, ...options });
  t.after(() => client.close());
  return client;
}

const json = (value) => (req, res) => res.end(JSON.stringify(value));

test('the roots shipped with the server are the two Signify publishes, and nothing else', async () => {
  const { X509Certificate } = await import('node:crypto');
  const fingerprints = signifyRoots().map((pem) => new X509Certificate(pem).fingerprint256);
  assert.deepEqual(fingerprints, [
    'F0:BD:8E:65:09:E8:2F:77:4D:63:BC:00:9D:53:88:C9:69:FE:3D:CF:7D:6D:54:1D:63:51:B7:2B:89:8D:8A:CF',
    'D8:B8:94:48:B2:AF:8E:16:76:18:5A:C0:72:19:EE:9D:CB:C8:F0:1C:12:2A:02:6A:2A:4B:7B:5C:FE:03:28:B8',
  ]);
});

test('first contact learns the bridge id when the certificate carries the id the bridge reports', async (t) => {
  const bridge = await startServer(t, certs.bridge, json({ bridgeid: TEST_BRIDGE_ID, name: 'Hue Bridge' }));
  assert.equal(await newClient(t).identify(bridge.address), TEST_BRIDGE_ID);
  assert.deepEqual(
    bridge.received.map((r) => r.url),
    ['/api/config'],
  );
});

test('first contact is refused when the bridge reports another id than its certificate carries', async (t) => {
  const bridge = await startServer(t, certs.bridge, json({ bridgeid: '00178800000000FF' }));
  const refused = await newClient(t)
    .identify(bridge.address)
    .catch((err) => err);
  assert.equal(refused.kind, 'identity');
  assert.equal(refused.certificate.subject.CN, TEST_BRIDGE_ID.toLowerCase(), 'says what was presented');
  assert.match(refused.certificate.fingerprint, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
});

test('first contact with a trusted certificate that reports no bridge id is not taken for a bridge', async (t) => {
  for (const config of [{}, { bridgeid: 7 }, { bridgeid: '' }, null]) {
    const device = await startServer(t, certs.bridge, json(config));
    await assert.rejects(newClient(t).identify(device.address), {
      kind: 'not-a-bridge',
      reason: 'it did not answer like a Hue bridge',
    });
  }
});

test('first contact is refused when the certificate is not signed by a trusted root', async (t) => {
  for (const identity of [certs.stranger, certs.impostor]) {
    const device = await startServer(t, identity, json({ bridgeid: TEST_BRIDGE_ID }));
    await assert.rejects(newClient(t).identify(device.address), { kind: 'identity' });
    assert.deepEqual(device.received, [], 'nothing is asked of a device that failed the check');
  }
});

test('a request to the right bridge sends the key and body and returns the answer', async (t) => {
  const bridge = await startServer(t, certs.bridge, json([{ success: { '/lights/1/state/on': true } }]));
  const client = newClient(t);
  const answer = await client.request(bridge.address, TEST_BRIDGE_ID, {
    method: 'PUT',
    path: '/api/some-key/lights/1/state',
    body: { on: true },
    key: 'some-key',
  });
  assert.deepEqual(answer, [{ success: { '/lights/1/state/on': true } }]);
  assert.deepEqual(bridge.received, [
    { method: 'PUT', url: '/api/some-key/lights/1/state', key: 'some-key', body: '{"on":true}' },
  ]);
});

test('the bridge id matches whatever its letter case', async (t) => {
  const bridge = await startServer(t, certs.bridge, json({ ok: true }));
  const client = newClient(t);
  for (const id of [TEST_BRIDGE_ID, TEST_BRIDGE_ID.toLowerCase()]) {
    assert.deepEqual(await client.request(bridge.address, id, { path: '/api/config' }), { ok: true });
  }
});

test('nothing, key included, is sent to a device that is not the paired bridge', async (t) => {
  for (const identity of [certs.otherBridge, certs.stranger, certs.impostor]) {
    const device = await startServer(t, identity);
    const refused = await newClient(t)
      .request(device.address, TEST_BRIDGE_ID, { path: '/api/secret-key/lights', key: 'secret-key' })
      .catch((err) => err);
    assert.ok(refused instanceof BridgeRequestError);
    assert.equal(refused.kind, 'identity');
    assert.equal(refused.reason, 'it did not prove it is your Hue bridge');
    assert.match(
      refused.certificate.fingerprint,
      /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/,
      'says what was presented',
    );
    assert.deepEqual(device.received, []);
  }
});

test('a bridge that does not answer in time is reported as such', async (t) => {
  const bridge = await startServer(t, certs.bridge, () => {});
  await assert.rejects(
    newClient(t, { timeoutMs: 100 }).request(bridge.address, TEST_BRIDGE_ID, { path: '/api' }),
    {
      kind: 'timeout',
      reason: 'no response in time',
    },
  );
});

test('a redirect is never followed', async (t) => {
  const bridge = await startServer(t, certs.bridge, (req, res) => {
    res.writeHead(302, { location: 'https://example.com/' }).end();
  });
  await assert.rejects(newClient(t).request(bridge.address, TEST_BRIDGE_ID, { path: '/api' }), {
    kind: 'redirect',
  });
  assert.equal(bridge.received.length, 1);
});

test('a busy bridge is asked again, three more times at most', async (t) => {
  const busyTwice = await startServer(t, certs.bridge, (req, res, count) => {
    if (count <= 2) res.writeHead(503).end();
    else res.end('{"ok":true}');
  });
  const client = newClient(t);
  assert.deepEqual(await client.request(busyTwice.address, TEST_BRIDGE_ID, { path: '/api' }), { ok: true });
  assert.equal(busyTwice.received.length, 3);

  const alwaysBusy = await startServer(t, certs.bridge, (req, res) => res.writeHead(429).end());
  await assert.rejects(client.request(alwaysBusy.address, TEST_BRIDGE_ID, { path: '/api' }), {
    kind: 'busy',
  });
  assert.equal(alwaysBusy.received.length, 4);
});

test('a connection the bridge drops is tried once more, and only once', async (t) => {
  const dropsFirst = await startServer(t, certs.bridge, (req, res, count) => {
    if (count === 1) req.socket.destroy();
    else res.end('{"ok":true}');
  });
  const client = newClient(t);
  assert.deepEqual(await client.request(dropsFirst.address, TEST_BRIDGE_ID, { path: '/api' }), { ok: true });

  const alwaysDrops = await startServer(t, certs.bridge, (req) => req.socket.destroy());
  await assert.rejects(client.request(alwaysDrops.address, TEST_BRIDGE_ID, { path: '/api' }), {
    kind: 'connection',
    reason: 'connection failed',
  });
  assert.equal(alwaysDrops.received.length, 2);
});

test('an answer that is not JSON, or far too large, is refused', async (t) => {
  const client = newClient(t);
  const html = await startServer(t, certs.bridge, (req, res) => res.end('<html>router login</html>'));
  await assert.rejects(client.request(html.address, TEST_BRIDGE_ID, { path: '/api' }), { kind: 'not-json' });

  const endless = await startServer(t, certs.bridge, (req, res) => {
    res.write('[');
    const chunk = '"x",'.repeat(64 * 1024);
    const more = () => {
      while (res.write(chunk));
      res.once('drain', more);
    };
    res.on('error', () => {});
    more();
  });
  await assert.rejects(client.request(endless.address, TEST_BRIDGE_ID, { path: '/api' }), {
    kind: 'too-large',
  });
});

/** Opens the event stream and collects what it reports, until `done` resolves with how it ended. */
function openStream(client, address) {
  const events = [];
  let opened = false;
  const done = new Promise((resolve) => {
    const stream = client.stream(
      address,
      TEST_BRIDGE_ID,
      { path: '/eventstream/clip/v2', key: 'some-key' },
      {
        onOpen: () => (opened = true),
        onEvent: (messages) => events.push(messages),
        onClose: (error) => resolve(error),
      },
    );
    assert.equal(typeof stream.close, 'function');
  });
  return { events, done, opened: () => opened };
}

test('the event stream sends the key only to the paired bridge, and passes on each event whole', async (t) => {
  const bridge = await startServer(t, certs.bridge, (req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    // A comment, then one event split across two writes, then one with CRLF line ends.
    res.write(': hi\n\nid: 1:0\ndata: [{"type":"update",');
    res.write('"data":[{"id":"a"}]}]\n\n');
    res.end('id: 2:0\r\ndata: [{"type":"delete","data":[]}]\r\n\r\ndata: not json\n\n');
  });
  const stream = openStream(newClient(t), bridge.address);
  const ended = await stream.done;
  assert.equal(stream.opened(), true);
  assert.deepEqual(stream.events, [
    [{ type: 'update', data: [{ id: 'a' }] }],
    [{ type: 'delete', data: [] }],
  ]);
  assert.equal(ended.kind, 'connection');
  assert.deepEqual(bridge.received[0].key, 'some-key');

  const impostor = await startServer(t, certs.impostor);
  const refused = openStream(newClient(t), impostor.address);
  assert.equal((await refused.done).kind, 'identity');
  assert.deepEqual(impostor.received, [], 'the key never reaches it');
});

test('an event stream the bridge refuses or redirects is closed at once', async (t) => {
  for (const [status, kind] of [
    [403, 'refused'],
    [307, 'redirect'],
  ]) {
    const bridge = await startServer(t, certs.bridge, (req, res) => {
      res.writeHead(status, { location: 'https://example.invalid/' });
      res.end('{}');
    });
    const stream = openStream(newClient(t), bridge.address);
    assert.equal((await stream.done).kind, kind);
    assert.equal(stream.opened(), false);
  }
});
