import chroma from 'chroma-js';
import { isLit } from './api.js';

const WARM = '#ffc37a'; // a light that has no colour of its own
const COOL = '#cbdcff'; // a cold white, which as it is would not show on a pale page
const MIST = '#9fd9f5'; // a humidifier that is on
export const cx = (...names) => names.filter(Boolean).join(' ');

/** The colours of the lights that are on, for what shows them: all of them, the first, and an ink to write on that.
 *  A humidifier with an empty tank is on and makes nothing: it gives none. */
export function glow(lights) {
  const colours = lights
    .filter((light) => isLit(light) && !light.state.tankEmpty)
    .map(({ kind, state }) =>
      kind === 'humidifier' ? MIST : state.kelvin > 5000 ? COOL : (state.color ?? WARM),
    );
  if (colours.length === 0) return {};
  const some = [...new Set(colours)].slice(0, 4);
  return {
    '--glow': `linear-gradient(100deg in oklab, ${[...some, some.at(-1)].join(', ')})`,
    '--solid': some[0],
    '--ink':
      chroma.contrast(some[0], '#161616') >= chroma.contrast(some[0], '#ffffff') ? '#161616' : '#ffffff',
  };
}
