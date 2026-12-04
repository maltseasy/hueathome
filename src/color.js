// Colour conversions shared by drivers. All RGB channels are 0-1 unless noted.

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function rgbToHex(r, g, b) {
  const channel = (v) =>
    clamp(Math.round(v * 255), 0, 255)
      .toString(16)
      .padStart(2, '0');
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

/** @param {number} h hue 0-1 @param {number} s saturation 0-1 @param {number} v value 0-1 */
export function hsvToHex(h, s, v) {
  const sector = Math.floor(h * 6);
  const f = h * 6 - sector;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  const [r, g, b] = [
    [v, t, p],
    [q, v, p],
    [p, v, t],
    [p, q, v],
    [t, p, v],
    [v, p, q],
  ][sector % 6];
  return rgbToHex(r, g, b);
}

/** @returns {{h: number, s: number, v: number}} each 0-1 */
export function hexToHsv(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  let h = 0;
  if (delta !== 0) {
    if (max === r) h = ((g - b) / delta + 6) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h /= 6;
  }
  return { h, s: max === 0 ? 0 : delta / max, v: max };
}

/** CIE xy chromaticity (as used by Hue and Zigbee lights) to the closest sRGB colour at full brightness. */
export function xyToHex(x, y) {
  if (!y) return '#ffffff';
  const X = x / y;
  const Z = (1 - x - y) / y;
  const linear = [
    X * 1.656492 - 0.354851 - Z * 0.255038,
    -X * 0.707196 + 1.655397 + Z * 0.036152,
    X * 0.051713 - 0.121364 + Z * 1.01153,
  ];
  const max = Math.max(...linear, 1e-6);
  const gamma = (v) => {
    const n = Math.max(0, v / max);
    return n <= 0.0031308 ? 12.92 * n : 1.055 * n ** (1 / 2.4) - 0.055;
  };
  return rgbToHex(...linear.map(gamma));
}

// The same two whites the page previews with (see kelvinToCss in public/js/light-tile.js), in its
// 0-255 channels. Keep them in step, or a tile changes colour when this value replaces the preview.
const COOL_WHITE = [223, 234, 255]; // ~6500K
const WARM_WHITE = [255, 171, 94]; // ~2000K

/** Approximate on-screen colour of white light at a given temperature. */
export function kelvinToHex(kelvin) {
  const t = clamp((kelvin - 2000) / (6500 - 2000), 0, 1);
  return rgbToHex(...WARM_WHITE.map((warm, i) => (warm + (COOL_WHITE[i] - warm) * t) / 255));
}
