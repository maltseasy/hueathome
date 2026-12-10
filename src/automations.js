import { Cron } from 'croner';
import { fail } from './color.js';

/**
 * Runs automations: at a wall time on some days, once, or when a presence sensor sees someone or has seen
 * no one for a while.
 */
export function createAutomations({ home, log }) {
  const { data } = home;
  const jobs = new Map(); // automation id -> its croner job
  const waiting = new Map(); // automation id -> the timer of a sensor automation that is counting down
  const occupied = new Map(); // sensor id -> what it last reported
  const acted = new Map(); // sensor id -> the reading its automations last ran for

  function schedule(automation) {
    jobs.get(automation.id)?.stop();
    jobs.delete(automation.id);
    clearTimeout(waiting.get(automation.id));
    const { time, days, at, sensor } = automation.when;
    // A sensor automation waits for its sensor, not for a time; one saved for sunrise or sunset no longer runs.
    if (!automation.enabled || sensor || !(time || at)) return;
    const [hour, minute] = (time ?? '').split(':').map(Number);
    const due = at ? new Date(at) : `${minute} ${hour} * * ${days?.join(',') || '*'}`;
    if (due instanceof Date && due <= Date.now()) return;
    const options = { catch: (err) => log.error(err, 'Automation failed') };
    jobs.set(automation.id, new Cron(due, options, () => run(automation)));
  }

  /** Something changed. A sensor: its automations for the new reading start counting, the others are called off. */
  function sensed({ type, id, value }) {
    // A room, light or sensor that was removed takes the automations that used it along.
    const uses = ({ when, actions }) =>
      when.sensor === id || actions.some((action) => (action.device ?? action.group) === id);
    if (value === null && type !== 'automations')
      for (const automation of data.automations.filter(uses)) remove(automation.id);
    const now = value?.reachable ? value.state.occupied : undefined;
    if (type !== 'devices' || typeof now !== 'boolean') return;
    const before = occupied.get(id);
    occupied.set(id, now);
    if (before === undefined || before === now) return; // the first report after a start switches nothing
    const mine = data.automations.filter((each) => each.when.sensor === id);
    // A sensor loses and finds a person within one visit. What ran for a reading does not run again until
    // something has run for the other one, when there is anything for the other one.
    const again = acted.get(id) === now && mine.some((each) => each.enabled && each.when.occupied !== now);
    for (const automation of mine) {
      clearTimeout(waiting.get(automation.id));
      if (!automation.enabled || automation.when.occupied !== now || again) continue;
      const ring = () => {
        acted.set(id, now);
        return run(automation).catch((err) => log.error(err, 'Automation failed'));
      };
      waiting.set(automation.id, setTimeout(ring, automation.when.forMs ?? 0));
    }
  }

  async function run(automation) {
    log.info({ automation: automation.name }, 'Running automation');
    await home.act(automation.actions).catch((err) => log.error(err, 'Automation failed'));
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
