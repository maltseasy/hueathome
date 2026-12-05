import fs from 'node:fs';
import path from 'node:path';

/** Only its owner may read or write the file: it contains the key that controls the lights. */
const OWNER_ONLY = 0o600;

/** Small key-value store saved as JSON on disk. Holds pairing details per driver. */
export class ConfigStore {
  #file;
  #data = {};

  constructor(dataDir) {
    this.#file = path.join(dataDir, 'config.json');
    try {
      this.#data = JSON.parse(fs.readFileSync(this.#file, 'utf8'));
      // A file copied in by hand keeps its own mode until the next save; make it private now.
      fs.chmodSync(this.#file, OWNER_ONLY);
    } catch (err) {
      if (err.code !== 'ENOENT')
        throw new Error(`Could not read ${this.#file}: ${err.message}`, { cause: err });
    }
  }

  get(key) {
    return this.#data[key];
  }

  set(key, value) {
    this.#data[key] = value;
    this.#save();
  }

  delete(key) {
    delete this.#data[key];
    this.#save();
  }

  #save() {
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    fs.writeFileSync(this.#file, `${JSON.stringify(this.#data, null, 2)}\n`, { mode: OWNER_ONLY });
    // That mode only applies to a file the line above creates; one already there keeps its own.
    fs.chmodSync(this.#file, OWNER_ONLY);
  }
}
