import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fit, foldChange, mergeChange, parseChange, unionDescriptors, withLoop } from '../../src/change.js';
import { ValidationError } from '../../src/errors.js';
import { MERGE_CASES } from '../support/merge-cases.js';

/** A colour bulb, as the Hue driver describes one. */
const BULB = {
  on: { type: 'boolean' },
  brightness: { type: 'number', min: 1, max: 100, unit: '%' },
  kelvin: { type: 'number', min: 2000, max: 6535, unit: 'K' },
  color: { type: 'color' },
};
const WHITE = {
  ...BULB,
  kelvin: { type: 'number', min: 2200, max: 6500, unit: 'K' },
  color: { type: 'color', access: 'r' },
};
const PLUG = { on: { type: 'boolean' } };
const STRIP = {
  ...BULB,
  gradient: { type: 'list', of: { type: 'color' }, min: 2, max: 5 },
  effect: { type: 'enum', values: ['none', 'candle', 'fire'] },
};

/** Asserts that parseChange refuses input, naming the field and saying something that matches. */
function refuses(input, descriptors, field, message) {
  assert.throws(
    () => parseChange(input, descriptors, 'actions[0].set'),
    (err) => err instanceof ValidationError && err.field === field && message.test(err.message),
    JSON.stringify(input),
  );
}

test('accepts every writable capability and transitionMs, and passes the values through', () => {
  assert.deepEqual(parseChange({ on: true, brightness: 40, kelvin: 3000, transitionMs: 2000 }, BULB), {
    on: true,
    brightness: 40,
    kelvin: 3000,
    transitionMs: 2000,
  });
  assert.deepEqual(parseChange({ gradient: ['#FF0000', '#00ff00'], effect: 'none' }, STRIP), {
    gradient: ['#ff0000', '#00ff00'],
    effect: 'none',
  });
});

test('a colour keeps its hue and saturation and is brought to full brightness', () => {
  assert.equal(parseChange({ color: '#7F0000' }, BULB).color, '#ff0000');
  assert.equal(parseChange({ color: '#402010' }, BULB).color, '#ff8040');
});

test('black is refused: it has no hue, and off is said with "on"', () => {
  refuses({ color: '#000000' }, BULB, 'actions[0].set.color', /black.*"on": false/);
});

test('rejects bodies that are not objects, and changes with nothing to change', () => {
  for (const input of [null, [], 'on', 5]) refuses(input, BULB, 'actions[0].set', /JSON object/);
  refuses({}, BULB, 'actions[0].set', /Nothing to change/);
  refuses({ transitionMs: 100 }, BULB, 'actions[0].set', /Nothing to change/);
});

test('a key the target lacks, or can only read, is refused by name', () => {
  refuses({ color: '#ff0000' }, PLUG, 'actions[0].set.color', /"color" is not something this can change/);
  refuses({ colour: '#ff0000' }, BULB, 'actions[0].set.colour', /not something/);
  refuses({ color: '#ff0000' }, WHITE, 'actions[0].set.color', /can only be read/);
  refuses({ constructor: 1 }, BULB, 'actions[0].set.constructor', /not something/);
});

