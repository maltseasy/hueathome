import { parseHomePatch } from './documents.js';
import { sunToday } from './schedule.js';

/** Until a person sets one, the home is assumed to leave the house empty for three minutes. */
const DEFAULT_AWAY_DELAY_MS = 180_000;

const iso = (ms) => (ms === null ? null : new Date(ms).toISOString());

/**
 * The home document: the settings a person writes (location, time zone, away delay) with their
 * defaults, and what is worked out from them (today's sunrise and sunset) or reported about the
 * server (its version and Tailscale address).
 */
export class HomeSettings {
  #store;
  #clock;
  #log;
  #about;

  /**
   * @param {object} deps
   * @param {import('./store.js').Store} deps.store
   * @param {import('./clock.js').systemClock} deps.clock
   * @param {import('./logger.js').Logger} deps.logger
   * @param {{version: string, tailnetUrl: string | null, timeZone: string}} deps.about what home reports
   *   that is not stored, and the Mac's own time zone
   */
  constructor({ store, clock, logger, about }) {
    this.#store = store;
    this.#clock = clock;
    this.#log = logger;
    this.#about = about;
  }

  /** Where the home is and its time zone: what sun times and schedules are worked out from. */
  place() {
    const stored = this.#store.home;
    return {
      latitude: stored.latitude ?? null,
      longitude: stored.longitude ?? null,
      timeZone: stored.timeZone ?? this.#about.timeZone,
    };
  }

  get() {
    const place = this.place();
    const { sunrise, sunset } = sunToday(this.#clock.now(), place);
    return {
      ...place,
      awayDelayMs: this.#store.home.awayDelayMs ?? DEFAULT_AWAY_DELAY_MS,
      // Nothing reports presence yet.
      occupied: null,
      sunriseAt: iso(sunrise),
      sunsetAt: iso(sunset),
      tailnetUrl: this.#about.tailnetUrl,
      version: this.#about.version,
    };
  }

  update(input) {
    this.#store.home = parseHomePatch(this.#store.home, input);
    this.#log.info('Changed home settings', { fields: Object.keys(input).join(',') });
    return this.get();
  }
}
