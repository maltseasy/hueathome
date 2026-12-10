import { isLightColor } from '@mantine/core';
import { isLit } from './api.js';

const WARM = '#ffd7a1'; // the glow of a light that has no colour of its own
const NIGHT = [20, 20, 24];
const PATHS = {
  home: 'M4 11.5 12 4l8 7.5|M6.5 10v9.5h11V10',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z|M12 7.5V12l3 2',
  settings: 'M4 7h10|M18 7h2|M4 17h2|M10 17h10|M16 4.5v5|M8 14.5v5',
  back: 'M15 5l-7 7 7 7',
  more: 'M5 12h.01|M12 12h.01|M19 12h.01',
  bulb: 'M9.5 18h5|M10.5 21h3|M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.1 2.2h5c0-.9.4-1.6 1.1-2.2A6 6 0 0 0 12 3Z',
  person: 'M12 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z|M5 20a7 7 0 0 1 14 0',
};

export const cx = (...names) => names.filter(Boolean).join(' ');

export function Icon({ name, size = 22 }) {
  const stroke = { stroke: 'currentColor', strokeWidth: name === 'more' ? 2.6 : 1.9 };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      {...stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {PATHS[name].split('|').map((path) => (
        <path key={path} d={path} />
      ))}
    </svg>
  );
}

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
