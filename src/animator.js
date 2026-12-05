import { MAX_NATIVE_FADE_MS, keepPlace, nextFrame, planFade } from './animate.js';

export { MAX_NATIVE_FADE_MS };

/** How often the ticker looks for a light whose turn has come. */
export const TICK_MS = 100;
/** A fade that ended while its light was away still lands if it ended no longer ago than this. */
export const LATE_RUN_GRACE_MS = 15 * 60_000;
const ENDS_A_LOOP = ['color', 'kelvin', 'gradient', 'effect', 'loop'];
export const ANIMATOR = 'animator';
/** What runtime.activities keeps of an activity: its data, not where the ticker is with it. */
const STORED = ['type', 'colors', 'periodMs', 'phase', 'from', 'to', 'off', 'startAt', 'endAt'];

const loopOf = ({ colors, periodMs, phase }) => ({ colors, periodMs, phase });
const writable = (descriptor) => Boolean(descriptor) && descriptor.access !== 'r';

/**
 * Runs loops and long fades ("activities", at most one per device) on one ticker, spending no more
 * of each integration's commands than its driver allows, and only while its driver has nothing
 * waiting: a person's command is never queued behind a frame. Frames come from the clock alone.
 * Activities are kept in runtime.activities, written when one starts or ends, never per frame.
 */
export class Animator {
  #hub;
  #store;
  #clock;
  #log;
  #send = () => Promise.resolve();
  /** Device id -> {type: 'loop', colors, periodMs, phase} | {type: 'fade', from, to, startAt, endAt, off?}, plus nextAt and last. */
  #activities = new Map();
  /** Integration id -> clock time from which it may be sent the next frame. */
  #freeAt = new Map();
  #timer = null;

  /**
   * @param {object} deps
   * @param {import('./device-hub.js').DeviceHub} deps.hub
   * @param {import('./store.js').Store} deps.store
   * @param {import('./clock.js').systemClock} deps.clock
   * @param {import('./logger.js').Logger} deps.logger
   */
  constructor({ hub, store, clock, logger }) {
    this.#hub = hub;
    this.#store = store;
    this.#clock = clock;
    this.#log = logger;
    hub.on('reported', (id) => this.#reported(id));
  }

  /** @param {(deviceId: string, change: object) => Promise<unknown>} send how a frame reaches the engine */
  attach(send) {
    this.#send = send;
  }

  /** Takes up the activities stored before a restart: loops carry on in phase, fades by the late rule. */
  restore() {
    for (const [id, activity] of Object.entries(this.#store.runtime.activities ?? {})) {
      if (!this.#hub.device(id)) continue;
      this.#activities.set(id, { ...activity, nextAt: this.#clock.now() });
      if (activity.type === 'loop') this.#hub.setLoop(id, loopOf(activity));
      this.#reported(id);
    }
    this.#arm();
  }

  stop() {
    this.#clock.clearTimeout(this.#timer);
    this.#timer = null;
  }

  /**
   * The override rules and the start of activities, for one device about to be sent `change`.
   * @param {object} device as served, already known to be lit unless `change` names `on`
   * @param {import('./change.js').Change} change fitted to the device
   * @param {string} origin 'animator' for frames, which pass untouched
   * @param {{phase?: number}} [hint] where in a group's loop this device starts
   * @returns {import('./change.js').Change | null} what to send; null when nothing is left to send
   */
  claim(device, change, origin, { phase = 0 } = {}) {
    if (origin === ANIMATOR) return change;
    const now = this.#clock.now();
    const c = this.#restoreDimmed(device.id, { ...change });
    const current = this.#activities.get(device.id);
    const startsLoop = c.loop !== undefined && c.loop !== null && c.on !== false;
    const longFade = !startsLoop && (c.transitionMs ?? 0) > MAX_NATIVE_FADE_MS;
    if (current?.type === 'fade') this.#end(device.id, 'changed by hand');
    if (current?.type === 'loop' && (longFade || ENDS_A_LOOP.some((key) => key in c) || c.on === false)) {
      this.#end(device.id, 'changed by hand');
    }
    if (c.on === false) {
      for (const part of this.#hub.devices()) if (part.parent === device.id) this.#end(part.id, 'lamp off');
    }
    const loop = c.loop;
    delete c.loop;
    if (startsLoop) {
      const place = loop.phase ?? (current?.type === 'loop' ? keepPlace(current, loop.periodMs, now) : phase);
      const activity = { type: 'loop', colors: loop.colors, periodMs: loop.periodMs, phase: place };
      return this.#start(device, activity, c);
    }
    if (longFade) {
      const { fade, atOnce } = planFade(device, c, now);
      return fade ? this.#start(device, fade, atOnce) : atOnce;
    }
    return Object.keys(c).some((key) => key !== 'transitionMs') ? c : null;
  }

  /** Records a new activity and returns its first frame, with whatever goes at once. */
  #start(device, activity, atOnce) {
    this.#activities.set(device.id, { ...activity, nextAt: 0 });
    if (activity.type === 'loop') this.#hub.setLoop(device.id, loopOf(activity));
    this.#log.info(activity.type === 'loop' ? 'Started loop' : 'Started fade', {
      device: device.id,
      ...(activity.type === 'loop'
        ? { periodMs: activity.periodMs }
        : { ms: activity.endAt - activity.startAt }),
    });
    this.#persist();
    const now = this.#clock.now();
    const { change, step } = this.#frame(device, this.#activities.get(device.id), now);
    const state = this.#activities.get(device.id);
    state.nextAt = now + step;
    state.last = JSON.stringify({ ...change, transitionMs: undefined });
    this.#arm();
    const first = { ...atOnce, ...change };
    // The loop starts at once: only on and brightness may take the transition asked for, up to 10 s.
    if (change.transitionMs === undefined && atOnce.transitionMs !== undefined) {
      first.transitionMs = Math.min(atOnce.transitionMs, MAX_NATIVE_FADE_MS);
    }
    return first;
  }

  /** dimmedFrom: a light that faded out comes back at the brightness it had, once. */
  #restoreDimmed(id, c) {
    const dimmed = this.#store.runtime.dimmedFrom ?? {};
    if (!(id in dimmed)) return c;
    if (c.on === true && c.brightness === undefined) c.brightness = dimmed[id];
    if (c.brightness !== undefined) this.#setDimmed(id, undefined);
    return c;
  }

