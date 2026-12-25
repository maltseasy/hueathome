import chroma from 'chroma-js';
import { isLit } from './api.js';

const MIST = '#9fd9f5'; // a humidifier that is on
const NEAR = 0.07; // colours nearer than this (a distance in OKLab) are one colour: whites that hardly differ
const MOST = 5; // colours shown for one tile, at most
const LEAST = 0.12; // the least share of the bar a colour is given, however few lights show it
const DARK = '#161616';
export const cx = (...names) => names.filter(Boolean).join(' ');

const NEUTRAL = chroma.temperature(5000).rgb(); // the white an eye in a lit room takes for white
const USED = 0.5; // how far it gets used to a light: none, and a warm bulb is orange; wholly, and all are white

/** A white of this temperature as it looks in the room it lights: a warm bulb cream, a cold one faintly blue.
 *  Not the colour of its glow beside daylight (`chroma.temperature`, what the server says of it: 2700 K as a
 *  strong orange), which no one sees: an eye gets used to the light it is in, here by half (von Kries). */
function white(kelvin) {
  const seen = chroma
    .temperature(kelvin)
    .rgb()
    .map((part, n) => (Math.max(part, 1) / NEUTRAL[n]) ** USED);
  return chroma.rgb(...seen.map((part) => (255 * part) / Math.max(...seen)));
}
/** The colour a light shows: a white by its temperature (one that says nothing of its colour is a plain warm
 *  bulb), else its own. */
const shown = ({ kind, state, capabilities }) => {
  if (kind === 'humidifier') return chroma(MIST);
  if (state.kelvin) return white(state.kelvin);
  return state.color && capabilities?.color?.access !== 'r' ? chroma(state.color) : white(2700);
};
/** The darkest grey or white, whichever reads better on a colour. */
const inkOn = (colour) =>
  chroma.contrast(colour, DARK) >= chroma.contrast(colour, '#ffffff') ? DARK : '#ffffff';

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

/**
 * The colours of the lights that are on, for a tile that shows them: the one colour it is filled with, flat
 * (`--solid`: the colour most of its light is) and the ink that reads on it (`--ink`). Near-equal colours are
 * one. Where the lights show several, the bar under the tile's name has each by its share, as flat stretches
 * with a line of the ink between two and about them (`--band`, `--edge`, and `--bar`, its height). Nothing
 * blends into anything. Nothing while none is on; a humidifier with an empty tank is on and makes nothing.
 */
export function glow(lights) {
  const lit = lights.filter((light) => isLit(light) && !light.state.tankEmpty);
  if (lit.length === 0) return {};
  const line = ordered(gather(lit));
  const hexes = line.map(({ lab }) => chroma.oklab(...lab).hex());
  const solid = hexes[line.indexOf(line.toSorted((a, b) => b.weight - a.weight)[0])];
  const ink = inkOn(solid);
  if (line.length === 1) return { '--solid': solid, '--ink': ink };
  const total = line.reduce((sum, { weight }) => sum + weight, 0);
  const shares = line.map(({ weight }) => Math.max(weight / total, LEAST));
  const whole = shares.reduce((sum, share) => sum + share, 0);
  const band = [];
  let from = 0;
  hexes.forEach((hex, n) => {
    const to = from + (shares[n] / whole) * 100;
    const last = n === hexes.length - 1;
    // Each colour its share of the bar, with hard edges and a line of the ink between two.
    band.push(
      `${hex} ${n ? `calc(${from.toFixed(1)}% + 1px)` : '0'} ${last ? '100%' : `calc(${to.toFixed(1)}% - 1px)`}`,
    );
    if (!last) band.push(`${ink} calc(${to.toFixed(1)}% - 1px) calc(${to.toFixed(1)}% + 1px)`);
    from = to;
  });
  return {
    '--solid': solid,
    '--ink': ink,
    '--band': `linear-gradient(90deg, ${band.join(', ')})`,
    '--edge': ink,
    '--bar': '0.375rem',
  };
}

/** What a white at a brightness looks like, for something that sets it (a preset): the white's colour, darker
 *  the dimmer it is, and the ink that reads on it. */
export function tint(kelvin, brightness = 100) {
  const solid = chroma.mix(DARK, white(kelvin), 0.4 + 0.6 * Math.sqrt(brightness / 100), 'oklab').hex();
  return { '--solid': solid, '--ink': inkOn(solid) };
}
