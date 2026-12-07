import { EventEmitter } from 'node:events';
import { LATE_RUN_GRACE_MS } from './animator.js';
import { failedGuard, nextFireTime, wallParts, zoneClock } from './schedule.js';

/** A timer moves the home to a safe state (lights off), so it still runs up to a day late. */
export const SAFE_RUN_GRACE_MS = 86_400_000;
/**
 * The longest the scheduler sleeps. A long timeout does not fire on time after the Mac sleeps
 * (and one over 24.8 days fires at once), so it wakes at least this often and looks again.
 */
export const MAX_WAIT_MS = 30_000;

/** A copy of a runtime map without one automation's entry. */
const without = (map = {}, id) => Object.fromEntries(Object.entries(map).filter(([key]) => key !== id));
const iso = (ms) => (ms === undefined || ms === null ? null : new Date(ms).toISOString());

/**
 * Runs automations at their time through the engine, on the injected clock. What it has done is
 * kept in runtime (`after`: the cursor each automation's next run is looked for after; `pending`:
 * a run waiting for a light; `lastRunAt`), and is written to disk before a run starts, so a run is
 * never repeated after a crash, and a restart or a sleep is a wake like any other: a run late by
 * up to LATE_RUN_GRACE_MS (a timer: SAFE_RUN_GRACE_MS) still happens, an older one is skipped.
 * Emits 'change' for an automation each time one of its due times is handled, and for `home` when
 * the local date changes (today's sunrise and sunset move on).
 */
export class Scheduler extends EventEmitter {
  #store;
  #engine;
  #hub;
  #clock;
  #log;
  #home;
  #timer = null;
  #started = false;
  #running = null;
  #again = false;
  /** Runs that found every light unreachable, until a light comes back. */
  #waiting = new Set();
  /** id -> {key, due}: nextFireTime is worked out again only when its inputs change. */
  #cache = new Map();
  #today = null;

