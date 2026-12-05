// scripts/demo.js run as a command, on a port this test already holds, so it never gets to serve.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const SCRIPT = path.resolve(import.meta.dirname, '../../scripts/demo.js');
/** Long enough for a slow machine to start Node; only reached if the demo wrongly keeps running. */
const GIVE_UP_AFTER_MS = 10_000;

const taken = net.createServer();
let tempDir;

before(async () => {
  await new Promise((resolve) => taken.listen(0, '127.0.0.1', resolve));
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-test-'));
});

after(async () => {
  await new Promise((resolve) => taken.close(resolve));
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('the demo on a port that is taken says so in one line and leaves no folder behind', () => {
  const { port } = taken.address();
  const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT], {
    encoding: 'utf8',
    // LOG_LEVEL is set so that a quieter level in the caller's environment cannot hide the line.
    env: {
      ...process.env,
      PORT: String(port),
      LOG_LEVEL: 'info',
      TMPDIR: tempDir,
      TEMP: tempDir,
      TMP: tempDir,
    },
    timeout: GIVE_UP_AFTER_MS,
  });

  assert.deepEqual({ status, stderr }, { status: 1, stderr: '' });
  assert.match(
    stdout,
    new RegExp(`^\\S+ ERROR \\[app\\] Could not start reason="port ${port} is already in use"\n$`),
  );
  assert.deepEqual(fs.readdirSync(tempDir), []);
});
