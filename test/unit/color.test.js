import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clamp,
  hexToXy,
  kelvinToHex,
  kelvinToMirek,
  mirekToKelvin,
  rgbToHex,
  xyToHex,
} from '../../src/color.js';

const HEX = /^#[0-9a-f]{6}$/;
const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

test('clamp', () => {
  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(clamp(-5, 0, 10), 0);
  assert.equal(clamp(50, 0, 10), 10);
});

test('rgbToHex pads and clamps', () => {
  assert.equal(rgbToHex(1, 0, 0), '#ff0000');
  assert.equal(rgbToHex(0, 0.5, 1), '#0080ff');
  assert.equal(rgbToHex(2, -1, 0.01), '#ff0003');
});

test('hexToXy and back comes out within one step per channel, for colours as the server keeps them', () => {
  for (const hex of [
    '#ff0000',
    '#00ff00',
    '#0000ff',
    '#ffaa00',
    '#3cc8ff',
    '#9b5cff',
    '#ff7a3d',
    '#ffffff',
  ]) {
    const { x, y } = hexToXy(hex);
    const back = channels(xyToHex(x, y));
    channels(hex).forEach((c, i) =>
      assert.ok(Math.abs(back[i] - c) <= 1, `${hex} came back as ${xyToHex(x, y)}`),
    );
  }
});

test('hexToXy: four decimals, as a bridge reports them, and white for black', () => {
  assert.deepEqual(hexToXy('#ffffff'), { x: 0.3227, y: 0.329 });
  assert.deepEqual(hexToXy('#000000'), { x: 0.3127, y: 0.329 });
});

test('kelvin and mirek convert both ways, rounded', () => {
  assert.equal(kelvinToMirek(2000), 500);
  assert.equal(kelvinToMirek(6500), 154);
  assert.equal(mirekToKelvin(153), 6536);
  assert.equal(mirekToKelvin(366), 2732);
});

test('xyToHex: gamut corners come out as the expected colour family', () => {
  const [r1, g1, b1] = channels(xyToHex(0.675, 0.322));
  assert.ok(r1 > g1 && r1 > b1, 'red corner');
  const [r2, g2, b2] = channels(xyToHex(0.17, 0.7));
  assert.ok(g2 > r2 && g2 > b2, 'green corner');
  const [r3, g3, b3] = channels(xyToHex(0.153, 0.048));
  assert.ok(b3 > r3 && b3 > g3, 'blue corner');
});

test('xyToHex: always a valid colour, even for degenerate input', () => {
  assert.equal(xyToHex(0.3, 0), '#ffffff');
  assert.match(xyToHex(0.3127, 0.329), HEX);
  assert.match(xyToHex(0, 1), HEX);
});

test('kelvinToHex: warm is redder than cool, and out-of-range values are clamped', () => {
  const [, , warmBlue] = channels(kelvinToHex(2000));
  const [, , coolBlue] = channels(kelvinToHex(6500));
  assert.ok(coolBlue > warmBlue);
  assert.equal(kelvinToHex(500), kelvinToHex(2000));
  assert.equal(kelvinToHex(20000), kelvinToHex(6500));
});
