import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { JsonFile } from '../../src/json-file.js';
import { FakeClock } from '../support/fake-clock.js';

/** How long changes are gathered before one write. */
const COALESCE_MS = 250;

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const open = (file, clock = new FakeClock()) => new JsonFile({ file, clock });
const mode = (file) => fs.statSync(file).mode & 0o777;

test('values survive a reload, in a folder made for them, and the file is private', (t) => {
  const file = path.join(tempDir(t), 'nested', 'config.json');
  const clock = new FakeClock();
  const store = open(file, clock);
  assert.equal(store.get('hue'), undefined);
  store.set('hue', { ip: '10.0.0.2', username: 'abc' });
  clock.advance(COALESCE_MS);

  assert.deepEqual(open(file).get('hue'), { ip: '10.0.0.2', username: 'abc' });
  assert.equal(mode(file), 0o600);
});

test('changes close together become one write, after a quarter of a second', (t) => {
  const file = path.join(tempDir(t), 'home.json');
  const clock = new FakeClock();
  const store = open(file, clock);
  store.set('a', 1);
  clock.advance(COALESCE_MS - 1);
  store.set('b', 2);
  assert.equal(fs.existsSync(file), false, 'nothing written yet');
  clock.advance(1);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { a: 1, b: 2 });
  assert.equal(clock.pending, 0);
});

test('flush writes at once, and leaves no temporary file behind', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'home.json');
  const store = open(file);
  store.set('a', 1);
  store.flush();
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { a: 1 });
  assert.deepEqual(fs.readdirSync(dir), ['home.json']);
  store.flush();
});

test('a file that was readable by others becomes private when it is loaded and when it is saved', (t) => {
  const file = path.join(tempDir(t), 'config.json');
  fs.writeFileSync(file, '{"hue":{"ip":"10.0.0.2","username":"abc"}}\n');
  fs.chmodSync(file, 0o644);

  const store = open(file);
  assert.deepEqual(store.get('hue'), { ip: '10.0.0.2', username: 'abc' });
  assert.equal(mode(file), 0o600);
  store.set('hue', {});
  store.flush();
  assert.equal(mode(file), 0o600);
});

test('a file read at start is copied beside it, privately, as the one to restore', (t) => {
  const file = path.join(tempDir(t), 'home.json');
  fs.writeFileSync(file, '{"a":1}\n');
  const store = open(file);
  store.set('a', 2);
  store.flush();
  assert.deepEqual(JSON.parse(fs.readFileSync(`${file}.bak`, 'utf8')), { a: 1 });
  assert.equal(mode(`${file}.bak`), 0o600);
});

test('delete removes a key for good', (t) => {
  const file = path.join(tempDir(t), 'config.json');
  const store = open(file);
  store.set('hue', { ip: '10.0.0.2' });
  store.delete('hue');
  store.flush();
  assert.equal(store.get('hue'), undefined);
  assert.equal(open(file).get('hue'), undefined);
});

test('a damaged file stops the start, is never overwritten, and the message says how to restore it', (t) => {
  const file = path.join(tempDir(t), 'home.json');
  fs.writeFileSync(file, '{oops');
  assert.throws(
    () => open(file),
    (err) => err.message.includes(`${file} is damaged`) && err.message.includes(`cp "${file}.bak" "${file}"`),
  );
  assert.equal(fs.readFileSync(file, 'utf8'), '{oops');
});
