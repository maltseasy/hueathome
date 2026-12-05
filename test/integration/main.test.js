// src/main.js run as a command, paired to a bridge that answers only in plain HTTP.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { FakeBridge } from '../support/fake-bridge.js';

const MAIN = path.resolve(import.meta.dirname, '../../src/main.js');
/** 100 tries 50 ms apart: long enough for a slow machine to start Node. */
const START_TRIES = 100;
const START_RETRY_MS = 50;

const bridge = new FakeBridge();
let dataDir;
let server;

/** A port nothing listens on right now, for the server to take. */
async function freePort() {
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

before(async () => {
  await bridge.start();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-test-'));
  const hue = { ip: bridge.address, username: bridge.username, bridgeId: bridge.bridgeId };
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ hue }));
});

after(async () => {
  if (server && server.exitCode === null) {
    server.kill();
    await once(server, 'exit');
  }
  await bridge.stop();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('the server as started never sends the key to a bridge that does not speak HTTPS', async () => {
  const port = await freePort();
  server = spawn(process.execPath, [MAIN], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir, LOG_LEVEL: 'silent' },
    stdio: 'ignore',
  });

  // Until the first read has failed, Hue says it is connecting.
  let hue;
  for (let i = 0; i < START_TRIES && !/connection failed/.test(hue?.message); i++) {
    hue = await fetch(`http://127.0.0.1:${port}/api/v1/integrations/hue`).then(
      (res) => res.json(),
      () => undefined,
    );
    await pause(START_RETRY_MS);
  }

  // A connection was tried and failed, so the empty list below is not a request never made.
  assert.equal(hue.status, 'unreachable');
  assert.match(hue.message, /connection failed/);
  assert.deepEqual(bridge.received, []);
});
