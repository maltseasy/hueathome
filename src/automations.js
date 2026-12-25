import { Cron } from 'croner';
import { fail } from './color.js';
import { switchedWithRoom } from './home.js';

/** Someone seen again sooner than this, or than the room's wait, never left: the room is not switched on again. */
const VISIT_MS = 5 * 60_000;
/** How long a room found lit and empty is left, at least, while one of its sensors has yet to say what it sees. */
const UNHEARD_MS = 3000;
/** A light level not sent anew since a light in the room went off may still be that light's, for this long. */
const STALE_MS = 5 * 60_000;
/** A light gone quiet while on may still be on for this long; after that it most likely has no power. */
const AWAY_MS = 5 * 60_000;
/** A switch-off that came due while the server was not running is still done, unless this much later. */
const LATE_MS = 60 * 60_000;
/** A report that the owner left home or came back, arriving this much after it happened, runs nothing. */
const REPORT_LATE_MS = 10 * 60_000;
/** How long a "left home" stands before it switches anything. */
const LEFT_MS = 2 * 60_000;
/** A knob says a turn as a press for each click. Those for an automation that moves the brightness, coming
 *  within this of its last run, are run together at the end of it, by as many times as much: a turn tells the
 *  lights a few times, not thirty. */
const TURN_MS = 250;
/** A turn that says how far it went, in percent of the whole way, counts as so many clicks of this much: a
 *  twentieth, which is a click of the knobs that say it. One that does not say counts as one. */
const CLICK = 5;
/** A timer that does nothing but switch one thing off: what "Switch off in" makes. */
const offTimer = ({ enabled, when, actions: [step, ...more] }) =>
  enabled && Boolean(when.at) && !more.length && step?.set.on === false;
const clock = () => new Date().toTimeString().slice(0, 5);
/** Whether the wall clock is between two "HH:MM" times, also across midnight. Without both it always is. */
const within = (from, to, at = clock()) =>
  !from || !to || (from <= to ? from <= at && at < to : at >= from || at < to);

/**
 * Runs what happens by itself: automations at a wall time on some days or once, when the owner leaves home or
 * comes back (their phone says so), or when a button is pressed, and rooms that follow the presence sensor in
 * them.
 */
