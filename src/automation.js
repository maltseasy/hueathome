import { parseName } from './documents.js';
import { ValidationError } from './errors.js';
import { WEEKDAYS } from './schedule.js';

/** Three hours either side of sunrise or sunset: further than that is a clock time. */
const MAX_SUN_OFFSET_MS = 3 * 3_600_000;
/** A timer runs from one second to thirty days from now. */
const MIN_TIMER_MS = 1000;
const MAX_TIMER_MS = 30 * 86_400_000;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const YEARLY = /^\d\d-\d\d$/;
const DATE = /^\d{4}-\d\d-\d\d$/;
/** Each trigger form and the fields it may have. */
const FORMS = {
  time: ['time', 'days', 'from', 'to'],
  sun: ['sun', 'offsetMs', 'days', 'from', 'to'],
  at: ['at'],
  inMs: ['inMs'],
};
const GUARDS = ['dark', 'after', 'before'];
const READ_ONLY = ['id', 'lastRunAt', 'nextRunAt'];

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function checkFields(input, writable, readOnly, prefix = '') {
  if (!isObject(input)) throw new ValidationError('Expected a JSON object', { field: prefix || undefined });
  for (const key of Object.keys(input)) {
    const field = prefix ? `${prefix}.${key}` : key;
    if (readOnly.includes(key)) throw new ValidationError(`"${key}" can only be read`, { field });
    if (!writable.includes(key)) throw new ValidationError(`"${key}" is not a field here`, { field });
  }
}

/** Checks an automation posted or patched by a client: the server owns `id` and the run times. */
export function checkAutomationInput(input) {
  checkFields(input, ['name', 'enabled', 'when', 'onlyIf', 'actions'], READ_ONLY);
}

/**
 * A whole automation, after a PATCH has been merged in: a name, whether it is on, a trigger, the
 * optional guards and 1 to 20 Actions. A timer's `inMs` is stored as the instant `at`.
 *
 * @param {object} doc
 * @param {object} context
 * @param {(body: {actions: unknown}) => object[]} context.parseActions the engine's, which checks
 *   that every device, group and scene exists and every Change fits it
 * @param {number} context.nowMs
 * @param {boolean} context.whenChanged whether `when` was given now (an `at` must then be ahead)
 */
export function parseAutomation(doc, { parseActions, nowMs, whenChanged }) {
  checkFields(doc, ['id', 'name', 'enabled', 'when', 'onlyIf', 'actions'], READ_ONLY.slice(1));
  const name = parseName(doc.name);
  const enabled = doc.enabled ?? true;
  if (typeof enabled !== 'boolean')
    throw new ValidationError('"enabled" must be true or false', { field: 'enabled' });
  const when = parseWhen(doc.when, nowMs, whenChanged);
  const onlyIf = parseOnlyIf(doc.onlyIf);
  const actions = parseActions({ actions: doc.actions });
  return { id: doc.id, name, enabled, when, ...(onlyIf && { onlyIf }), actions };
}

function parseWhen(when, nowMs, whenChanged) {
  if (!isObject(when)) throw new ValidationError('"when" must say when it runs', { field: 'when' });
  const forms = Object.keys(FORMS).filter((form) => form in when);
  if (forms.length !== 1) {
    throw new ValidationError('"when" needs exactly one of "time", "sun", "at" or "inMs"', { field: 'when' });
  }
  const [form] = forms;
  checkFields(when, FORMS[form], [], 'when');
  if (form === 'inMs') {
    const ms = when.inMs;
    if (!Number.isInteger(ms) || ms < MIN_TIMER_MS || ms > MAX_TIMER_MS) {
      throw new ValidationError(`"inMs" must be a whole number from ${MIN_TIMER_MS} to ${MAX_TIMER_MS}`, {
        field: 'when.inMs',
      });
    }
    return { at: new Date(nowMs + ms).toISOString() };
  }
  if (form === 'at') {
    const at = typeof when.at === 'string' && /Z$/.test(when.at) ? Date.parse(when.at) : NaN;
    if (Number.isNaN(at)) {
      throw new ValidationError('"at" must be an instant such as 2026-12-04T11:30:00Z', { field: 'when.at' });
    }
    if (whenChanged && at <= nowMs)
      throw new ValidationError('"at" must be in the future', { field: 'when.at' });
    return { at: new Date(at).toISOString() };
  }
  const parsed = {};
  if (form === 'time') {
    if (!TIME.test(when.time))
      throw new ValidationError('"time" must be "HH:MM", such as 06:30', { field: 'when.time' });
    parsed.time = when.time;
  } else {
    if (!['sunrise', 'sunset'].includes(when.sun)) {
      throw new ValidationError('"sun" must be sunrise or sunset', { field: 'when.sun' });
    }
    parsed.sun = when.sun;
    if (when.offsetMs !== undefined) {
      const ms = when.offsetMs;
      if (!Number.isInteger(ms) || Math.abs(ms) > MAX_SUN_OFFSET_MS) {
        throw new ValidationError(
          `"offsetMs" must be a whole number from -${MAX_SUN_OFFSET_MS} to ${MAX_SUN_OFFSET_MS}`,
          { field: 'when.offsetMs' },
        );
      }
      if (ms !== 0) parsed.offsetMs = ms;
    }
  }
  const days = when.days === undefined ? undefined : parseDays(when.days);
  if (days) parsed.days = days;
  if (when.from !== undefined || when.to !== undefined) Object.assign(parsed, parseDates(when.from, when.to));
  return parsed;
}

