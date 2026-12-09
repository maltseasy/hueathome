import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { UnreachableError } from '../../errors.js';

const STORE_KEY = 'zigbee';
/** Channel 20 keeps clear of Wi-Fi channels 1 and 6. */
const CHANNEL = 20;
const KEEP_COPIES = 5;

const isBytes = (value, length) =>
  Array.isArray(value) &&
  value.length === length &&
  value.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255);

const isIdentity = (value) =>
  Number.isInteger(value?.panID) &&
  value.panID > 0 &&
  value.panID < 0xffff &&
  isBytes(value.extendedPanID, 8) &&
  isBytes(value.networkKey, 16) &&
  Array.isArray(value.channelList) &&
  value.channelList.every((channel) => Number.isInteger(channel) && channel >= 11 && channel <= 26) &&
  value.channelList.length > 0;

/** The files of the network in data/zigbee. */
export const networkFiles = (folder) => ({
  database: path.join(folder, 'database.db'),
  databaseBackup: path.join(folder, 'database.db.backup'),
  backup: path.join(folder, 'coordinator_backup.json'),
});

/**
 * The network's identity, made once and kept under "zigbee" in data/config.json. Every bulb joined
 * knows this key and no other, so it is never made anew while a network's files are there.
 * @param {{settings: import('../../json-file.js').JsonFile, folder: string}} where
 */
export function networkIdentity({ settings, folder }) {
  const saved = settings.get(STORE_KEY);
  if (saved !== undefined) {
    if (!isIdentity(saved)) {
      throw new UnreachableError('The Zigbee network saved under "zigbee" in config.json is damaged.');
    }
    const { panID, extendedPanID, networkKey, channelList } = saved;
    return { panID, extendedPanID, networkKey, channelList };
  }
  if (fs.existsSync(networkFiles(folder).database)) {
    throw new UnreachableError(
      'The data folder holds a Zigbee network, but config.json does not hold its key. Put back "zigbee" in config.json.',
    );
  }
  const identity = {
    panID: crypto.randomInt(1, 0xffff),
    extendedPanID: [...crypto.randomBytes(8)],
    networkKey: [...crypto.randomBytes(16)],
    channelList: [CHANNEL],
  };
  settings.set(STORE_KEY, identity);
  // Saved before the stick uses it: a key lost here would lose every bulb.
  settings.flush();
  return identity;
}

/**
 * Makes the folder ready for a start of the stick: private, because herdsman writes the key into it,
 * and with the files as they are now copied aside, the last KEEP_COPIES different ones.
 * @param {string} folder
 * @param {number} now clock time
 * @returns {{existed: boolean, copy: string | null}} whether there was a network, and where its copy is
 */
export function protectNetwork(folder, now) {
  fs.mkdirSync(folder, { recursive: true });
  fs.chmodSync(folder, 0o700);
  const { database, backup } = networkFiles(folder);
  const present = [database, backup].filter((file) => fs.existsSync(file));
  if (present.length === 0) return { existed: false, copy: null };

  const copies = path.join(folder, 'copies');
  fs.mkdirSync(copies, { recursive: true });
  const named = () => fs.readdirSync(copies).sort();
  const same = (dir, file) => {
    const copied = path.join(copies, dir, path.basename(file));
    return fs.existsSync(copied) && fs.readFileSync(copied).equals(fs.readFileSync(file));
  };
  let newest = named().at(-1);
  // A stick that is away is tried again and again: the same files must not push the older copies out.
  if (!newest || !present.every((file) => same(newest, file))) {
    newest = new Date(now).toISOString().replaceAll(':', '-');
    fs.mkdirSync(path.join(copies, newest), { recursive: true });
    for (const file of present) fs.copyFileSync(file, path.join(copies, newest, path.basename(file)));
    for (const old of named().slice(0, -KEEP_COPIES))
      fs.rmSync(path.join(copies, old), { recursive: true, force: true });
  }
  return { existed: fs.existsSync(database), copy: path.join('zigbee', 'copies', newest) };
}
