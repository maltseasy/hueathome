import { isLightColor } from '@mantine/core';
import { isLit } from './api.js';

const WARM = '#ffd7a1'; // the glow of a light that has no colour of its own
const NIGHT = [20, 20, 24];
export const cx = (...names) => names.filter(Boolean).join(' ');

/** The look of a card with these lights: their colours when some are on, dimmer as they are, and an ink that reads on them. */
export function glowing(lights) {
  const lit = lights.filter(isLit);
  if (lit.length === 0) return { className: 'card' };
  const level = lit.reduce((sum, light) => sum + (light.state.brightness ?? 100), 0) / lit.length;
  const strength = 0.8 + (level / 100) * 0.2; // a dim light is still its colour, not mud
  const shades = [...new Set(lit.map((light) => light.state.color ?? WARM))]
    .slice(0, 4)
    .map((hex) =>
      NIGHT.map((night, at) =>
        Math.round(night + (parseInt(hex.slice(1 + at * 2, 3 + at * 2), 16) - night) * strength),
      ),
    );
  const rgb = (shade, by = 1) => `rgb(${shade.map((part) => Math.round(part * by)).join(', ')})`;
  const middle = NIGHT.map((_, at) => shades.reduce((sum, shade) => sum + shade[at], 0) / shades.length);
  const stops =
    shades.length > 1 ? shades.map((shade) => rgb(shade)) : [rgb(shades[0]), rgb(shades[0], 0.78)];
  return {
    className: 'card lit',
    style: {
      background: `linear-gradient(125deg, ${stops.join(', ')})`,
      '--ink': isLightColor(rgb(middle)) ? '#17171b' : '#ffffff',
      '--paper': rgb(shades[0]),
    },
  };
}
