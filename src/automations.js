import { Cron } from 'croner';
import * as SunCalc from 'suncalc';
import { fail } from './color.js';

const DAY_MS = 86_400_000;

/**
 * Runs automations: at a wall time on some days, at sunrise or sunset with an offset, once, or when a
 * presence sensor sees someone or has seen no one for a while.
 */
export function createAutomations({ home, log }) {
  const { data } = home;
  const jobs = new Map(); // automation id -> its croner job
  const waiting = new Map(); // automation id -> the timer of a sensor automation that is counting down
  const occupied = new Map(); // sensor id -> what it last reported

  /** The next sunrise or sunset, with the offset, on one of the automation's days. */
  function nextSun({ sun, offsetMs = 0, days }) {
    const { latitude, longitude, timeZone } = home.homeDoc();
    if (latitude === null || longitude === null) return null;
    for (let ahead = 0; ahead < 8; ahead++) {
      const times = SunCalc.getTimes(new Date(Date.now() + ahead * DAY_MS), latitude, longitude);
      const at = new Date(times[sun].getTime() + offsetMs);
      const day = at.toLocaleDateString('en-US', { weekday: 'short', timeZone }).toLowerCase();
      if (at > Date.now() && (!days?.length || days.includes(day))) return at;
    }
    return null;
  }

  function schedule(automation) {
    jobs.get(automation.id)?.stop();
    jobs.delete(automation.id);
    clearTimeout(waiting.get(automation.id));
    const { time, days, sun, at, sensor } = automation.when;
    if (!automation.enabled || sensor) return; // a sensor automation waits for its sensor, not for a time
    const [hour, minute] = (time ?? '').split(':').map(Number);
    const due = sun
      ? nextSun(automation.when)
      : at
        ? new Date(at)
        : `${minute} ${hour} * * ${days?.join(',') || '*'}`;
    if (!due || (due instanceof Date && due <= Date.now())) return;
    const options = {
      timezone: home.homeDoc().timeZone,
      catch: (err) => log.error(err, 'Automation failed'),
    };
    jobs.set(automation.id, new Cron(due, options, () => run(automation)));
  }

  /** A sensor changed: its automations for the new reading start counting, the others are called off. */
  function sensed({ type, id, value }) {
    const now = value?.reachable ? value.state.occupied : undefined;
    if (type !== 'devices' || typeof now !== 'boolean') return;
    const before = occupied.get(id);
    occupied.set(id, now);
    if (before === undefined || before === now) return; // the first report after a start switches nothing
    for (const automation of data.automations.filter((each) => each.when.sensor === id)) {
      clearTimeout(waiting.get(automation.id));
      if (!automation.enabled || automation.when.occupied !== now) continue;
      const ring = () => run(automation).catch((err) => log.error(err, 'Automation failed'));
      waiting.set(automation.id, setTimeout(ring, automation.when.forMs ?? 0));
    }
  }

  async function run(automation) {
    log.info({ automation: automation.name }, 'Running automation');
    await home.act(automation.actions);
    if (automation.when.at) return remove(automation.id); // a timer runs once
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
    if (when?.sensor && !home.find('devices', when.sensor).capabilities.occupied)
      throw fail(400, 'bad_request', 'That device is not a presence sensor.');
    Object.assign(automation, patch);
    // A timer is stored as the instant it rings at.
    if (when) automation.when = when.inMs ? { at: new Date(Date.now() + when.inMs).toISOString() } : when;
    if (!id) data.automations.push(automation);
    schedule(automation);
    home.emit('automations', automation.id, serve(automation));
    home.save();
    return serve(automation);
  }

  function remove(id) {
    jobs.get(id)?.stop();
    jobs.delete(id);
    clearTimeout(waiting.get(id));
    home.drop('automations', id);
  }

  /** (Re)schedules everything: at startup, and when the home's place or time zone changes. */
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
