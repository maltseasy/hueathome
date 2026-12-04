// scripts/service.js run as a command. It is only ever given commands it does not have, so the
// real launchd and an installed service are never touched.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';

const SCRIPT = path.resolve(import.meta.dirname, '../../scripts/service.js');
/** On other systems the script stops earlier, with a different message. */
const skip = process.platform === 'darwin' ? false : 'the service script only supports macOS';

test('anything but install, uninstall or status prints the usage line and fails', { skip }, () => {
  for (const args of [[], ['nope'], ['constructor'], ['toString'], ['__proto__']]) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
    assert.deepEqual({ args, status, stdout }, { args, status: 1, stdout: '' });
    assert.match(stderr, /^Usage: node scripts\/service\.js <install\|uninstall\|status>$/m, args.join());
  }
});
