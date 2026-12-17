import chroma from 'chroma-js';
import { isLit } from './api.js';

/** A white by its temperature as the eye has it in a room, not as a screen's white point has it: a pale
 *  colour, warm below 5,700 K, plain white there, cool above. A bridge reports a warm white as a strong
 *  orange, which fills a page with orange. */
const WHITES = chroma
  .scale(['#ffb46b', '#ffce97', '#ffe5c1', '#fff5e3', '#ffffff', '#d8e9ff', '#bad6ff'])
  .domain([2000, 2700, 4000, 5000, 5700, 6500, 9000])
  .mode('oklab');
const PLAIN = 2700; // a light that says nothing of its colour: a plain warm bulb
const MIST = '#9fd9f5'; // a humidifier that is on
const NEAR = 0.07; // colours nearer than this (a distance in OKLab) are one colour: whites that hardly differ
const MOST = 5; // colours shown for one tile, at most
const LEAST = 0.12; // the least share of the bar a colour is given, however few lights show it
const DAY = { lightness: 0.8, chroma: 0.14 }; // by day the light on a tile is a wash: no darker or stronger
const NIGHT = 0.52; // by night it is no lighter than this, so that Carbon's light text reads on it
const DARK = '#161616';
export const cx = (...names) => names.filter(Boolean).join(' ');

/** The colour a light shows: a white by its temperature, else its colour, else a plain warm white. */
const shown = ({ kind, state }) =>
  kind === 'humidifier'
    ? chroma(MIST)
    : state.kelvin
      ? WHITES(state.kelvin)
      : state.color
        ? chroma(state.color)
        : WHITES(PLAIN);

/** The lights as a few colours, each weighed by how many show it and how bright: the two nearest are made
 *  one, at their weighed middle, until none are near and there are no more than five. */
function gather(lit) {
  const groups = lit.map((light) => ({
    lab: shown(light).oklab(),
    weight: Math.max(1, light.state.brightness ?? 100),
  }));
  for (;;) {
    let nearest = null;
    for (let i = 0; i < groups.length; i += 1)
      for (let j = i + 1; j < groups.length; j += 1) {
        const apart = Math.hypot(...groups[i].lab.map((value, n) => value - groups[j].lab[n]));
        if (!nearest || apart < nearest.apart) nearest = { apart, i, j };
      }
    if (!nearest || (nearest.apart >= NEAR && groups.length <= MOST)) return groups;
    const [a, b] = [groups[nearest.i], groups[nearest.j]];
    const weight = a.weight + b.weight;
    groups[nearest.i] = {
      lab: a.lab.map((value, n) => (value * a.weight + b.lab[n] * b.weight) / weight),
      weight,
    };
    groups.splice(nearest.j, 1);
  }
}

const hue = ({ lab: [, a, b] }) => ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
/** Round the hues, beginning after their widest gap, so that neighbours are alike. */
function ordered(groups) {
  const round = groups.toSorted((a, b) => hue(a) - hue(b));
  const gap = (n) => (hue(round[n]) - hue(round.at(n - 1)) + 360) % 360;
  const first = round.reduce((best, _, n) => (gap(n) > gap(best) ? n : best), 0);
  return [...round.slice(first), ...round.slice(0, first)];
}

/** By day a wash on a white layer: lightened and calmed, then brought to what a screen shows. */
function byDay(lab) {
  let [l, c, h] = chroma.oklab(...lab).oklch();
  if (Number.isNaN(h)) h = 0;
  [l, c] = [Math.max(l, DAY.lightness), Math.min(c, DAY.chroma)];
  let colour = chroma.oklch(l, c, h);
  while (colour.clipped() && c > 0) colour = chroma.oklch(l, (c = Math.max(0, c - 0.004)), h);
  return colour.hex();
}
/** By night the light itself, dimmed as a dimmer does (lightness and chroma together). */
const byNight = ([l, a, b]) =>
  (l <= NIGHT ? chroma.oklab(l, a, b) : chroma.oklab(NIGHT, (a * NIGHT) / l, (b * NIGHT) / l)).hex();

/** One colour, or the colours in rings about the tile's top right corner, each blending into the next: the
 *  first at the corner, the last where the light thins out. */
const pool = (colours) =>
  colours.length === 1
    ? colours[0]
    : `radial-gradient(circle farthest-side at 100% 0 in oklab, ${colours
        .map((each, n) => `${each} ${Math.round(8 + (n * 62) / (colours.length - 1))}%`)
        .join(', ')})`;

/**
 * The colours of the lights that are on, for a tile that shows them: the light they cast into its corner by
 * day and by night (`--pool`, `--pool-night`), the bar under its name with each colour by its share
 * (`--band`), the colour most of them show (`--solid`) and an ink to write on that (`--ink`). Near-equal
 * colours are one. Nothing while none is on; a humidifier with an empty tank is on and makes nothing.
 */
export function glow(lights) {
  const lit = lights.filter((light) => isLit(light) && !light.state.tankEmpty);
  if (lit.length === 0) return {};
  const line = ordered(gather(lit));
  const total = line.reduce((sum, { weight }) => sum + weight, 0);
  const shares = line.map(({ weight }) => Math.max(weight / total, LEAST));
  const whole = shares.reduce((sum, share) => sum + share, 0);
  const hexes = line.map(({ lab }) => chroma.oklab(...lab).hex());
  const band = [];
  let from = 0;
  hexes.forEach((hex, n) => {
    const to = from + (shares[n] / whole) * 100;
    const last = n === hexes.length - 1;
    // Each colour its share of the bar, a line of the dark between two.
    band.push(
      `${hex} ${n ? `calc(${from.toFixed(1)}% + 1px)` : '0'} ${last ? '100%' : `calc(${to.toFixed(1)}% - 1px)`}`,
    );
    if (!last) band.push(`${DARK} calc(${to.toFixed(1)}% - 1px) calc(${to.toFixed(1)}% + 1px)`);
    from = to;
  });
  const solid = hexes[line.indexOf(line.toSorted((a, b) => b.weight - a.weight)[0])];
  return {
    '--pool': pool(line.map(({ lab }) => byDay(lab))),
    '--pool-night': pool(line.map(({ lab }) => byNight(lab))),
    '--band': `linear-gradient(90deg, ${band.join(', ')})`,
    '--solid': solid,
    '--ink': chroma.contrast(solid, DARK) >= chroma.contrast(solid, '#ffffff') ? DARK : '#ffffff',
  };
}