function parseDays(days) {
  const valid = Array.isArray(days) && days.length > 0 && days.every((day) => WEEKDAYS.includes(day));
  if (!valid) {
    throw new ValidationError('"days" must be a list of mon, tue, wed, thu, fri, sat, sun', {
      field: 'when.days',
    });
  }
  // Monday first, as a person reads a week; all seven is the same as none.
  const order = [...WEEKDAYS.slice(1), 'sun'];
  const unique = order.filter((day) => days.includes(day));
  return unique.length === 7 ? undefined : unique;
}

function parseDates(from, to) {
  if (typeof from !== 'string') throw new ValidationError('"to" needs a "from"', { field: 'when.from' });
  const yearly = YEARLY.test(from);
  const check = (value, field) => {
    const ok = yearly ? YEARLY.test(value) && isDate(`2028-${value}`) : DATE.test(value) && isDate(value);
    if (!ok) {
      throw new ValidationError(
        `"${field}" must be a date as "MM-DD" (every year) or "YYYY-MM-DD"${field === 'to' ? ', like "from"' : ''}`,
        { field: `when.${field}` },
      );
    }
  };
  check(from, 'from');
  if (to === undefined) return { from };
  check(to, 'to');
  if (!yearly && to < from) throw new ValidationError('"to" must not be before "from"', { field: 'when.to' });
  return { from, to };
}

/** A real calendar date (2028 is a leap year, so a yearly 02-29 passes). */
function isDate(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function parseOnlyIf(onlyIf) {
  if (onlyIf === undefined || onlyIf === null) return undefined;
  checkFields(onlyIf, GUARDS, [], 'onlyIf');
  const parsed = {};
  if (onlyIf.dark !== undefined) {
    if (typeof onlyIf.dark !== 'boolean') {
      throw new ValidationError('"dark" must be true or false', { field: 'onlyIf.dark' });
    }
    parsed.dark = onlyIf.dark;
  }
  for (const key of ['after', 'before']) {
    if (onlyIf[key] === undefined) continue;
    if (!TIME.test(onlyIf[key])) {
      throw new ValidationError(`"${key}" must be "HH:MM", such as 22:00`, { field: `onlyIf.${key}` });
    }
    parsed[key] = onlyIf[key];
  }
  return Object.keys(parsed).length ? parsed : undefined;
}

/**
 * The first automation whose actions name a device, group or scene (or one of a group's scenes,
 * which go with it), so deleting that thing can be refused.
 * @param {import('./store.js').Store} store
 * @param {string} collection
 * @param {string} id
 */
export function automationUsing(store, collection, id) {
  const kind = { devices: 'device', groups: 'group', scenes: 'scene' }[collection];
  if (!kind) return undefined;
  const named = [[kind, id]];
  if (kind === 'group') {
    for (const scene of store.list('scenes')) if (scene.groupId === id) named.push(['scene', scene.id]);
  }
  return store
    .list('automations')
    .find((automation) =>
      automation.actions.some((action) => named.some(([key, value]) => action[key] === value)),
    );
}
