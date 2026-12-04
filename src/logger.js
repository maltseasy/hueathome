const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: Infinity };
/** What would break the one-line key=value format, or act on a terminal that shows the log. */
const NEEDS_QUOTING = /[\s"=\p{Cc}]/u;
/** JSON.stringify escapes control characters, except DEL and the ones after it (U+0080 to U+009F). */
const LEFT_RAW_BY_JSON = /[\u007f-\u009f]/g;

/**
 * Leveled, scoped logger that writes one line per event:
 *   2026-01-01T12:00:00.000Z INFO  [hue] Paired with bridge ip=192.168.1.20
 */
export class Logger {
  #level;
  #scope;
  #write;

  /**
   * @param {object} [options]
   * @param {keyof typeof LEVELS} [options.level] Lowest level that gets written.
   * @param {string} [options.scope] Short name of the part of the app that is logging.
   * @param {(line: string) => void} [options.write] Where lines go (stdout by default).
   */
  constructor({ level = 'info', scope = 'app', write = (line) => process.stdout.write(`${line}\n`) } = {}) {
    if (!Object.hasOwn(LEVELS, level)) {
      throw new Error(`Unknown log level "${level}". Use one of: ${Object.keys(LEVELS).join(', ')}`);
    }
    this.#level = level;
    this.#scope = scope;
    this.#write = write;
  }

  /** A logger with the same level and destination but a different scope. */
  child(scope) {
    return new Logger({ level: this.#level, scope, write: this.#write });
  }

  debug(message, fields) {
    this.#log('debug', message, fields);
  }

  info(message, fields) {
    this.#log('info', message, fields);
  }

  warn(message, fields) {
    this.#log('warn', message, fields);
  }

  error(message, fields) {
    this.#log('error', message, fields);
  }

  #log(level, message, fields = {}) {
    if (LEVELS[level] < LEVELS[this.#level]) return;
    const parts = [new Date().toISOString(), level.toUpperCase().padEnd(5), `[${this.#scope}]`, message];
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined) parts.push(`${key}=${formatValue(value)}`);
    }
    this.#write(parts.join(' '));
  }
}

function formatValue(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  if (!NEEDS_QUOTING.test(text)) return text;
  return JSON.stringify(text).replace(LEFT_RAW_BY_JSON, (char) => `\\u00${char.charCodeAt(0).toString(16)}`);
}
