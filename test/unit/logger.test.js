import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Logger } from '../../src/logger.js';

function capture(options) {
  const lines = [];
  return { lines, logger: new Logger({ ...options, write: (line) => lines.push(line) }) };
}

test('writes timestamp, level, scope, message and fields on one line', () => {
  const { lines, logger } = capture({ scope: 'hue' });
  logger.info('Paired with bridge', { ip: '192.168.1.20', attempts: 2 });
  assert.equal(lines.length, 1);
  assert.match(
    lines[0],
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z INFO {2}\[hue\] Paired with bridge ip=192\.168\.1\.20 attempts=2$/,
  );
});

test('quotes values that contain spaces and skips undefined ones', () => {
  const { lines, logger } = capture();
  logger.warn('Request failed', { error: 'no response in time', detail: undefined, on: false });
  assert.match(lines[0], /WARN {2}\[app\] Request failed error="no response in time" on=false$/);
});

test('multi-line values stay on one line', () => {
  const { lines, logger } = capture();
  logger.error('Unexpected error', { error: 'Error: boom\n    at somewhere' });
  assert.equal(lines[0].includes('\n'), false);
});

test('control characters in a value are written escaped, never raw', () => {
  const { lines, logger } = capture();
  const clearScreenAndTurnRed = '\u001b[2J\u001b[31m';
  logger.info('Renamed device', {
    name: `${clearScreenAndTurnRed}X`,
    detail: 'nul \u0000, delete \u007f, one-character escape \u009b',
    change: { name: 'bell\u0007\u009b' },
  });
  assert.doesNotMatch(lines[0], /\p{Cc}/u);
  assert.ok(lines[0].includes(String.raw` name="\u001b[2J\u001b[31mX" `), lines[0]);
  assert.ok(lines[0].includes(String.raw`nul \u0000, delete \u007f, one-character escape \u009b`), lines[0]);
});

test('drops messages below the configured level', () => {
  const { lines, logger } = capture({ level: 'warn' });
  logger.debug('a');
  logger.info('b');
  logger.warn('c');
  logger.error('d');
  assert.deepEqual(
    lines.map((line) => line.split(' ')[1]),
    ['WARN', 'ERROR'],
  );
});

test('silent writes nothing', () => {
  const { lines, logger } = capture({ level: 'silent' });
  logger.error('nope');
  assert.deepEqual(lines, []);
});

test('child keeps level and destination but changes the scope', () => {
  const { lines, logger } = capture({ level: 'warn' });
  const child = logger.child('http');
  child.info('hidden');
  child.warn('shown');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /\[http\] shown$/);
});

test('rejects an unknown level with a helpful message', () => {
  assert.throws(
    () => new Logger({ level: 'loud' }),
    /Unknown log level "loud".*debug, info, warn, error, silent/,
  );
});
