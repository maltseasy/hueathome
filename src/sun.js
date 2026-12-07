// Where the sun is, from NOAA's solar calculator (after Meeus). Pure: instants in, instants out.

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const RAD = Math.PI / 180;
/**
 * Sunrise and sunset are when the sun's upper edge meets the horizon: its centre is then 0.833°
 * below it (half its width plus the bending of light through the air).
 */
export const HORIZON_DEGREES = -0.833;

/** Declination (degrees) and the equation of time (minutes) at an instant. */
function solarPosition(epochMs) {
  const t = (epochMs / DAY_MS + 2440587.5 - 2451545) / 36525;
  const meanLongitude = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const anomaly = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const eccentricity = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const centre =
    Math.sin(anomaly * RAD) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(2 * anomaly * RAD) * (0.019993 - 0.000101 * t) +
    Math.sin(3 * anomaly * RAD) * 0.000289;
  const omega = 125.04 - 1934.136 * t;
  const apparent = meanLongitude + centre - 0.00569 - 0.00478 * Math.sin(omega * RAD);
  const obliquity =
    23 +
    (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60 +
    0.00256 * Math.cos(omega * RAD);
  const declination = Math.asin(Math.sin(obliquity * RAD) * Math.sin(apparent * RAD)) / RAD;
  const y = Math.tan((obliquity / 2) * RAD) ** 2;
  const l0 = meanLongitude * RAD;
  const m = anomaly * RAD;
  const equationOfTime =
    (4 / RAD) *
    (y * Math.sin(2 * l0) -
      2 * eccentricity * Math.sin(m) +
      4 * eccentricity * y * Math.sin(m) * Math.cos(2 * l0) -
      0.5 * y * y * Math.sin(4 * l0) -
      1.25 * eccentricity * eccentricity * Math.sin(2 * m));
  return { declination, equationOfTime };
}

/** When the sun is highest on the solar day nearest `nearMs`. */
function solarNoon(nearMs, longitude) {
  const { equationOfTime } = solarPosition(nearMs);
  const midnight = Math.floor(nearMs / DAY_MS) * DAY_MS;
  const noon = midnight + (720 - 4 * longitude - equationOfTime) * MINUTE_MS;
  return noon + Math.round((nearMs - noon) / DAY_MS) * DAY_MS;
}

/** Minutes from solar noon to the crossing, or null when the sun stays above or below all day. */
function crossingMinutes(epochMs, latitude) {
  const { declination } = solarPosition(epochMs);
  const cos =
    Math.cos((90 - HORIZON_DEGREES) * RAD) / (Math.cos(latitude * RAD) * Math.cos(declination * RAD)) -
    Math.tan(latitude * RAD) * Math.tan(declination * RAD);
  if (cos < -1 || cos > 1) return null;
  return (4 * Math.acos(cos)) / RAD;
}

/**
 * Sunrise and sunset of the solar day nearest `nearMs` (pass local noon of the date wanted), each
 * computed once at noon and refined once at its own time. Either is null when the sun does not
 * cross the horizon that day (polar night or midnight sun).
 * @returns {{sunrise: number|null, sunset: number|null}} epoch ms
 */
export function sunTimes(nearMs, latitude, longitude) {
  const noon = solarNoon(nearMs, longitude);
  const crossing = (sign) => {
    const first = crossingMinutes(noon, latitude);
    if (first === null) return null;
    const refined = crossingMinutes(noon + sign * first * MINUTE_MS, latitude);
    return refined === null ? null : Math.round(noon + sign * refined * MINUTE_MS);
  };
  return { sunrise: crossing(-1), sunset: crossing(1) };
}

/** The sun's height above the horizon at an instant, in degrees (negative below it). */
export function sunElevation(epochMs, latitude, longitude) {
  const { declination, equationOfTime } = solarPosition(epochMs);
  const minutesOfDay = (((epochMs % DAY_MS) + DAY_MS) % DAY_MS) / MINUTE_MS;
  const solarTime = minutesOfDay + equationOfTime + 4 * longitude;
  const hourAngle = (solarTime / 4 - 180) * RAD;
  const cosZenith =
    Math.sin(latitude * RAD) * Math.sin(declination * RAD) +
    Math.cos(latitude * RAD) * Math.cos(declination * RAD) * Math.cos(hourAngle);
  return 90 - Math.acos(Math.min(1, Math.max(-1, cosZenith))) / RAD;
}
