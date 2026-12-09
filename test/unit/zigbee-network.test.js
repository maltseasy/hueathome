import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { zigbeeNode } from '../../src/drivers/zigbee/node-version.js';
import { networkFiles, networkIdentity, protectNetwork } from '../../src/drivers/zigbee/zigbee-network.js';
import { JsonFile } from '../../src/json-file.js';
import { FakeClock } from '../support/fake-clock.js';

let dir;
let folder;
const settings = () => new JsonFile({ file: path.join(dir, 'config.json'), clock: new FakeClock() });
const mode = (file) => fs.statSync(file).mode & 0o777;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-test-'));
  folder = path.join(dir, 'zigbee');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test('the network’s identity is made once and saved before it is used', () => {
  const made = networkIdentity({ settings: settings(), folder });
  assert.ok(made.panID > 0 && made.panID < 0xffff);
  assert.deepEqual([made.extendedPanID.length, made.networkKey.length, made.channelList], [8, 16, [20]]);
  assert.deepEqual(networkIdentity({ settings: settings(), folder }), made, 'read back from the file');
  assert.equal(mode(path.join(dir, 'config.json')), 0o600);
});

test('a damaged identity is refused without showing its key, and none is made over a network’s files', () => {
  const damaged = settings();
  damaged.set('zigbee', { panID: 1, extendedPanID: [1], networkKey: [222, 111], channelList: [20] });
  assert.throws(
    () => networkIdentity({ settings: damaged, folder }),
    (err) => /damaged/.test(err.message) && !/222/.test(err.message),
  );
  fs.mkdirSync(folder);
  fs.writeFileSync(networkFiles(folder).database, '');
  const empty = new JsonFile({ file: path.join(dir, 'other.json'), clock: new FakeClock() });
  assert.throws(() => networkIdentity({ settings: empty, folder }), /Put back "zigbee" in config.json/);
  assert.equal(empty.get('zigbee'), undefined);
});

test('the folder is private, and the last five different versions of the files are kept', () => {
  assert.deepEqual(protectNetwork(folder, 0), { existed: false, copy: null });
  assert.equal(mode(folder), 0o700);
  const { database, backup } = networkFiles(folder);
  fs.writeFileSync(backup, 'key');
  for (let n = 1; n <= 7; n++) {
    fs.writeFileSync(database, `version ${n}`);
    const { existed, copy } = protectNetwork(folder, n * 1000);
    assert.equal(existed, true);
    assert.equal(fs.readFileSync(path.join(dir, copy, 'database.db'), 'utf8'), `version ${n}`);
    // Trying an absent stick over and over copies nothing new.
    assert.equal(protectNetwork(folder, n * 1000 + 500).copy, copy);
  }
  const copies = fs.readdirSync(path.join(folder, 'copies')).sort();
  const held = copies.map((name) =>
    fs.readFileSync(path.join(folder, 'copies', name, 'database.db'), 'utf8'),
  );
  assert.deepEqual(
    held,
    [3, 4, 5, 6, 7].map((n) => `version ${n}`),
  );
  assert.equal(
    fs.readFileSync(path.join(folder, 'copies', copies[0], 'coordinator_backup.json'), 'utf8'),
    'key',
  );
});

test('which Node versions suit the Zigbee stack', () => {
  const verdicts = { '22.4.0': 'listed', '24.23.0': 'listed', '26.2.1': 'listed', '26.3.0': 'unlisted' };
  Object.assign(verdicts, {
    '26.4.0': 'broken',
    '26.12.9': 'broken',
    '26.13.0': 'unlisted',
    '27.0.0': 'unlisted',
  });
  for (const [version, verdict] of Object.entries(verdicts))
    assert.equal(zigbeeNode(version), verdict, version);
});
