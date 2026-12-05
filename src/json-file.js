import fs from 'node:fs';
import path from 'node:path';

/** Only its owner may read or write the file: config.json holds the key that controls the lights. */
const OWNER_ONLY = 0o600;
/** Changes that arrive together (a slider drag, a room import) become one write. */
const COALESCE_MS = 250;

/**
 * A JSON object kept on disk. Writes are coalesced, go to a temporary file that is synced and then
 * renamed over the old one, so a power cut leaves either the old file or the new one, never a
 * half-written or empty one. A file that cannot be parsed stops the server and is never overwritten.
 */
export class JsonFile {
  #file;
  #clock;
  #data = {};
  #timer = null;

  /**
   * @param {object} options
   * @param {string} options.file absolute path
   * @param {import('./clock.js').systemClock} options.clock
   */
  constructor({ file, clock }) {
    this.#file = file;
    this.#clock = clock;
    let raw;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return;
      throw new Error(`Could not read ${file}: ${err.message}`, { cause: err });
    }
    try {
      this.#data = JSON.parse(raw);
    } catch (err) {
      throw new Error(
        `${file} is damaged and was left as it is (${err.message}). ` +
          `If ${file}.bak exists, restore it with: cp "${file}.bak" "${file}"`,
        { cause: err },
      );
    }
    // A file copied in by hand keeps its own mode until the next save; make it private now.
    fs.chmodSync(file, OWNER_ONLY);
    fs.copyFileSync(file, `${file}.bak`);
    fs.chmodSync(`${file}.bak`, OWNER_ONLY);
  }

  get(key) {
    return this.#data[key];
  }

  set(key, value) {
    this.#data[key] = value;
    this.#schedule();
  }

  delete(key) {
    delete this.#data[key];
    this.#schedule();
  }

  /** Writes any change at once instead of after the coalescing wait. */
  flush() {
    if (this.#timer === null) return;
    this.#clock.clearTimeout(this.#timer);
    this.#timer = null;
    this.#write();
  }

  #schedule() {
    this.#timer ??= this.#clock.setTimeout(() => {
      this.#timer = null;
      this.#write();
    }, COALESCE_MS);
  }

  #write() {
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    const temporary = `${this.#file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(this.#data, null, 2)}\n`, {
      mode: OWNER_ONLY,
      flush: true,
    });
    // That mode only applies to a file the line above creates; a leftover keeps its own.
    fs.chmodSync(temporary, OWNER_ONLY);
    fs.renameSync(temporary, this.#file);
  }
}
