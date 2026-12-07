// When an automation is next due, in the home's own time zone. Pure: the time is always passed in.

import { HORIZON_DEGREES, sunElevation, sunTimes } from './sun.js';

const DAY_MS = 86_400_000;
/** Enough calendar dates to reach any yearly date, 29 February included, from anywhere in four years. */
const MAX_DATES = 1500;
export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const pad = (n) => String(n).padStart(2, '0');

/**
 * Wall time in one zone. `wallOf` formats an instant there and reads the parts back as if they
 * were UTC, so wall times can be compared and stepped as plain numbers. Make one per zone and
 * reuse it: building a formatter is the slow part.
 * @param {string} zone IANA id
 */
export function zoneClock(zone) {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  });
  const wallOf = (epochMs) => {
    const parts = Object.fromEntries(format.formatToParts(epochMs).map(({ type, value }) => [type, value]));
    const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    return wall + (((epochMs % 1000) + 1000) % 1000);
  };
  /**
   * The instant a wall time happens. A time in the spring-forward gap gives the shifted time
   * (02:30 becomes 03:30); a time that happens twice when the clocks go back gives the first.
   */
  const zonedToEpoch = (y, mo, d, h, mi) => {
    const wall = Date.UTC(y, mo - 1, d, h, mi);
    const candidates = [wall - DAY_MS, wall + DAY_MS].map((near) => wall - (wallOf(near) - near));
    const exact = candidates.filter((t) => wallOf(t) === wall);
    return exact.length ? Math.min(...exact) : Math.max(...candidates);
  };
  return { wallOf, zonedToEpoch };
}

/** "YYYY-MM-DD", "MM-DD", the weekday and "HH:MM" of a wall time made by wallOf. */
export function wallParts(wall) {
  const date = new Date(wall);
  const md = `${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  return {
    ymd: `${date.getUTCFullYear()}-${md}`,
    md,
    weekday: WEEKDAYS[date.getUTCDay()],
    hm: `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`,
  };
}

/** Whether a calendar date is inside `from`..`to`: yearly "MM-DD" (may wrap the new year) or full dates. */
function inDates(ymd, md, from, to = from) {
  if (!from) return true;
  const day = from.length === 5 ? md : ymd;
  return from <= to ? day >= from && day <= to : day >= from || day <= to;
}

/** Local noon of a calendar date, which picks the solar day whose sunrise and sunset belong to it. */
function sunOn(clock, y, mo, d, home) {
  return sunTimes(clock.zonedToEpoch(y, mo, d, 12, 0), home.latitude, home.longitude);
}

/**
 * The first time after `afterMs` that `when` fires, or null if it never will (a presence trigger,
 * a sun trigger without a location, a past `at`). Walks local calendar dates from the one before
 * `afterMs`, so a sunset whose offset carries it past midnight is still found; the weekday comes
 * from the calendar date, not from the instant.
 *
 * @param {object} when an automation's trigger, already valid
 * @param {number} afterMs
 * @param {{latitude: number|null, longitude: number|null, timeZone: string}} home
 * @returns {number|null} epoch ms
 */
export function nextFireTime(when, afterMs, home) {
  if (when.at !== undefined) {
    const at = Date.parse(when.at);
    return at > afterMs ? at : null;
  }
  if (when.time === undefined && when.sun === undefined) return null;
  if (when.sun && (home.latitude === null || home.longitude === null)) return null;
  const clock = zoneClock(home.timeZone);
  const start = new Date(clock.wallOf(afterMs) - DAY_MS);
  const [hour, minute] = when.time ? when.time.split(':').map(Number) : [];
  for (let i = 0; i < MAX_DATES; i++) {
    const date = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + i));
    const y = date.getUTCFullYear();
    const mo = date.getUTCMonth() + 1;
    const d = date.getUTCDate();
    const { ymd, md, weekday } = wallParts(date.getTime());
    // A range of full dates that has ended will never match again.
    if (when.from?.length === 10 && ymd > (when.to ?? when.from)) return null;
    if (when.days && !when.days.includes(weekday)) continue;
    if (!inDates(ymd, md, when.from, when.to)) continue;
    let at;
    if (when.time) {
      at = clock.zonedToEpoch(y, mo, d, hour, minute);
    } else {
      const crossing = sunOn(clock, y, mo, d, home)[when.sun];
      if (crossing === null) continue;
      at = crossing + (when.offsetMs ?? 0);
    }
    if (at > afterMs) return at;
  }
  return null;
}

/** Whether the sun is below the horizon at an instant; null without a location. */
export function isDark(epochMs, home) {
  if (home.latitude === null || home.longitude === null) return null;
  return sunElevation(epochMs, home.latitude, home.longitude) < HORIZON_DEGREES;
}

/**
 * Whether the wall time "HH:MM" `hm` is inside an `after`/`before` guard. Either may be left out;
 * with both, the window crosses midnight when `after` is the later one.
 */
export function isBetween(hm, after, before) {
  if (after && before && after > before) return hm >= after || hm < before;
  return (!after || hm >= after) && (!before || hm < before);
}

/**
 * The guard of `onlyIf` that stops a run at this instant, named for the log; null when all hold.
 * In the spring-forward gap `after` and `before` see the shifted wall time, as the run does.
 */
export function failedGuard(onlyIf, nowMs, home) {
  if (!onlyIf) return null;
  if (onlyIf.dark !== undefined) {
    const dark = isDark(nowMs, home);
    if (dark === null) return 'dark (the home has no location)';
    if (dark !== onlyIf.dark) return 'dark';
  }
  if (onlyIf.after || onlyIf.before) {
    const { hm } = wallParts(zoneClock(home.timeZone).wallOf(nowMs));
    if (!isBetween(hm, onlyIf.after, onlyIf.before)) return 'between';
  }
  return null;
}

/**
 * Today's sunrise and sunset in the home's zone, for `home.sunriseAt` and `sunsetAt`.
 * @returns {{sunrise: number|null, sunset: number|null}}
 */
export function sunToday(nowMs, home) {
  if (home.latitude === null || home.longitude === null) return { sunrise: null, sunset: null };
  const clock = zoneClock(home.timeZone);
  const today = new Date(clock.wallOf(nowMs));
  return sunOn(clock, today.getUTCFullYear(), today.getUTCMonth() + 1, today.getUTCDate(), home);
}
