import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failedGuard, isBetween, isDark, nextFireTime, sunToday, zoneClock } from '../../src/schedule.js';

const TORONTO = { latitude: 43.65, longitude: -79.38, timeZone: 'America/Toronto' };
const NO_PLACE = { latitude: null, longitude: null, timeZone: 'America/Toronto' };
const toronto = zoneClock('America/Toronto');

/** A Toronto wall time as an instant: "2027-03-14 02:30". */
const at = (text) => {
  const [date, time] = text.split(' ');
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  return toronto.zonedToEpoch(y, mo, d, h, mi);
};
/** An instant as Toronto wall time, with the weekday: "Sun 2027-03-14 03:30". */
const wall = (epochMs) => {
  if (epochMs === null) return null;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Toronto',
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(epochMs)
      .map(({ type, value }) => [type, value]),
  );
  return `${parts.weekday} ${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
};
const next = (when, after, home = TORONTO) => wall(nextFireTime(when, at(after), home));

// ---- clock changes (2027: spring forward 14 March, fall back 7 November) ----

test('a time in the spring-forward gap fires at the shifted time, once', () => {
  assert.equal(at('2027-03-14 02:30'), Date.UTC(2027, 2, 14, 7, 30), '02:30 does not exist; 03:30 EDT');
  assert.equal(next({ time: '02:30' }, '2027-03-13 23:00'), 'Sun 2027-03-14 03:30');
  assert.equal(next({ time: '02:30' }, '2027-03-14 03:30'), 'Mon 2027-03-15 02:30');
  assert.equal(next({ time: '03:30' }, '2027-03-13 23:00'), 'Sun 2027-03-14 03:30');
});

test('a time that happens twice when the clocks go back fires on its first occurrence only', () => {
  const first = nextFireTime({ time: '01:30' }, at('2027-11-06 12:00'), TORONTO);
  assert.equal(new Date(first).toISOString(), '2027-11-07T05:30:00.000Z', '01:30 EDT');
  const afterFirst = nextFireTime({ time: '01:30' }, first, TORONTO);
  assert.equal(wall(afterFirst), 'Mon 2027-11-08 01:30');
  assert.equal(afterFirst - first, 25 * 3_600_000, 'the repeated hour is skipped');
});

test('a daily time keeps its wall time across both clock changes', () => {
  assert.equal(next({ time: '07:00' }, '2027-03-14 06:00'), 'Sun 2027-03-14 07:00');
  assert.equal(next({ time: '07:00' }, '2027-11-07 06:00'), 'Sun 2027-11-07 07:00');
  const before = nextFireTime({ time: '07:00' }, at('2027-03-13 06:00'), TORONTO);
  assert.equal(nextFireTime({ time: '07:00' }, before, TORONTO) - before, 23 * 3_600_000);
});

// ---- days and dates ----

test('weekdays come from the calendar date', () => {
  const weekdays = { time: '06:30', days: ['mon', 'tue', 'wed', 'thu', 'fri'] };
  assert.equal(next(weekdays, '2026-12-04 07:00'), 'Mon 2026-12-07 06:30', 'Friday after its time');
  assert.equal(next(weekdays, '2026-12-07 06:00'), 'Mon 2026-12-07 06:30');
  assert.equal(next({ time: '23:30', days: ['sat'] }, '2026-12-04 12:00'), 'Sat 2026-12-05 23:30');
});

test('a yearly range may wrap the new year, and one date alone is that day only', () => {
  const winter = { time: '18:00', from: '12-20', to: '01-05' };
  assert.equal(next(winter, '2026-12-04 12:00'), 'Sun 2026-12-20 18:00');
  assert.equal(next(winter, '2027-01-05 18:00'), 'Mon 2027-12-20 18:00');
  assert.equal(next(winter, '2026-12-31 19:00'), 'Fri 2027-01-01 18:00');
  assert.equal(next({ time: '08:00', from: '07-04' }, '2026-12-04 12:00'), 'Sun 2027-07-04 08:00');
});

test('29 February fires only in leap years', () => {
  assert.equal(next({ time: '09:00', from: '02-29' }, '2026-12-04 12:00'), 'Tue 2028-02-29 09:00');
  assert.equal(next({ time: '09:00', from: '02-29' }, '2028-02-29 10:00'), 'Sun 2032-02-29 09:00');
});

test('full dates fire only on those days, and never once they have passed', () => {
  const holiday = { time: '10:00', from: '2026-12-24', to: '2026-12-26' };
  assert.equal(next(holiday, '2026-12-04 12:00'), 'Thu 2026-12-24 10:00');
  assert.equal(next(holiday, '2026-12-26 10:00'), null);
  assert.equal(next({ time: '10:00', from: '2026-12-25' }, '2026-12-25 11:00'), null);
});

// ---- sun ----

test('a sun trigger fires at that day’s sunset plus its offset', () => {
  const sunset = sunToday(at('2026-12-04 12:00'), TORONTO).sunset;
  assert.equal(wall(sunset), 'Fri 2026-12-04 16:40');
  assert.equal(nextFireTime({ sun: 'sunset' }, at('2026-12-04 12:00'), TORONTO), sunset);
  const early = nextFireTime({ sun: 'sunset', offsetMs: -1_800_000 }, at('2026-12-04 12:00'), TORONTO);
  assert.equal(early, sunset - 1_800_000);
  assert.equal(next({ sun: 'sunrise' }, '2026-12-04 12:00'), 'Sat 2026-12-05 07:35');
});

test('a sunset whose offset carries it past midnight is found, and counts for the day of the sunset', () => {
  // London's midsummer sunset is about 21:20; three hours later is past midnight.
  const london = { latitude: 51.5, longitude: -0.13, timeZone: 'Europe/London' };
  const inLondon = (epochMs) =>
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(epochMs);
  const late = { sun: 'sunset', offsetMs: 3 * 3_600_000 };
  const fridayNoon = Date.UTC(2026, 5, 19, 11);
  assert.equal(inLondon(nextFireTime({ ...late, days: ['fri'] }, fridayNoon, london)), 'Sat 00:20');
  assert.equal(inLondon(nextFireTime({ ...late, days: ['sat'] }, fridayNoon, london)), 'Sun 00:21');
  const saturdayMorning = Date.UTC(2026, 5, 19, 23, 0);
  assert.equal(
    inLondon(nextFireTime({ ...late, days: ['fri'] }, saturdayMorning, london)),
    'Sat 00:20',
    'found from just after midnight',
  );
});

test('a sun trigger never fires without a location, nor on a day the sun does not set', () => {
  assert.equal(nextFireTime({ sun: 'sunset' }, at('2026-12-04 12:00'), NO_PLACE), null);
  const tromso = { latitude: 69.65, longitude: 18.96, timeZone: 'Europe/Oslo' };
  const fireAt = nextFireTime({ sun: 'sunrise' }, Date.UTC(2026, 11, 1), tromso);
  assert.ok(
    fireAt > Date.UTC(2027, 0, 10),
    `no sunrise in the polar night: ${new Date(fireAt).toISOString()}`,
  );
});

// ---- once ----

test('an "at" trigger fires at its instant while that is ahead, and never after', () => {
  const when = { at: '2026-12-04T13:00:00.000Z' };
  assert.equal(nextFireTime(when, Date.UTC(2026, 11, 4, 12), TORONTO), Date.UTC(2026, 11, 4, 13));
  assert.equal(nextFireTime(when, Date.UTC(2026, 11, 4, 13), TORONTO), null);
});

// ---- guards ----

test('dark is the sun below the horizon, and unknown without a location', () => {
  const { sunrise, sunset } = sunToday(at('2026-12-04 12:00'), TORONTO);
  assert.equal(isDark(sunrise - 60_000, TORONTO), true);
  assert.equal(isDark(sunrise + 60_000, TORONTO), false);
  assert.equal(isDark(sunset + 60_000, TORONTO), true);
  assert.equal(isDark(sunset, NO_PLACE), null);
  assert.equal(failedGuard({ dark: true }, sunset, NO_PLACE), 'dark (the home has no location)');
});

test('between crosses midnight when "after" is the later time', () => {
  assert.equal(isBetween('23:00', '22:00', '06:00'), true);
  assert.equal(isBetween('05:59', '22:00', '06:00'), true);
  assert.equal(isBetween('06:00', '22:00', '06:00'), false);
  assert.equal(isBetween('12:00', '09:00', '17:00'), true);
  assert.equal(isBetween('17:00', '09:00', '17:00'), false);
  assert.equal(isBetween('08:00', '09:00', undefined), false);
  assert.equal(isBetween('08:00', undefined, '09:00'), true);
});

test('on spring-forward day the between guard sees the shifted wall time', () => {
  const shifted = at('2027-03-14 02:30');
  assert.equal(failedGuard({ after: '03:00', before: '04:00' }, shifted, TORONTO), null);
  assert.equal(failedGuard({ after: '02:00', before: '03:00' }, shifted, TORONTO), 'between');
});

test('today’s sunrise and sunset are those of the home’s local date', () => {
  const { sunrise, sunset } = sunToday(at('2026-12-04 23:30'), TORONTO);
  assert.deepEqual([wall(sunrise), wall(sunset)], ['Fri 2026-12-04 07:34', 'Fri 2026-12-04 16:40']);
  assert.deepEqual(sunToday(at('2026-12-04 23:30'), NO_PLACE), { sunrise: null, sunset: null });
});