export function createAutomations({ home, scenes, collections, log, leftMs = LEFT_MS }) {
  const { data } = home;
  const jobs = new Map(); // automation id -> its croner job
  const waiting = new Map(); // room id -> {timer, from, due}: the countdown to switching it off
  const occupied = new Map(); // sensor id -> what it last reported
  const left = new Map(); // room id -> when its sensors last began to see no one
  const lit = new Map(); // room id -> whether its sensors last switched it on or off
  const shining = new Set(); // lights that answer and are on, as last heard
  const away = new Map(); // light id -> when it stopped answering while it was on
  const levels = new Map(); // sensor id -> the light level it last sent
  const dimmed = new Map(); // sensor id -> when a light in its room went off, until it sends a new level
  const missed = new Map(); // device id -> the switch-off that came due while the server was not running
  let telling = false; // the change being heard only says when a room will be switched off: nothing was seen
  const turns = new Map(); // automation id -> {clicks, timer}: the clicks of a turn that have not run yet
  let leaving = null; // the timer of a "left home" that has not yet run what waits for it

  function schedule(automation) {
    jobs.get(automation.id)?.stop();
    jobs.delete(automation.id);
    const { time, days, at } = automation.when;
    // One saved for sunrise, sunset or a sensor, which the server no longer does, never runs.
    if (!automation.enabled || !(time || at)) return;
    const [hour, minute] = (time ?? '').split(':').map(Number);
    const due = at ? new Date(at) : `${minute} ${hour} * * ${days?.join(',') || '*'}`;
    if (due instanceof Date && due <= Date.now()) return;
    const options = { catch: (err) => log.error(err, 'Automation failed') };
    jobs.set(automation.id, new Cron(due, options, () => run(automation)));
  }

  const roomOf = (device) => data.groups.find((group) => group.deviceIds.includes(device));
  /** A room's presence sensors: those that see people, not ones that only measure (the air, say). */
  const sensorsIn = (room) =>
    data.devices.filter((device) => device.capabilities.occupied && room?.deviceIds.includes(device.id));
  /** Those of them that are there to be asked, as they are now: what a silent one saw last is old news. */
  const watching = (room) => {
    const ids = sensorsIn(room).map((sensor) => sensor.id);
    return home.snapshot().devices.filter((device) => device.reachable && ids.includes(device.id));
  };
  /** Whether someone is in a room: any of its sensors sees one. Undefined where none of them says. */
  const someone = (room) => {
    const said = watching(room).flatMap(({ id }) => (occupied.has(id) ? [occupied.get(id)] : []));
    return said.length ? said.includes(true) : undefined;
  };

  /** What a step switches, as `home.act` takes it: a device, or the lights of a room, of all or of a scene
   *  collection. */
  const targets = ({ device, group, collection }) => {
    if (device) return [device];
    if (collection) return collections.reach(collection);
    const known = group === 'all' || data.groups.some((each) => each.id === group);
    return known ? home.members(group).map((each) => each.id) : [];
  };

  /** A light in a room is going or has gone dark: what the room's sensors last read may be of it. */
  const dim = (room) => sensorsIn(room).forEach(({ id }) => dimmed.set(id, Date.now()));

  function turn(room, on) {
    if (!room.presence) return;
    lit.set(room.id, on);
    // From the moment it is told to: someone may wave at it before every light has answered.
    if (!on) dim(room);
    log.info({ room: room.name, on }, 'Presence switched a room');
    home
      .act([{ group: room.id, set: { on } }], `presence in ${room.name}`)
      .catch((err) => log.error(err, 'Presence failed'));
  }

  /** Says on every sensor that sees people when its room will be switched off: when the timer rings, or later
   *  where the wait has been made longer since; null while nothing counts down there, or it is in no room. */
  function tell() {
    // Once the change that led here has reached everyone: the event stream would else end on the older word.
    queueMicrotask(() => {
      telling = true; // heard as a report of the sensor, it would start a count while the lights still go off
      for (const { id } of data.devices.filter((device) => device.capabilities.occupied)) {
        const room = roomOf(id);
        const { from, due } = waiting.get(room?.id) ?? {};
        const after = room?.presence?.offAfterMs;
        home.countsDown(id, due && typeof after === 'number' ? Math.max(due, from + after) : null);
      }
      telling = false;
    });
  }

  /** Switches a room off once its sensors have seen no one since `from` for as long as it asks now: the time
   *  may have been changed, or a sensor moved, while it counted. A room already dark is left alone: a hand
   *  that put it out keeps it out for the rest of the visit. */
  function countdown(id, from) {
    clearTimeout(waiting.get(id)?.timer);
    waiting.delete(id);
    const room = data.groups.find((each) => each.id === id);
    const after = room?.presence?.offAfterMs;
    if (typeof after === 'number') {
      const remaining = from + after - Date.now();
      if (remaining > 0) {
        const timer = setTimeout(() => countdown(id, from), remaining);
        waiting.set(id, { timer, from, due: from + after });
        // A door's room that was lit as it opened is put out as it closes, also where its light never said
        // that it came on.
      } else if (
        someone(room) === false &&
        (room.deviceIds.some((each) => shining.has(each)) || (byDoor(room) && lit.get(room.id)))
      )
        turn(room, false);
    }
    tell();
  }

  /** Whether only doors watch a room: one that closes ends the visit there, where a person lost to a motion
   *  sensor may still be in the room. */
  const byDoor = (room) => sensorsIn(room).every((sensor) => sensor.capabilities.occupied.door);

  /** Someone is in the room: nothing counts down there. */
  function stay(room) {
    if (!waiting.has(room.id)) return;
    clearTimeout(waiting.get(room.id).timer);
    waiting.delete(room.id);
    tell();
  }

  /** A light on in a room whose sensors see no one, and nothing counting down: switched on by hand, or on
   *  since before a start. The room goes off after its wait all the same, counted from now; but no sooner
   *  than a moment from now while one of its sensors has yet to speak, as after a start, when each says what
   *  it sees one after another: the one still to come may see someone. */
  function unwatched(room) {
    if (!room?.presence || someone(room) !== false || waiting.has(room.id)) return;
    const on = home
      .snapshot()
      .devices.some((d) => room.deviceIds.includes(d.id) && switchedWithRoom(d) && d.reachable && d.state.on);
    const unheard = watching(room).some(({ id }) => !occupied.has(id));
    const least = unheard ? Math.max(0, UNHEARD_MS - (room.presence.offAfterMs ?? 0)) : 0;
    if (on) countdown(room.id, Date.now() + least);
  }

  /** A light has been switched off, or is back and off after it went away on. A timer that was to switch it
   *  off, or its room or all lights once the last of them is off, has nothing left to do: it was for what was
   *  on then, not what is switched on next. One that went away on counts as on, but only for a while. */
  function spend(light) {
    const lately = Date.now() - AWAY_MS;
    const on = (id) => shining.has(id) || away.get(id) > lately;
    for (const timer of data.automations.filter(offTimer)) {
      const lights = targets(timer.actions[0]);
      if (!lights.includes(light) || lights.some(on)) continue;
      if (jobs.get(timer.id)?.isBusy()) continue; // the one that is ringing: it goes when it is done
      log.info({ automation: timer.name }, 'Dropped a timer whose lights are off');
      remove(timer.id);
    }
  }

  /** A light went on or off, or stopped or started answering. */
  function switched({ id, reachable, state }) {
    const room = roomOf(id);
    const was = shining.delete(id);
    const back = reachable && away.delete(id);
    if (reachable && state.on === true) shining.add(id);
    else if (was) dim(room);
    if (was && !reachable) away.set(id, Date.now()); // one that is away is not off: it may still be on
    if (reachable && state.on === false && (was || back)) spend(id);
    if (state.on === true) unwatched(room);
  }

  /** Does a missed switch-off to a device as it first says whether it is on, unless that is too late. */
  function catchUp({ id, reachable, state }) {
    const due = missed.get(id);
    if (!due || !reachable || typeof state.on !== 'boolean') return;
    missed.delete(id);
    if (state.on && Date.now() < due.until)
      home
        .act([{ device: id, set: { on: false } }], `automation "${due.name}"`)
        .catch((err) => log.error(err, 'Automation failed'));
  }

  /** Something changed. A sensor that sees someone switches the room it is in on, and the room goes off once
   *  none of its sensors has seen anyone for its wait: two in a room cover it together. */
  function sensed({ type, id, value }) {
    if (telling) return;
    // A room, light, scene or scene collection that was removed takes the automations that used it along,
    // and a button its presses'.
    const names = (action) => [action.device ?? action.group ?? action.collection, action.scene, action.keep];
    const uses = ({ when, actions }) =>
      when.button === id || actions.some((action) => names(action).includes(id));
    if (id && value === null && type !== 'automations')
      for (const automation of data.automations.filter(uses)) remove(automation.id);
    if (type === 'groups') {
      const room = data.groups.find((each) => each.id === id);
      if (room && someone(room)) stay(room); // a sensor that sees someone was put in it
      tell(); // a wait may have changed, a room gone, or a sensor moved
      return unwatched(room); // a room set to follow its sensors
    }
    if (type !== 'devices' || !value) return;
    catchUp(value);
    if (switchedWithRoom(value)) return switched(value);
    if (value.kind !== 'sensor') return;
    const { illuminance } = value.state;
    // A level it had not sent before is of the room as it is now.
    if (typeof illuminance === 'number' && illuminance !== levels.get(id)) {
      levels.set(id, illuminance);
      dimmed.delete(id);
    }
    if (!value.capabilities.occupied) return;
    const room = roomOf(id);
    const first = !occupied.has(id); // what a sensor says first, as after a start, switches nothing on
    const before = someone(room);
    if (value.reachable && typeof value.state.occupied === 'boolean') occupied.set(id, value.state.occupied);
    const now = someone(room);
    if (typeof now !== 'boolean') return;
    if (now) stay(room);
    if (first || before === now) return unwatched(room); // also one that answers again, or no longer does
    if (!now) {
      left.set(room.id, Date.now());
      return countdown(room.id, Date.now());
    }
    const { on, from, to, darkBelowLx, offAfterMs } = room.presence ?? {};
    // Sensors lose and find a person within one visit, and a light switched off by hand stays off for it.
    // A door that closed ended the visit: its next opening switches the room on again, also one a hand had put
    // out or that never came on.
    const sameVisit =
      !byDoor(room) &&
      lit.get(room.id) &&
      Date.now() - (left.get(room.id) ?? 0) < Math.max(VISIT_MS, offAfterMs ?? 0);
    if (!on || !within(from, to) || sameVisit) return;
    // A room that waits for the dark is left alone while the sensor that saw them says it is light enough;
    // where that one reads no light (a motion sensor), the brightest another of the room's reads counts. One
    // that says nothing of its light holds nothing back, and nor does a level from before the room's lights
    // went off: Zigbee2MQTT sends the last one again with every report, and it may be those lights' own.
    const fresh = (sensor) => Date.now() - (dimmed.get(sensor.id) ?? 0) >= STALE_MS;
    const read = typeof illuminance === 'number' ? [value] : watching(room);
    const light = Math.max(
      ...read
        .filter(fresh)
        .flatMap(({ state }) => (typeof state.illuminance === 'number' ? [state.illuminance] : [])),
    );
    if (light >= (darkBelowLx ?? Infinity))
      return log.info({ room: room.name, illuminance: light }, 'Too light for presence to switch a room on');
    turn(room, true);
  }

  /** `times`: how many clicks of a turn this run is for. */
  async function run(automation, times = 1) {
    log.info({ automation: automation.name }, 'Running automation');
    const by = `automation "${automation.name}"`;
    // Its steps in order; one for a scene collection is the collections' to do, and one that asks for a
    // scene, or keeps the lights in one, the scenes'.
    const one = (step) => {
      if (step.collection) return collections.run(step, automation.when.button, by, times);
      if (step.keep) return scenes.keep(step.keep, by);
      if (step.scene) return step.scene === 'random' ? scenes.surprise(step, by) : scenes.play(step.scene);
      return home.act([step.dim ? { ...step, dim: step.dim * times } : step], by);
    };
    const steps = async () => {
      for (const step of automation.actions) await one(step);
    };
    await steps().catch((err) => log.error(err, 'Automation failed'));
    if (!data.automations.includes(automation)) return; // deleted while its commands were on their way
    if (automation.when.at) return remove(automation.id); // a timer runs once, even one that failed
    automation.lastRunAt = new Date().toISOString();
    schedule(automation);
    home.emit('automations', automation.id, serve(automation));
    home.save();
  }

  /**
   * The phone says its owner has left home or come back (`at`: when). Only a change runs the automations that
   * wait for it. The first report ever, one that says what the last said, and one that arrives long after it
   * happened only set where the owner is; one older than the last taken is left out altogether. So a report
   * the phone could not send until it was back in reach switches nothing, and the next one is a change again.
   * Leaving runs what waits for it only after `leftMs`: a phone at the edge of its fence leaves and is back,
   * and the arriving that follows within the wait takes the leaving back, with nothing switched off or on.
   */
  function located({ event, at }) {
    const now = Date.now();
    const when = Math.min(Date.parse(at), now); // a phone whose clock runs ahead does not hold up what follows
    const last = data.location;
    if (last && when <= Date.parse(last.at)) return { ran: 0, ignored: 'old' };
    data.location = { event, at: new Date(when).toISOString() };
    home.emit('home', undefined, home.snapshot().home);
    const back = event === 'arrive' && leaving !== null;
    if (back) leave(null);
    const late = now - when > REPORT_LATE_MS;
    const ignored = !last ? 'first' : last.event === event ? 'same' : late ? 'late' : back ? 'back' : null;
    const ran = ignored ? 0 : waitFor(event).length;
    log.info({ event, ignored, automations: ran }, 'The owner left home or came back');
    // Answered once they are started, or set to start: the phone has seconds.
    if (!ignored && event === 'arrive') waitFor(event).forEach(run);
    if (!ignored && event === 'leave') leave(when + leftMs);
    home.save();
    return { ran, ignored };
  }

  /** A button was pressed: what waits for that press of it runs, each time. `far`: how far, of a turn that says. */
  const pressed = ({ device, press, far }) =>
    data.automations
      .filter(({ enabled, when }) => enabled && when.button === device && when.press === press)
      .forEach((each) =>
        each.actions.some((step) => step.dim) ? click(each, far ? far / CLICK : 1) : run(each),
      );

  /** The clicks of a turn. The first run at once; those that come within TURN_MS of a run wait for its end. */
  function click(automation, times) {
    const turn = turns.get(automation.id);
    if (turn) return void (turn.clicks += times);
    const go = (clicks) => {
      turns.delete(automation.id);
      if (!clicks || !automation.enabled || !data.automations.includes(automation)) return;
      const next = { clicks: 0, timer: setTimeout(() => go(next.clicks), TURN_MS) };
      turns.set(automation.id, next);
      run(automation, clicks);
    };
    go(times);
  }

  /** The automations that wait for the owner to leave home or come back. */
  const waitFor = (event) => data.automations.filter((each) => each.enabled && each.when.location === event);

  /** Sets what waits for leaving home to run at `due` (null: not at all). The time is saved with the rest, so
   *  a restart within the wait keeps it. */
  function leave(due) {
    leaving = clearTimeout(leaving) ?? null;
    data.leaving = due && new Date(due).toISOString();
    if (!due) return;
    const go = () => {
      leave(null);
      home.save();
      waitFor('leave').forEach(run);
    };
    leaving = setTimeout(go, Math.max(0, due - Date.now()));
  }

  /** The app has forgotten its home: where the owner is, is not known, and the next report is a first one. */
  function unlocated() {
    leave(null);
    data.location = null;
    home.emit('home', undefined, home.snapshot().home);
    home.save();
  }

  const serve = (automation) => ({
    ...automation,
    nextRunAt: jobs.get(automation.id)?.nextRun()?.toISOString() ?? null,
  });

  function save(id, { when, ...patch }) {
    const automation = id
      ? home.find('automations', id)
      : { id: home.newId(), enabled: true, lastRunAt: null };
    // A timer is stored as the instant it rings at.
    const then = when?.inMs
      ? { at: new Date(Date.now() + when.inMs).toISOString() }
      : (when ?? automation.when);
    const presses = when?.button && home.find('devices', when.button).capabilities.press?.values;
    if (when?.button && !presses?.includes(when.press))
      throw fail(400, 'bad_request', 'That button has no such press.');
    for (const step of patch.actions ?? automation.actions ?? []) {
      if (step.collection) collections.check(step, then.button);
      else
        for (const saved of [step.scene, step.keep])
          if (saved && saved !== 'random') home.find('scenes', saved);
    }
    // One whose time has passed would never ring: switching it off is all there is still to do with it.
    if (then.at && Date.parse(then.at) <= Date.now() && patch.enabled !== false)
      throw fail(409, 'conflict', 'That timer’s time has passed. Set a new time.');
    Object.assign(automation, patch, { when: then });
    if (!id) data.automations.push(automation);
    schedule(automation);
    home.emit('automations', automation.id, serve(automation));
    home.save();
    return serve(automation);
  }

  function remove(id) {
    jobs.get(id)?.stop();
    jobs.delete(id);
    home.drop('automations', id);
  }

  /** Schedules everything saved, and drops the timers that rang while the server was not running: one that
   *  only switched something off, not long ago, is still done, as each of its lights first answers. So is
   *  what a leaving home switches off whose wait ended then; one still waiting runs at its time. */
  function start() {
    home.events.on('change', sensed);
    home.events.on('press', pressed);
    const due = Date.parse(data.leaving); // NaN: none
    leave(due > Date.now() ? due : null);
    // Not at once: until its lights first answer, no connection knows them.
    if (due <= Date.now() && Date.now() < due + REPORT_LATE_MS)
      for (const { name, actions } of waitFor('leave'))
        for (const step of actions.filter(({ set }) => set.on === false))
          for (const id of targets(step)) missed.set(id, { until: due + REPORT_LATE_MS, name });
    for (const automation of [...data.automations]) {
      const { at } = automation.when;
      if (!at || new Date(at) > Date.now()) {
        schedule(automation);
        continue;
      }
      const until = Date.parse(at) + LATE_MS;
      if (offTimer(automation) && Date.now() < until)
        for (const id of targets(automation.actions[0])) missed.set(id, { until, name: automation.name });
      remove(automation.id);
    }
  }

  function stop() {
    home.events.off('change', sensed);
    home.events.off('press', pressed);
    jobs.forEach((job) => job.stop());
    waiting.forEach(({ timer }) => clearTimeout(timer));
    turns.forEach(({ timer }) => clearTimeout(timer));
    clearTimeout(leaving);
  }
  return { serve, save, remove, start, stop, located, unlocated };
}
