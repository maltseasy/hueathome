import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../../src/config.js';
import { ConfigStore } from '../../src/config-store.js';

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

test('loadConfig: rejects a bad port', () => {
  for (const PORT of ['abc', '0', '70000', '80.5']) {
    assert.throws(() => loadConfig({ PORT }), /PORT must be a whole number/, `PORT=${PORT}`);
  }
});

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('ConfigStore: values survive a reload and the file is private', (t) => {
  const dir = path.join(tempDir(t), 'nested');
  const store = new ConfigStore(dir);
  assert.equal(store.get('hue'), undefined);
  store.set('hue', { ip: '10.0.0.2', username: 'abc' });

  assert.deepEqual(new ConfigStore(dir).get('hue'), { ip: '10.0.0.2', username: 'abc' });
  assert.equal(fs.statSync(path.join(dir, 'config.json')).mode & 0o777, 0o600);
});

test('ConfigStore: a file that was readable by others becomes private when it is saved', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, '{}\n');
  fs.chmodSync(file, 0o644);

  new ConfigStore(dir).set('hue', { ip: '10.0.0.2', username: 'abc' });

  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('ConfigStore: a file that was readable by others becomes private when it is loaded', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, '{"hue":{"ip":"10.0.0.2","username":"abc"}}\n');
  fs.chmodSync(file, 0o644);

  assert.deepEqual(new ConfigStore(dir).get('hue'), { ip: '10.0.0.2', username: 'abc' });

  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('ConfigStore: delete removes a key for good', (t) => {
  const dir = tempDir(t);
  const store = new ConfigStore(dir);
  store.set('hue', { ip: '10.0.0.2' });
  store.delete('hue');
  assert.equal(store.get('hue'), undefined);
  assert.equal(new ConfigStore(dir).get('hue'), undefined);
});

test('ConfigStore: a corrupt file is reported, not silently discarded', (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'config.json'), '{oops');
  assert.throws(() => new ConfigStore(dir), /Could not read .*config\.json/);
});