test('wrong types and out-of-range values are refused, naming the field and the range', () => {
  refuses({ on: 'yes' }, BULB, 'actions[0].set.on', /true or false/);
  refuses(
    { brightness: 0 },
    BULB,
    'actions[0].set.brightness',
    /^"brightness" must be a whole number from 1 to 100$/,
  );
  refuses({ brightness: 50.5 }, BULB, 'actions[0].set.brightness', /whole number/);
  refuses({ kelvin: 1000 }, BULB, 'actions[0].set.kelvin', /from 2000 to 6535 K$/);
  refuses({ color: 'red' }, BULB, 'actions[0].set.color', /#rrggbb/);
  refuses({ effect: 'disco' }, STRIP, 'actions[0].set.effect', /one of none, candle, fire/);
  refuses({ gradient: ['#ff0000'] }, STRIP, 'actions[0].set.gradient', /2 to 5 colours/);
  refuses({ gradient: ['#ff0000', 'blue'] }, STRIP, 'actions[0].set.gradient[1]', /#rrggbb/);
  refuses({ on: true, transitionMs: -1 }, BULB, 'actions[0].set.transitionMs', /0 to 3600000/);
  refuses({ on: true, transitionMs: 3_600_001 }, BULB, 'actions[0].set.transitionMs', /0 to 3600000/);
});

test('a change names at most one colour source', () => {
  refuses({ color: '#ff0000', kelvin: 3000 }, BULB, 'actions[0].set', /only one of "color" and "kelvin"/);
  refuses({ gradient: ['#ff0000', '#0000ff'], effect: 'fire' }, STRIP, 'actions[0].set', /only one of/);
  assert.deepEqual(parseChange({ color: '#ff0000', effect: 'none' }, STRIP), {
    color: '#ff0000',
    effect: 'none',
  });
});

test('a group can be told any key one of its members can write, over the widest range', () => {
  const union = unionDescriptors([WHITE, BULB, PLUG]);
  assert.deepEqual(union.kelvin, { type: 'number', min: 2000, max: 6535, unit: 'K' });
  assert.deepEqual(union.color, { type: 'color' });
  assert.deepEqual(Object.keys(union), ['on', 'brightness', 'kelvin', 'color']);
  assert.deepEqual(unionDescriptors([WHITE]).color, undefined, 'a read-only colour is not offered');
  const effects = unionDescriptors([STRIP, { effect: { type: 'enum', values: ['none', 'prism'] } }]).effect;
  assert.deepEqual(effects.values, ['none', 'candle', 'fire', 'prism']);
});

test('fit gives each device only what it can take, clamped to its own range', () => {
  const change = { on: true, kelvin: 2000, color: '#ff0000', transitionMs: 400 };
  assert.deepEqual(fit({ on: true, kelvin: 2000, transitionMs: 400 }, WHITE), {
    on: true,
    kelvin: 2200,
    transitionMs: 400,
  });
  assert.deepEqual(fit(change, PLUG), { on: true, transitionMs: 400 });
  assert.equal(fit({ color: '#ff0000', transitionMs: 400 }, PLUG), null, 'nothing left for it');
  assert.equal(fit({ effect: 'prism' }, STRIP), null, 'an effect it does not have');
});

for (const { name, older, newer, merged } of MERGE_CASES) {
  test(`mergeChange: ${name}`, () => {
    assert.deepEqual(mergeChange(older, newer), merged);
  });
}

test('foldChange: the keys sent replace those held, and transitionMs is not state', () => {
  const state = { on: false, brightness: 20, kelvin: 3000, color: '#ffb46b' };
  assert.deepEqual(foldChange(state, { on: true, brightness: 80, transitionMs: 100 }), {
    on: true,
    brightness: 80,
    kelvin: 3000,
    color: '#ffb46b',
  });
});

test('foldChange: a colour source empties the others and moves the swatch to what was sent', () => {
  const strip = {
    on: true,
    kelvin: null,
    color: '#ff0000',
    gradient: ['#ff0000', '#0000ff'],
    effect: 'fire',
  };
  assert.deepEqual(foldChange(strip, { color: '#00ff00' }), {
    on: true,
    kelvin: null,
    color: '#00ff00',
    gradient: null,
    effect: 'none',
  });
  const white = foldChange({ on: true, kelvin: null, color: '#ff0000' }, { kelvin: 2000 });
  assert.equal(white.kelvin, 2000);
  assert.notEqual(white.color, '#ff0000', 'the swatch is that white');
  assert.equal(foldChange(strip, { gradient: ['#123456', '#ffffff'] }).color, '#123456');
  assert.deepEqual(Object.keys(foldChange({ on: true, color: '#ff0000' }, { kelvin: 3000 })), [
    'on',
    'color',
    'kelvin',
  ]);
});

// ---- loop ----------------------------------------------------------------------------

test('the server adds "loop" to every device that can show a colour or a gradient, and to no other', () => {
  assert.deepEqual(withLoop(BULB).loop, { type: 'loop' });
  assert.deepEqual(withLoop(STRIP).loop, { type: 'loop' });
  assert.equal(withLoop(WHITE).loop, undefined, 'a white light cannot loop colours');
  assert.equal(withLoop(PLUG).loop, undefined);
});

test('a loop is 2 to 9 colours, a period of 5 s to an hour and an optional phase; null ends one', () => {
  const LOOPING = withLoop(BULB);
  assert.deepEqual(
    parseChange({ loop: { colors: ['#FF0000', '#000080'], periodMs: 60000, phase: 0.5 } }, LOOPING),
    { loop: { colors: ['#ff0000', '#0000ff'], periodMs: 60000, phase: 0.5 } },
  );
  assert.deepEqual(parseChange({ loop: null }, LOOPING), { loop: null });
  const at = 'actions[0].set.loop';
  refuses({ loop: 'fast' }, LOOPING, at, /must be/);
  refuses({ loop: { colors: ['#ff0000'], periodMs: 6000 } }, LOOPING, `${at}.colors`, /2 to 9 colours/);
  refuses({ loop: { colors: Array(10).fill('#ff0000'), periodMs: 6000 } }, LOOPING, `${at}.colors`, /2 to 9/);
  refuses({ loop: { colors: ['#ff0000', 'red'], periodMs: 6000 } }, LOOPING, `${at}.colors[1]`, /#rrggbb/);
  refuses(
    { loop: { colors: ['#ff0000', '#00ff00'], periodMs: 4999 } },
    LOOPING,
    `${at}.periodMs`,
    /5000 to 3600000/,
  );
  refuses(
    { loop: { colors: ['#ff0000', '#00ff00'], periodMs: 6000, phase: 2 } },
    LOOPING,
    `${at}.phase`,
    /0 to 1/,
  );
  refuses(
    { loop: { colors: ['#ff0000', '#00ff00'], periodMs: 6000, speed: 1 } },
    LOOPING,
    `${at}.speed`,
    /not part/,
  );
  refuses({ loop: null, color: '#ff0000', kelvin: 2700 }, LOOPING, 'actions[0].set', /one of/);
  refuses(
    { loop: { colors: ['#ff0000', '#00ff00'], periodMs: 6000 }, color: '#ff0000' },
    LOOPING,
    'actions[0].set',
    /one of/,
  );
});

test('a loop is not folded into state: the animator says what runs', () => {
  assert.deepEqual(foldChange({ on: true, loop: null }, { loop: { colors: [], periodMs: 1 } }), {
    on: true,
    loop: null,
  });
});
