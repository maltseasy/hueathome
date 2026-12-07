// Pure: an automation in plain words, and when it runs next, for its card.

const MINUTE = 60_000;
const DAY_ORDER = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DAY_NAMES = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Whites the editor offers, by name; a kelvin between them is named by its number. */
export const WHITES = [
  [2200, 'warm white'],
  [2700, 'soft white'],
  [4000, 'neutral white'],
  [6500, 'daylight'],
];

/** "30 min", "1 h", "1 h 30 min". */
export function duration(ms) {
  const minutes = Math.round(ms / MINUTE);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
}

/** "Every day", "Weekdays", "Weekends" or "Mon, Wed". */
export function describeDays(days) {
  if (!days || days.length === 7) return 'Every day';
  const set = DAY_ORDER.filter((day) => days.includes(day)).join(',');
  if (set === 'mon,tue,wed,thu,fri') return 'Weekdays';
  if (set === 'sat,sun') return 'Weekends';
  return DAY_ORDER.filter((day) => days.includes(day))
    .map((day) => DAY_NAMES[day])
    .join(', ');
}

/** "24 Dec" for a yearly "12-24", "24 Dec 2026" for "2026-12-24". */
function describeDate(text) {
  const parts = text.split('-').map(Number);
  const [year, month, day] = parts.length === 3 ? parts : [null, ...parts];
  return `${day} ${MONTHS[month - 1]}${year ? ` ${year}` : ''}`;
}

function describeWhen(when) {
  if (when.at !== undefined) return 'Timer';
  let text;
  if (when.time) {
    text = `${describeDays(when.days)} at ${when.time}`;
  } else {
    const offset = when.offsetMs ?? 0;
    const sun = `${offset === 0 ? 'at ' : `${duration(Math.abs(offset))} ${offset < 0 ? 'before' : 'after'} `}${when.sun}`;
    text = when.days ? `${describeDays(when.days)}, ${sun}` : sun[0].toUpperCase() + sun.slice(1);
  }
  if (when.from) {
    text += when.to
      ? `, ${describeDate(when.from)} to ${describeDate(when.to)}`
      : `, on ${describeDate(when.from)}`;
  }
  return text;
}

function describeGuards(onlyIf = {}) {
  const guards = [];
  if (onlyIf.dark === true) guards.push('if it is dark');
  if (onlyIf.dark === false) guards.push('if it is light');
  if (onlyIf.after && onlyIf.before) guards.push(`between ${onlyIf.after} and ${onlyIf.before}`);
  else if (onlyIf.after) guards.push(`after ${onlyIf.after}`);
  else if (onlyIf.before) guards.push(`before ${onlyIf.before}`);
  return guards.length ? ` ${guards.join(', ')}` : '';
}

export function whiteName(kelvin) {
  return WHITES.find(([value]) => value === kelvin)?.[1] ?? `${kelvin} K`;
}

/** The name of what an action is aimed at, from the snapshot. */
export function targetName(action, state) {
  if (action.group === 'all') return 'All lights';
  const list = action.group ? state.groups : state.devices;
  const target = (list ?? []).find((item) => item.id === (action.group ?? action.device));
  return target?.name ?? 'A light that is gone';
}

/** "Bedroom: off, 15 min fade", "Bedroom: scene Reading", "Desk lamp: brightness 100 %, daylight". */
export function describeAction(action, state) {
  if (action.scene) {
    const scene = (state.scenes ?? []).find((item) => item.id === action.scene);
    const where = scene ? targetName({ group: scene.groupId }, state) : 'A scene';
    const fade = action.transitionMs ? `, ${duration(action.transitionMs)} fade` : '';
    return `${where}: scene ${scene?.name ?? 'that is gone'}${fade}`;
  }
  const { on, brightness, kelvin, color, transitionMs, ...rest } = action.set;
  const words = [];
  if (on === false) words.push('off');
  if (on === true) words.push('on');
  if (brightness !== undefined) words.push(`brightness ${brightness} %`);
  if (kelvin !== undefined) words.push(whiteName(kelvin));
  if (color !== undefined) words.push(`colour ${color}`);
  for (const key of Object.keys(rest)) words.push(key);
  if (transitionMs) words.push(`${duration(transitionMs)} fade`);
  return `${targetName(action, state)}: ${words.join(', ')}`;
}

/** The card's sentence: "Weekdays at 06:30 · Bedroom: on, brightness 1 %, then Bedroom: …". */
export function describeAutomation(automation, state) {
  const actions = automation.actions.map((action) => describeAction(action, state)).join(', then ');
  return `${describeWhen(automation.when)}${describeGuards(automation.onlyIf)} · ${actions}`;
}

/** The calendar day of an instant in a zone, as a number that steps by one a day. */
function dayNumber(ms, timeZone) {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(ms)
    .split('-')
    .map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

/**
 * When it runs next, as a person says it: "Next: today 06:30", "Next: tomorrow 06:30",
 * "Next: Mon 06:30", "Next: 24 Dec 18:00"; a timer counts down ("Runs in 14 min"). Says why
 * it will not run when it will not.
 * @param {object} automation as served
 * @param {{timeZone: string, latitude: number|null}} home
 * @param {number} nowMs
 */
export function nextRunText(automation, home, nowMs) {
  if (!automation.enabled) return 'Off';
  if (automation.when.sun && home.latitude === null) return 'Set your location in Settings';
  if (!automation.nextRunAt) return 'Not due again';
  const next = Date.parse(automation.nextRunAt);
  if (automation.when.at !== undefined) {
    const left = Math.max(0, next - nowMs);
    return left < MINUTE ? 'Runs in less than a minute' : `Runs in ${duration(left)}`;
  }
  const { timeZone } = home;
  const time = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' }).format(
    next,
  );
  const days = dayNumber(next, timeZone) - dayNumber(nowMs, timeZone);
  let day;
  if (days === 0) day = 'today';
  else if (days === 1) day = 'tomorrow';
  else if (days < 7) day = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short' }).format(next);
  else day = new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short' }).format(next);
  return `Next: ${day} ${time}`;
}
