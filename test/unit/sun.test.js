import assert from 'node:assert/strict';
import { test } from 'node:test';
import { zoneClock } from '../../src/schedule.js';
import { sunElevation, sunTimes } from '../../src/sun.js';

const MINUTE = 60_000;

/** Local wall time "HH:MM" of an instant in a zone. */
const local = (epochMs, timeZone) =>
  new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(
    epochMs,
  );

/** Sunrise and sunset of a local date, asked for at local noon as schedule.js does. */
function sunOn(date, lat, lon, zone) {
  const [y, m, d] = date.split('-').map(Number);
  return sunTimes(zoneClock(zone).zonedToEpoch(y, m, d, 12, 0), lat, lon);
}

/** Almanac times (USNO / timeanddate.com, to the minute), for city-centre coordinates. */
const ALMANAC = [
  ['Toronto, the year’s shortest day', '2026-12-21', 43.65, -79.38, 'America/Toronto', '07:48', '16:43'],
  ['London, midsummer', '2026-06-21', 51.5, -0.13, 'Europe/London', '04:43', '21:21'],
  ['Sydney, New Year’s Day', '2026-01-01', -33.87, 151.21, 'Australia/Sydney', '05:47', '20:09'],
  ['Honolulu, the equinox', '2026-03-20', 21.31, -157.86, 'Pacific/Honolulu', '06:35', '18:42'],
];

for (const [name, date, lat, lon, zone, sunrise, sunset] of ALMANAC) {
  test(`sunrise and sunset are within a minute of the almanac: ${name}`, () => {
    const times = sunOn(date, lat, lon, zone);
    for (const [label, at, expected] of [
      ['sunrise', times.sunrise, sunrise],
      ['sunset', times.sunset, sunset],
    ]) {
      const [h, m] = expected.split(':').map(Number);
      const [y, mo, d] = date.split('-').map(Number);
      const almanac = zoneClock(zone).zonedToEpoch(y, mo, d, h, m) + 30_000;
      assert.ok(Math.abs(at - almanac) <= MINUTE, `${label} ${local(at, zone)}, almanac ${expected}`);
    }
  });
}

test('a day of polar night and a day of midnight sun have no sunrise or sunset', () => {
  const tromso = [69.65, 18.96, 'Europe/Oslo'];
  assert.deepEqual(sunOn('2026-12-21', ...tromso), { sunrise: null, sunset: null });
  assert.deepEqual(sunOn('2026-06-21', ...tromso), { sunrise: null, sunset: null });
});

test('the sun is on the horizon at sunrise, high at noon and far below at midnight', () => {
  const { sunrise, sunset } = sunOn('2026-06-21', 51.5, -0.13, 'Europe/London');
  assert.ok(Math.abs(sunElevation(sunrise, 51.5, -0.13) + 0.833) < 0.1);
  assert.ok(Math.abs(sunElevation(sunset, 51.5, -0.13) + 0.833) < 0.1);
  assert.ok(sunElevation(Date.UTC(2026, 5, 21, 12), 51.5, -0.13) > 60);
  assert.ok(sunElevation(Date.UTC(2026, 5, 21, 0), 51.5, -0.13) < -10);
});
