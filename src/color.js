// Colour conversions shared by drivers. All RGB channels are 0-1 unless noted.

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function rgbToHex(r, g, b) {
  const channel = (v) =>
    clamp(Math.round(v * 255), 0, 255)
      .toString(16)
      .padStart(2, '0');
  return `#${channel(r)}${channel(g)}${channel(b)}`;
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

/** Hue reports xy to four decimals; more would only look like precision. */
const XY_DECIMALS = 4;

/**
 * "#rrggbb" to CIE xy, through the same wide-gamut matrix as xyToHex (Signify's), so a colour sent
 * and read back comes out within a step of itself. The bridge clamps it to what the lamp can show.
 * @returns {{x: number, y: number}}
 */
export function hexToXy(hex) {
  const n = parseInt(hex.slice(1), 16);
  const linear = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const v = c / 255;
    return v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92;
  });
  const [r, g, b] = linear;
  const X = r * 0.664511 + g * 0.154324 + b * 0.162028;
  const Y = r * 0.283881 + g * 0.668433 + b * 0.047685;
  const Z = r * 0.000088 + g * 0.07231 + b * 0.986039;
  const sum = X + Y + Z;
  // Black has no chromaticity; the white point stands in for it.
  if (sum === 0) return { x: 0.3127, y: 0.329 };
  const round = (v) => Number(v.toFixed(XY_DECIMALS));
  return { x: round(X / sum), y: round(Y / sum) };
}

/** Kelvin and mirek (micro reciprocal degrees, what Hue and Zigbee speak) are each a million over the other. */
export const kelvinToMirek = (kelvin) => Math.round(1e6 / kelvin);
export const mirekToKelvin = (mirek) => Math.round(1e6 / mirek);

// The same two whites the page previews with (see kelvinToCss in public/js/light-tile.js), in its
// 0-255 channels. Keep them in step, or a tile changes colour when this value replaces the preview.
const COOL_WHITE = [223, 234, 255]; // ~6500K
const WARM_WHITE = [255, 171, 94]; // ~2000K

/** Approximate on-screen colour of white light at a given temperature. */
export function kelvinToHex(kelvin) {
  const t = clamp((kelvin - 2000) / (6500 - 2000), 0, 1);
  return rgbToHex(...WARM_WHITE.map((warm, i) => (warm + (COOL_WHITE[i] - warm) * t) / 255));
}

const toLinear = (c) => {
  const v = c / 255;
  return v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92;
};
const toGamma = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

/**
 * The colour a fraction `t` of the way from `a` to `b`, mixed in linear light as lamps mix it (so
 * red to green passes through yellow, not brown). Scaled so its largest channel is 255, as the
 * server keeps every colour.
 */
export function mix(a, b, t) {
  const channels = (hex) => [1, 3, 5].map((i) => toLinear(parseInt(hex.slice(i, i + 2), 16)));
  const from = channels(a);
  const to = channels(b);
  const linear = from.map((c, i) => c + (to[i] - c) * t);
  const max = Math.max(...linear, 1e-9);
  return rgbToHex(...linear.map((c) => toGamma(c / max)));
}
