import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDevicePatch, parseGroup, parseHomePatch, parseName, tidyName } from '../../src/documents.js';
import { ValidationError } from '../../src/errors.js';

const devices = {
  lamp: { id: 'lamp', name: 'Lamp', parent: null },
  ring: { id: 'ring', name: 'Lamp ring', parent: 'lamp' },
};
const findDevice = (id) => devices[id];
const refused = (fn, field, message) =>
  assert.throws(
    fn,
    (err) => err instanceof ValidationError && err.field === field && message.test(err.message),
  );

test('a name is tidied: spaces at the ends go, runs of spaces become one', () => {
  assert.equal(parseName('  Reading   lamp '), 'Reading lamp');
});

test('a name of exactly the longest length is accepted', () => {
  assert.equal(parseName('x'.repeat(32)), 'x'.repeat(32));
});

test('missing, empty, non-text and over-long names are refused', () => {
  for (const name of [undefined, '', '   ', 5, null])
    refused(() => parseName(name), 'name', /"name" must be some text/);
  refused(() => parseName('x'.repeat(33)), 'name', /32 characters or fewer/);
});

test('a name containing control characters is refused', () => {
  refused(() => parseName('\u001b[2JLamp'), 'name', /control characters/);
});

test('accents and joined emoji are kept as they are', () => {
  assert.equal(parseName('Küche 👩‍🍳'), 'Küche 👩‍🍳');
});

test('a name a device gives itself is made fit to keep, never refused', () => {
  assert.equal(tidyName(undefined, 'Light 3'), 'Light 3');
  assert.equal(tidyName(7, 'Light 3'), '7');
  assert.equal(tidyName('\u001b[2J', 'Light 3'), '[2J');
  assert.equal(tidyName('x'.repeat(40), 'Light 3'), 'x'.repeat(32));
});

test('a device patch takes the name and nothing else', () => {
  assert.deepEqual(parseDevicePatch({ name: ' Desk ' }), { name: 'Desk' });
  refused(() => parseDevicePatch({ name: 'Desk', state: {} }), 'state', /can only be read/);
  refused(() => parseDevicePatch({ colour: 'red' }), 'colour', /not a field/);
  assert.throws(() => parseDevicePatch([]), /JSON object/);
});

test('a group needs a name, room or zone, and devices that exist and are not parts', () => {
  assert.deepEqual(parseGroup({ name: 'Den', type: 'room', deviceIds: ['lamp', 'lamp'] }, findDevice), {
    id: undefined,
    name: 'Den',
    type: 'room',
    deviceIds: ['lamp'],
  });
  refused(
    () => parseGroup({ name: 'Den', type: 'floor', deviceIds: [] }, findDevice),
    'type',
    /room or zone/,
  );
  refused(() => parseGroup({ name: 'Den', type: 'room' }, findDevice), 'deviceIds', /list/);
  refused(
    () => parseGroup({ name: 'Den', type: 'room', deviceIds: ['lamp', 'ghost'] }, findDevice),
    'deviceIds[1]',
    /no device "ghost"/,
  );
  refused(
    () => parseGroup({ name: 'Den', type: 'room', deviceIds: ['ring'] }, findDevice),
    'deviceIds[0]',
    /part of a lamp/,
  );
  refused(() => parseGroup({ name: '', type: 'room', deviceIds: [] }, findDevice), 'name', /some text/);
});

test('home: the location is kept to two decimals, about a kilometre', () => {
  const home = parseHomePatch({}, { latitude: 43.653226, longitude: -79.383184 });
  assert.deepEqual(home, { latitude: 43.65, longitude: -79.38 });
  assert.deepEqual(parseHomePatch(home, { latitude: null, longitude: null }), {
    latitude: null,
    longitude: null,
  });
});

test('home: out-of-range or half locations, unknown time zones and odd delays are refused', () => {
  refused(() => parseHomePatch({}, { latitude: 91, longitude: 0 }), 'latitude', /-90 to 90/);
  refused(() => parseHomePatch({}, { latitude: 10, longitude: '5' }), 'longitude', /-180 to 180/);
  refused(() => parseHomePatch({}, { latitude: 10 }), 'latitude', /together/);
  refused(() => parseHomePatch({}, { timeZone: 'Mars/Olympus' }), 'timeZone', /time zone/);
  refused(() => parseHomePatch({}, { awayDelayMs: 1000 }), 'awayDelayMs', /60000 to 1800000/);
  refused(() => parseHomePatch({}, { version: '9' }), 'version', /can only be read/);
  refused(() => parseHomePatch({}, { occupied: true }), 'occupied', /can only be read/);
  assert.deepEqual(parseHomePatch({}, { timeZone: 'Europe/London', awayDelayMs: 600000 }), {
    latitude: null,
    longitude: null,
    timeZone: 'Europe/London',
    awayDelayMs: 600000,
  });
});