  #setDimmed(id, brightness) {
    const runtime = this.#store.runtime;
    const dimmedFrom = { ...runtime.dimmedFrom };
    if (brightness === undefined) delete dimmedFrom[id];
    else dimmedFrom[id] = brightness;
    this.#store.runtime = { ...runtime, dimmedFrom };
  }

  /**
   * A frame and how long until this device's next turn. The step is at least the spread that keeps
   * the driver within its budget; a lamp that fades is sent where it should be one step from now.
   */
  #frame(device, activity, now) {
    const pace = this.#hub.pacing(device.id);
    let spent = 0;
    for (const [id, other] of this.#activities) {
      if (this.#hub.pacing(id)?.integration === pace.integration) spent += other.cost ?? 1;
    }
    const spread = (1000 * spent) / pace.commandsPerSecond;
    const points = writable(device.capabilities.gradient) ? device.capabilities.gradient.max : 0;
    const { change, step } = nextFrame(activity, { now, spread, points, fades: pace.fades });
    activity.cost = pace.cost(change);
    return { change, step: Math.max(step, TICK_MS) };
  }

  #arm() {
    if (this.#timer !== null || this.#activities.size === 0) return;
    this.#timer = this.#clock.setTimeout(() => {
      this.#timer = null;
      try {
        this.#tick();
      } catch (err) {
        this.#log.error('Animating lights failed unexpectedly', { error: err?.stack ?? String(err) });
      } finally {
        this.#arm();
      }
    }, TICK_MS);
  }

  /** For each integration that is free and not busy, the most overdue lit, reachable light gets its frame. */
  #tick() {
    const now = this.#clock.now();
    const due = new Map();
    for (const [id, activity] of this.#activities) {
      const device = this.#hub.device(id);
      if (!device) {
        this.#end(id, 'device removed');
        continue;
      }
      if (!device.reachable || !this.#lit(device) || activity.nextAt > now) continue;
      if (activity.type === 'fade' && now - activity.endAt > LATE_RUN_GRACE_MS) {
        this.#end(id, 'ended too long ago');
        continue;
      }
      const pace = this.#hub.pacing(id);
      if (!pace) continue;
      const waiting = due.get(pace.integration);
      if (!waiting || activity.nextAt < waiting.activity.nextAt)
        due.set(pace.integration, { device, activity, pace });
    }
    for (const [integration, { device, activity, pace }] of due) {
      if ((this.#freeAt.get(integration) ?? 0) > now || pace.busy) continue;
      let change;
      let step = 0;
      const last = activity.type === 'fade' && now >= activity.endAt;
      if (last) {
        change = activity.off ? { on: false } : { ...activity.to };
        this.#end(device.id, 'finished');
        if (activity.off) this.#setDimmed(device.id, activity.from.brightness);
      } else ({ change, step } = this.#frame(device, activity, now));
      activity.nextAt = now + step;
      // What the light shows, whatever the time to get there: JSON leaves the undefined key out.
      const shown = JSON.stringify({ ...change, transitionMs: undefined });
      if (shown === activity.last && !(last && activity.off)) continue;
      activity.last = shown;
      this.#freeAt.set(integration, now + (pace.cost(change) * 1000) / pace.commandsPerSecond);
      this.#send(device.id, change).catch((err) =>
        this.#log.error('Sending a frame failed unexpectedly', {
          device: device.id,
          error: err?.stack ?? String(err),
        }),
      );
    }
  }

  /** A report that a light is off ends its activity (and its parts'); so does an effect started elsewhere. */
  #reported(id) {
    if (this.#activities.size === 0) return;
    for (const device of [this.#hub.device(id), ...this.#hub.devices().filter((d) => d.parent === id)]) {
      const activity = device && this.#activities.get(device.id);
      if (!activity || !device.reachable) continue;
      if (!this.#lit(device)) this.#end(device.id, 'switched off');
      else if (activity.type === 'loop' && device.state.effect && device.state.effect !== 'none') {
        this.#end(device.id, 'effect started');
      }
    }
  }

  #lit(device) {
    if (device.state.on !== true) return false;
    return !device.parent || this.#hub.device(device.parent)?.state.on === true;
  }

  #end(id, reason) {
    const activity = this.#activities.get(id);
    if (!activity) return;
    this.#activities.delete(id);
    if (activity.type === 'loop') this.#hub.setLoop(id, null);
    this.#log.info(activity.type === 'loop' ? 'Stopped loop' : 'Stopped fade', { device: id, reason });
    this.#persist();
  }

  #persist() {
    const activities = {};
    for (const [id, activity] of this.#activities) {
      activities[id] = Object.fromEntries(
        STORED.filter((key) => key in activity).map((key) => [key, activity[key]]),
      );
    }
    this.#store.runtime = { ...this.#store.runtime, activities };
  }
}
