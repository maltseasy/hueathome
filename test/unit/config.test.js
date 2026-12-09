import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../../src/config.js';

test('loadConfig: sensible defaults', () => {
  const config = loadConfig({});
  assert.equal(config.port, 8787);
  assert.equal(config.host, '0.0.0.0');
  assert.equal(config.logLevel, 'info');
  assert.equal(path.basename(config.dataDir), 'data');
  assert.ok(fs.existsSync(path.join(config.publicDir, 'index.html')));
});

test('loadConfig: reads overrides from the environment', () => {
  const config = loadConfig({ PORT: '9000', HOST: '127.0.0.1', DATA_DIR: '/tmp/x', LOG_LEVEL: 'debug' });
  assert.deepEqual(
    { port: config.port, host: config.host, dataDir: config.dataDir, logLevel: config.logLevel },
    { port: 9000, host: '127.0.0.1', dataDir: '/tmp/x', logLevel: 'debug' },
  );
});

test('loadConfig: no Zigbee unless it is given a port', () => {
  assert.equal(loadConfig({}).zigbeePort, null);
  assert.equal(loadConfig({ ZIGBEE_PORT: '' }).zigbeePort, null);
  assert.equal(loadConfig({ ZIGBEE_PORT: '/dev/cu.fake' }).zigbeePort, '/dev/cu.fake');
});

test('loadConfig: rejects a bad port', () => {
  for (const PORT of ['abc', '0', '70000', '80.5']) {
    assert.throws(() => loadConfig({ PORT }), /PORT must be a whole number/, `PORT=${PORT}`);
  }
});
