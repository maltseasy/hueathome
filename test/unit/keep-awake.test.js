import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { keepAwake } from '../../src/keep-awake.js';
import { Logger } from '../../src/logger.js';

function fakeSpawn() {
  const calls = [];
  const spawn = (command, args) => {
    const child = Object.assign(new EventEmitter(), { unref() {} });
    calls.push({ command, args, child });
    return child;
  };
  return { spawn, calls };
}

function capturedLogger() {
  const lines = [];
  return { lines, logger: new Logger({ level: 'debug', write: (line) => lines.push(line) }) };
}

test('keeping awake starts caffeinate tied to the server, so it stops when the server does', () => {
  const { spawn, calls } = fakeSpawn();
  const { lines, logger } = capturedLogger();
  keepAwake({ spawn, pid: 4321, logger });
  assert.deepEqual(
    calls.map(({ command, args }) => [command, ...args]),
    [['/usr/bin/caffeinate', '-i', '-w', '4321']],
  );
  calls[0].child.emit('spawn');
  assert.match(lines.join('\n'), /Keeping the Mac awake while the server runs/);
});

test('a caffeinate that cannot start is a warning, and the server carries on', () => {
  const { spawn, calls } = fakeSpawn();
  const { lines, logger } = capturedLogger();
  keepAwake({ spawn, pid: 1, logger });
  calls[0].child.emit('error', new Error('spawn /usr/bin/caffeinate ENOENT'));
  assert.match(lines.join('\n'), /WARN.*Could not keep the Mac awake.*ENOENT/);
});
