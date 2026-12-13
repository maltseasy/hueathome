import { Cron } from 'croner';
import { fail } from './color.js';
import { switchedWithRoom } from './home.js';

/** Someone seen again sooner than this never left: the room is not switched on a second time. */
const VISIT_MS = 5 * 60_000;
const clock = () => new Date().toTimeString().slice(0, 5);
/** Whether the wall clock is between two "HH:MM" times, also across midnight. Without both it always is. */
const within = (from, to, at = clock()) =>
  !from || !to || (from <= to ? from <= at && at < to : at >= from || at < to);

/**
 * Runs what happens by itself: automations at a wall time on some days or once, and rooms that follow the
 * presence sensor in them.
 */
export function createAutomations({ home, log }) {
  const { data } = home;
  const jobs = new Map(); // automation id -> its croner job
  const waiting = new Map(); // sensor id -> the countdown to switching its room off
  const occupied = new Map(); // sensor id -> what it last reported
  const left = new Map(); // sensor id -> when it last began to see no one
  const lit = new Map(); // sensor id -> whether it last switched its room on or off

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
  /** The room's presence sensor: one that sees people, not one that only measures (the air, say). */
  const sensorIn = (room) =>
    room?.deviceIds.find((id) =>
      data.devices.some((device) => device.id === id && device.capabilities.occupied),
    );

  /** Whether the sensor is there to be asked: what a silent one saw last is old news. */
  const answers = (sensor) => home.snapshot().devices.some((d) => d.id === sensor && d.reachable);

  function turn(sensor, on) {
    const room = roomOf(sensor);
    if (!room?.presence) return;
    lit.set(sensor, on);
    log.info({ room: room.name, on }, 'Presence switched a room');
    home
      .act([{ group: room.id, set: { on } }], `presence in ${room.name}`)
      .catch((err) => log.error(err, 'Presence failed'));
  }

  /** Switches a sensor's room off once it has seen no one since `from` for as long as that room asks now: the
   *  time may have been changed, or the sensor moved, while it counted. */
  function countdown(sensor, from) {
    waiting.delete(sensor);
    const after = roomOf(sensor)?.presence?.offAfterMs;
    if (typeof after !== 'number') return;
    const remaining = from + after - Date.now();
    if (remaining > 0)
      waiting.set(
        sensor,
        setTimeout(() => countdown(sensor, from), remaining),
      );
    else if (answers(sensor)) turn(sensor, false);
  }

  /** A light on in a room whose sensor sees no one, and nothing counting down: switched on by hand, or on
   *  since before a start. The room goes off after its wait all the same, counted from now. */
  function unwatched(sensor) {
    const room = sensor && roomOf(sensor);
    if (!room?.presence || occupied.get(sensor) !== false || waiting.has(sensor) || !answers(sensor)) return;
    const on = home
      .snapshot()
      .devices.some((d) => room.deviceIds.includes(d.id) && switchedWithRoom(d) && d.reachable && d.state.on);
    if (on) countdown(sensor, Date.now());
  }

  /** Something changed. A sensor that sees someone, or no one any more, switches the room it is in. */
  function sensed({ type, id, value }) {
    // A room or light that was removed takes the automations that used it along.
    const uses = ({ actions }) => actions.some((action) => (action.device ?? action.group) === id);
    if (value === null && type !== 'automations')
      for (const automation of data.automations.filter(uses)) remove(automation.id);
    if (type === 'groups' && value) return unwatched(sensorIn(value)); // a room set to follow its sensor
    if (type !== 'devices' || !value) return;
    if (switchedWithRoom(value)) return value.state.on === true && unwatched(sensorIn(roomOf(id)));
    if (value.kind !== 'sensor') return;
    const now = value.reachable ? value.state.occupied : undefined;
    if (typeof now !== 'boolean') return;
    const before = occupied.get(id);
    occupied.set(id, now);
    if (before === undefined) return unwatched(id); // the first report after a start switches nothing on
    if (before === now) return unwatched(id); // also one that answers again after a silence
    clearTimeout(waiting.get(id));
    waiting.delete(id);
    if (!now) {
      left.set(id, Date.now());
      return countdown(id, Date.now());
    }
    const { on, from, to, darkBelowLx } = roomOf(id)?.presence ?? {};
    // A sensor loses and finds a person within one visit, and a light switched off by hand stays off for it.
    const sameVisit = lit.get(id) && Date.now() - (left.get(id) ?? 0) < VISIT_MS;
    if (!on || !within(from, to) || sameVisit) return;
    // A room that waits for the dark is left alone while its sensor says it is light enough. One that says
    // nothing of its light holds nothing back.
    const { illuminance } = value.state;
    if (typeof illuminance === 'number' && illuminance >= darkBelowLx)
      return log.info({ room: roomOf(id).name, illuminance }, 'Too light for presence to switch a room on');
    turn(id, true);
  }

  async function run(automation) {
    log.info({ automation: automation.name }, 'Running automation');
    await home
      .act(automation.actions, `automation "${automation.name}"`)
      .catch((err) => log.error(err, 'Automation failed'));
    if (!data.automations.includes(automation)) return; // deleted while its commands were on their way
    if (automation.when.at) return remove(automation.id); // a timer runs once, even one that failed
    automation.lastRunAt = new Date().toISOString();
    schedule(automation);
    home.emit('automations', automation.id, serve(automation));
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

  /** Schedules everything saved, and drops the timers that rang while the server was not running. */
  function start() {
    home.events.on('change', sensed);
    for (const automation of [...data.automations]) {
      if (automation.when.at && new Date(automation.when.at) <= Date.now()) remove(automation.id);
      else schedule(automation);
    }
  }

  function stop() {
    home.events.off('change', sensed);
    jobs.forEach((job) => job.stop());
    waiting.forEach(clearTimeout);
  }
  return { serve, save, remove, start, stop };
}
