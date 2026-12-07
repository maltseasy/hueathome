import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPrivateIpv4, lanAddress } from '../../src/drivers/govee/govee-lan.js';
import { newLamp } from '../../src/drivers/govee/govee-model.js';
import { plan } from '../../src/drivers/govee/govee-plan.js';

const lamp = () => ({
  ...newLamp({ device: 'AA:BB:CC:DD:EE:FF:00:11', sku: 'H60B0', ip: '192.168.1.30' }),
  on: true,
});
/** The meaningful bytes of each frame of a ptReal message. */
const frames = (message, length = 12) =>
  message.msg.data.command.map((text) => Buffer.from(text, 'base64').subarray(0, length).toString('hex'));

test('a lamp white goes to every lit part: the ring as a colour with kelvin, the lower light as white', () => {
  const held = lamp();
  const { messages, changed } = plan(held, null, { kelvin: 2700 }, 0);
  assert.equal(messages.length, 1);
  assert.deepEqual(frames(messages[0], 7), ['33052c0201fab5', '33052c03010a8c']);
  assert.deepEqual([...changed], ['ring', 'lower']);
  assert.equal(held.parts.ripple.kelvin, null, 'the ripple is off and left alone');
});

test('a lamp colour leaves the white-only lower light alone', () => {
  const { messages } = plan(lamp(), null, { color: '#00ff00' }, 0);
  assert.deepEqual(frames(messages[0], 5), ['33052c0201']);
});

test('a scene is one frame, and the lamp then shows no single colour', () => {
  const held = lamp();
  const { messages } = plan(held, null, { effect: 'rainbow' }, 0);
  assert.deepEqual(frames(messages[0], 5), ['3305040300']);
  assert.equal(held.effect, 'rainbow');
  assert.equal(held.color, null);
});

test('a colour set on one part ends the lamp colour and its scene', () => {
  const held = { ...lamp(), effect: 'moonlight' };
  const { changed } = plan(held, 'ring', { color: '#ff0000' }, 0);
  assert.equal(held.effect, 'none');
  assert.ok(changed.has('lamp'));
});

test('lighting the ripple as a third part drops the lower light and keeps the ring, as the lamp does', () => {
  const held = lamp();
  held.parts.ring.litAt = 1000;
  held.parts.lower.litAt = 2000;
  plan(held, 'ripple', { on: true }, 3000);
  assert.deepEqual(
    ['ripple', 'ring', 'lower'].map((part) => held.parts[part].on),
    [true, true, false],
  );
});

test('lighting the ring as a third part drops the one lit longest, as the lamp has no rule for it', () => {
  const held = lamp();
  Object.assign(held.parts.ring, { on: false });
  Object.assign(held.parts.ripple, { on: true, litAt: 1000 });
  Object.assign(held.parts.lower, { on: true, litAt: 2000 });
  plan(held, 'ring', { on: true }, 3000);
  assert.deepEqual(
    ['ripple', 'ring', 'lower'].map((part) => held.parts[part].on),
    [false, true, true],
  );
});

test('only private IPv4 literals are believed as a lamp address', () => {
  for (const ok of ['10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.30'])
    assert.ok(isPrivateIpv4(ok), ok);
  for (const no of ['8.8.8.8', '100.64.0.10', '127.0.0.1', '172.32.0.1', '192.168.1.300', 'lamp.local', 7])
    assert.ok(!isPrivateIpv4(no), String(no));
});

test('scans go out of the home network interface, never Tailscale or loopback', () => {
  const interfaces = {
    lo0: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }],
    utun4: [{ family: 'IPv4', internal: false, address: '100.64.0.10' }],
    en0: [
      { family: 'IPv6', internal: false, address: 'fe80::1' },
      { family: 'IPv4', internal: false, address: '192.168.1.12' },
    ],
  };
  assert.equal(lanAddress(interfaces), '192.168.1.12');
  assert.equal(lanAddress({ lo0: interfaces.lo0 }), null);
});
