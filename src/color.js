import chroma from 'chroma-js';

/** An error the API answers with this status and code; the message is shown to a person. */
export const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });

/** Hue and saturation only, at full value: brightness is a setting of its own. */
export const vivid = (hex) => chroma(hex).set('hsv.v', 1).hex();
export const kelvinToHex = (kelvin) => chroma.temperature(kelvin).hex();
/** A random scene's colours: a few vivid ones that are neighbours on the colour wheel, from anywhere on it. */
export function neighbours(count = 4, random = Math.random) {
  const [from, arc] = [random() * 360, 60 + random() * 90];
  const hue = (n) => (from + (arc * n) / (count - 1)) % 360;
  return Array.from({ length: count }, (_, n) => chroma.hsv(hue(n), 1, 1).hex());
}
export const rgb = (hex) => chroma(hex).rgb();

const toLinear = (c) => (c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92);
const toGamma = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

/** A colour as CIE xy, the form Hue and Zigbee bulbs take it in (Philips' wide-gamut matrix). */
export function hexToXy(hex) {
  const [r, g, b] = rgb(hex).map((c) => toLinear(c / 255));
  const X = r * 0.664511 + g * 0.154324 + b * 0.162028;
  const Y = r * 0.283881 + g * 0.668433 + b * 0.047685;
  const Z = r * 0.000088 + g * 0.07231 + b * 0.986039;
  const sum = X + Y + Z || 1;
  return { x: Number((X / sum).toFixed(4)), y: Number((Y / sum).toFixed(4)) };
}

/** A colour as hue (0-360) and saturation (0-100), the form other Zigbee bulbs take it in. */
export function hexToHs(hex) {
  const [hue, saturation] = chroma(hex).hsv();
  return { hue: Math.round(hue || 0), saturation: Math.round(saturation * 100) };
}
export const hsToHex = (hue, saturation = 100) => chroma.hsv(hue, saturation / 100, 1).hex();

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
  return chroma(linear.map((v) => 255 * toGamma(Math.max(0, v / max)))).hex();
}
