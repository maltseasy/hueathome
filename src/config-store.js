import fs from 'node:fs';
import path from 'node:path';

/** Small key-value store saved as JSON on disk. Holds pairing details per driver. */
export class ConfigStore {
  #file;
  #data = {};

  constructor(dataDir) {
    this.#file = path.join(dataDir, 'config.json');
    try {
      this.#data = JSON.parse(fs.readFileSync(this.#file, 'utf8'));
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
    // Owner-only: the file contains the key that controls the lights.
    fs.writeFileSync(this.#file, `${JSON.stringify(this.#data, null, 2)}\n`, { mode: 0o600 });
  }
}
