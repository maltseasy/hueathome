import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  brightnessFrame,
  colorMessage,
  colourFrame,
  frame,
  MAX_FRAMES,
  partPowerFrame,
  powerOnFrame,
  ptRealMessages,
  sceneFrame,
  segmentFrames,
  speedFrame,
} from '../../src/drivers/govee/govee-frames.js';

/** The meaningful bytes of a frame, as hex; the zero padding and the check byte are tested apart. */
const head = (bytes, length) => bytes.subarray(0, length).toString('hex');

test('ripple on matches the frame captured from the real lamp', () => {
  assert.equal(partPowerFrame('ripple', true).toString('base64'), 'MzABAQAAAAAAAAAAAAAAAAAAAAM=');
});

test('a frame is 20 bytes: payload, zero padding, and the XOR of the first 19 last', () => {
  const bytes = frame([0x05, 0x2c, 0x02, 0x01, 0xff, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00]);
  assert.equal(bytes.length, 20);
  assert.equal(bytes[0], 0x33);
  assert.deepEqual([...bytes.subarray(12, 19)], [0, 0, 0, 0, 0, 0, 0]);
  let check = 0;
  for (const byte of bytes.subarray(0, 19)) check ^= byte;
  assert.equal(bytes[19], check);
});

const CASES = [
  ['power on', powerOnFrame(), 3, '330101'],
  ['ring off', partPowerFrame('ring', false), 4, '33300200'],
  ['lower on', partPowerFrame('lower', true), 4, '33300301'],
  ['ripple colour', colourFrame('ripple', { color: '#ff8000' }), 10, '33052c0101ff80000000'],
  ['ripple brightness', brightnessFrame('ripple', 40), 6, '33052c010228'],
  ['ripple speed', speedFrame(60), 6, '33052c01033c'],
  ['ring segment 1 red', colourFrame('ring', { color: '#ff0000' }, 0x01), 12, '33052c0201ff000000000100'],
  ['ring brightness', brightnessFrame('ring', 100), 8, '33052c020264ff00'],
  ['lower 2700 K', colourFrame('lower', { kelvin: 2700 }), 7, '33052c03010a8c'],
  ['lower brightness', brightnessFrame('lower', 1), 6, '33052c030201'],
  ['scene 3', sceneFrame(3), 5, '3305040300'],
  ['scene 99', sceneFrame(99), 5, '3305046300'],
];

for (const [name, bytes, length, expected] of CASES) {
  test(`${name} is ${expected}`, () => assert.equal(head(bytes, length), expected));
}

test('a white on a colour part carries its swatch and the kelvin, high byte first', () => {
  const bytes = colourFrame('ripple', { kelvin: 2700 });
  assert.equal(head(bytes, 5), '33052c0101');
  assert.equal(head(bytes.subarray(8), 2), '0a8c');
});

test('ring segments that share a colour share one frame through the mask', () => {
  const red = '#ff0000';
  const blue = '#0000ff';
  const frames = segmentFrames([red, red, blue, blue, red, red, blue, blue]);
  assert.equal(frames.length, 2);
  assert.equal(frames[0][10].toString(16), '33'); // segments 1, 2, 5, 6
  assert.equal(frames[1][10].toString(16), 'cc'); // segments 3, 4, 7, 8
});

test('more than twelve frames go out as several datagrams, twelve at most in each', () => {
  const frames = Array.from({ length: 14 }, () => powerOnFrame());
  const messages = ptRealMessages(frames);
  assert.deepEqual(
    messages.map((m) => m.msg.data.command.length),
    [MAX_FRAMES, 2],
  );
  assert.equal(messages[0].msg.cmd, 'ptReal');
});

test('a whole-lamp white sets the kelvin, which the lamp prefers to the colour', () => {
  assert.deepEqual(colorMessage({ kelvin: 4000 }).msg.data.colorTemInKelvin, 4000);
  assert.deepEqual(colorMessage({ color: '#00ff00' }).msg.data, {
    color: { r: 0, g: 255, b: 0 },
    colorTemInKelvin: 0,
  });
});