  /**
   * @param {object} deps
   * @param {import('./store.js').Store} deps.store
   * @param {import('./engine.js').Engine} deps.engine
   * @param {import('./device-hub.js').DeviceHub} deps.hub tells when a light becomes reachable
   * @param {import('./clock.js').systemClock} deps.clock
   * @param {import('./logger.js').Logger} deps.logger
   * @param {() => {latitude: number|null, longitude: number|null, timeZone: string}} deps.home
   */
  constructor({ store, engine, hub, clock, logger, home }) {
    super();
    this.#store = store;
    this.#engine = engine;
    this.#hub = hub;
    this.#clock = clock;
    this.#log = logger;
    this.#home = home;
    store.on('change', ({ type, id }) => {
      if (type === 'automations') this.#saved(id);
      if (type === 'home' && this.#started) this.#wake();
    });
    hub.on('change', ({ type, id }) => {
      if (type === 'devices' && this.#waiting.size > 0 && this.#hub.device(id)?.reachable) {
        this.#waiting.clear();
        this.#wake();
      }
    });
  }

  /** Begins once the integrations have listed their lights, so a run due at start finds them. */
  start() {
    const { after = {}, pending = {} } = this.#store.runtime;
    for (const automation of this.#store.list('automations')) {
      const { id, when } = automation;
      // Recorded as run but never deleted: the process stopped during its run. It is not run again.
      if (when.at && after[id] >= Date.parse(when.at) && !(id in pending)) {
        this.#log.info('Deleted a timer that ran before a restart', { automation: id });
        this.#store.remove('automations', id);
      }
    }
    this.#started = true;
    return this.#wake();
  }

  stop() {
    this.#started = false;
    this.#clock.clearTimeout(this.#timer);
    this.#timer = null;
  }

  /** An automation as clients see it: with when it last ran and when it runs next. */
  serve(automation) {
    const { lastRunAt = {} } = this.#store.runtime;
    const next = automation.enabled ? this.#due(automation) : null;
    return { ...automation, lastRunAt: iso(lastRunAt[automation.id]), nextRunAt: iso(next) };
  }

  /** Saving an automation starts it afresh: a 07:00 one made at 08:00 first runs tomorrow. */
  #saved(id) {
    this.#cache.delete(id);
    this.#waiting.delete(id);
    const exists = Boolean(this.#store.get('automations', id));
    const runtime = this.#store.runtime;
    this.#store.runtime = {
      ...runtime,
      after: exists ? { ...runtime.after, [id]: this.#clock.now() } : without(runtime.after, id),
      pending: without(runtime.pending, id),
      lastRunAt: exists ? runtime.lastRunAt : without(runtime.lastRunAt, id),
    };
    if (this.#started) this.#wake();
  }

  /** The run waiting for this automation, or its next time after the cursor; null if none. */
  #due(automation) {
    const { after = {}, pending = {} } = this.#store.runtime;
    if (automation.id in pending) return pending[automation.id];
    const home = this.#home();
    const cursor = after[automation.id] ?? this.#clock.now();
    const key = JSON.stringify([automation.when, cursor, home.latitude, home.longitude, home.timeZone]);
    const cached = this.#cache.get(automation.id);
    if (cached?.key === key) return cached.due;
    const due = nextFireTime(automation.when, cursor, home);
    this.#cache.set(automation.id, { key, due });
    return due;
  }

  /** Looks for due runs now; one pass at a time, and another straight after if asked meanwhile. */
  #wake() {
    if (this.#running) {
      this.#again = true;
      return this.#running;
    }
    this.#running = (async () => {
      do {
        this.#again = false;
        await this.#pass();
      } while (this.#again && this.#started);
    })().finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  async #pass() {
    this.#clock.clearTimeout(this.#timer);
    this.#timer = null;
    try {
      this.#newDay();
      const due = this.#store
        .list('automations')
        .filter((automation) => automation.enabled)
        .map((automation) => ({ automation, due: this.#due(automation) }))
        .filter(({ due }) => due !== null)
        .sort(
          (a, b) =>
            a.due - b.due ||
            (a.automation.when.time ?? '').localeCompare(b.automation.when.time ?? '') ||
            a.automation.id.localeCompare(b.automation.id),
        );
      for (const { automation } of due) {
        if (!this.#started) return;
        const current = this.#store.get('automations', automation.id);
        if (!current?.enabled || this.#waiting.has(current.id)) continue;
        const when = this.#due(current);
        if (when === null || when > this.#clock.now()) continue;
        await this.#handle(current, when);
      }
    } catch (err) {
      this.#log.error('Looking for due automations failed', { error: err?.stack ?? String(err) });
    } finally {
      this.#arm();
    }
  }

  /** One due time of one automation: skipped as too late, stopped by a guard, or run. */
  async #handle(automation, due) {
    const { id, name } = automation;
    const now = this.#clock.now();
    const wasWaiting = id in (this.#store.runtime.pending ?? {});
    const limit = automation.when.at ? SAFE_RUN_GRACE_MS : LATE_RUN_GRACE_MS;
    if (now - due > limit) {
      this.#log.info('Skipped a missed run', { automation: id, name, dueAt: iso(due) });
      this.#settle(id, Math.max(due, now - LATE_RUN_GRACE_MS));
      return this.#done(automation);
    }
    const guard = failedGuard(automation.onlyIf, now, this.#home());
    if (guard) {
      this.#log.info('Did not run: its condition was not met', { automation: id, name, guard });
      this.#settle(id, due);
      return this.#done(automation);
    }
    this.#settle(id, due);
    // On disk before it runs: a crash during the run cannot make it run twice.
    this.#store.flush();
    let results = [];
    try {
      results = await this.#engine.run(automation.actions, `automation:${id}`);
    } catch (err) {
      this.#log.error('An automation failed', { automation: id, error: err?.stack ?? String(err) });
    }
    if (results.length > 0 && results.every((result) => result.error?.code === 'device_unreachable')) {
      this.#record('pending', id, due);
      this.#waiting.add(id);
      if (!wasWaiting)
        this.#log.warn('An automation waits for its lights to be reachable', { automation: id, name });
      return this.emit('change', { type: 'automations', id });
    }
    this.#record('lastRunAt', id, now);
    this.#log.info(wasWaiting ? 'Ran an automation that waited for its lights' : 'Ran an automation', {
      automation: id,
      name,
      lateMs: now - due,
    });
    this.#done(automation);
  }

  /** Moves the cursor: the next run is looked for after `t`. */
  #settle(id, t) {
    const runtime = this.#store.runtime;
    this.#store.runtime = {
      ...runtime,
      after: { ...runtime.after, [id]: t },
      pending: without(runtime.pending, id),
    };
  }

  /** A timer has done its work and goes; anything else is sent again with its new times. */
  #done(automation) {
    if (automation.when.at) {
      this.#store.remove('automations', automation.id);
      return;
    }
    this.emit('change', { type: 'automations', id: automation.id });
  }

  #arm() {
    if (!this.#started) return;
    const now = this.#clock.now();
    let next = now + MAX_WAIT_MS;
    for (const automation of this.#store.list('automations')) {
      if (!automation.enabled || this.#waiting.has(automation.id)) continue;
      const due = this.#due(automation);
      if (due !== null) next = Math.min(next, due);
    }
    this.#timer = this.#clock.setTimeout(() => this.#wake(), Math.max(1, next - now));
  }

  /** Clients learn today's sunrise and sunset again when the home's date changes. */
  #newDay() {
    const { ymd } = wallParts(zoneClock(this.#home().timeZone).wallOf(this.#clock.now()));
    if (this.#today !== null && this.#today !== ymd) this.emit('change', { type: 'home' });
    this.#today = ymd;
  }

  #record(key, id, value) {
    const runtime = this.#store.runtime;
    this.#store.runtime = { ...runtime, [key]: { ...runtime[key], [id]: value } };
  }
}
