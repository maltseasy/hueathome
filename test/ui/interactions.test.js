// Everything a person can do on the page, and what happens when they do.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  automationHome,
  bridgeDown,
  cardParts,
  closePages,
  controls,
  errorAnswer,
  fancyHome,
  home,
  mount,
  tick,
  unpaired,
  until,
  LOOP,
  sceneHome,
} from '../support/page.js';

afterEach(closePages);

const settle = () => tick(30);

// ---- lights -----------------------------------------------------------------------

test('tapping the top of a tile toggles power, and the tile looks it at once', async () => {
  const p = await mount(home());
  const tile = p.tile('Desk lamp');
  tile.querySelector('.tile-name').click();
  assert.equal(tile.classList.contains('is-on'), false);
  assert.equal(controls(tile).status.textContent, 'Off');
  tile.querySelector('.swatch').click();
  await settle();
  assert.deepEqual(p.server.actions, [
    [{ device: 'desk', set: { on: false } }],
    [{ device: 'desk', set: { on: true } }],
  ]);
});

test('using the switch itself sends exactly one command', async () => {
  const p = await mount(home());
  p.input(controls(p.tile('Ceiling')).power, true);
  await settle();
  assert.deepEqual(p.server.actions, [[{ device: 'ceiling', set: { on: true } }]]);
});

test('switching a plain plug', async () => {
  const p = await mount(home());
  p.input(controls(p.tile('Plug')).power, false);
  await settle();
  assert.deepEqual(p.server.actions, [[{ device: 'plug', set: { on: false } }]]);
});

test('tapping an unreachable tile does nothing', async () => {
  const p = await mount(home());
  p.tile('Hallway').querySelector('.tile-head').click();
  await settle();
  assert.deepEqual(p.server.requests, []);
});

test('"…" on a tile opens its sheet and does not switch the light', async () => {
  const p = await mount(home());
  const sheet = p.openSheet(p.tile('Desk lamp'));
  assert.equal(sheet.querySelector('.sheet-title').textContent, 'Desk lamp');
  await settle();
  assert.deepEqual(p.server.requests, []);
});
test('brightness on a light that is on: status and fill follow, the value is sent alone', async () => {
  const p = await mount(home());
  const c = controls(p.tile('Desk lamp'));
  p.input(c.brightness, 70);
  assert.equal(c.status.textContent, '70%');
  await settle();
  assert.deepEqual(p.server.actions, [[{ device: 'desk', set: { brightness: 70 } }]]);
});

test('touching a light that is off sends "on": true with what was touched', async () => {
  const p = await mount(home());
  const tile = p.tile('Ceiling');
  p.input(controls(tile).brightness, 30);
  assert.ok(tile.classList.contains('is-on'));
  p.input(controls(tile).brightness, 35);
  await settle();
  assert.deepEqual(p.server.actions, [
    [{ device: 'ceiling', set: { on: true, brightness: 30 } }],
    [{ device: 'ceiling', set: { brightness: 35 } }],
  ]);
});
test('in the sheet, touching a light that is off sends "on": true once, then values alone', async () => {
  const state = home();
  state.devices[1].state.on = false;
  const p = await mount(state);
  p.openSheet(p.tile('Desk lamp'));
  p.sheetButton('Blue').click();
  await settle();
  p.input(p.sheetField('Brightness').querySelector('input'), 20);
  await settle();
  assert.deepEqual(p.server.actions, [
    [{ device: 'desk', set: { on: true, color: '#4d7cff' } }],
    [{ device: 'desk', set: { brightness: 20 } }],
  ]);
});
test('dragging a slider: requests never overlap and what waits is merged into the last value', async () => {
  const p = await mount(home());
  p.server.delayMs = 15;
  const slider = controls(p.tile('Desk lamp')).brightness;
  for (const value of [10, 20, 30, 40, 50]) p.input(slider, value);
  await until(() => p.server.inFlight === 0 && p.server.actions.length === 2);
  assert.equal(p.server.maxInFlight, 1);
  assert.deepEqual(p.server.actions, [
    [{ device: 'desk', set: { brightness: 10 } }],
    [{ device: 'desk', set: { brightness: 50 } }],
  ]);
});

test('the wheel and then the white slider while a request is in flight send only kelvin', async () => {
  const p = await mount(home());
  p.server.delayMs = 15;
  p.openSheet(p.tile('Desk lamp'));
  p.input(p.sheetField('Brightness').querySelector('input'), 60);
  p.wheel([[100, 0]]);
  p.sheetButton('White').click();
  p.input(p.sheetField('Temperature').querySelector('input'), 3000);
  await until(() => p.server.inFlight === 0 && p.server.actions.length === 2);
  assert.deepEqual(p.server.actions[1], [{ device: 'desk', set: { kelvin: 3000 } }]);
});
test('changes to different lights are sent independently', async () => {
  const p = await mount(home());
  p.server.delayMs = 20;
  p.input(controls(p.tile('Desk lamp')).brightness, 20);
  p.input(controls(p.tile('Plug')).power, false);
  await tick(5);
  assert.equal(p.server.inFlight, 2);
});

// ---- holding values against live updates ----------------------------------------------

test('a control you just changed is not snapped back by a stale update', async () => {
  const p = await mount(home());
  const c = controls(p.tile('Desk lamp'));
  p.input(c.brightness, 90);
  p.server.updateDevice('desk', { brightness: 40 });
  assert.equal(c.brightness.value, '90');
});

test('controls you did not touch keep following updates while another is held', async () => {
  const p = await mount(home());
  const c = controls(p.tile('Desk lamp'));
  p.input(c.brightness, 90);
  p.server.updateDevice('desk', { brightness: 40, on: false });
  assert.equal(c.power.checked, false);
});

test('once the hold runs out, the real state shows even if no update arrives', async () => {
  const p = await mount(home(), { holdMs: 20 });
  const c = controls(p.tile('Desk lamp'));
  p.input(c.brightness, 90);
  await until(() => c.brightness.value === '40');
});

test('a slider under a resting finger does not jump when an update streams in', async () => {
  const p = await mount(home());
  const slider = controls(p.tile('Desk lamp')).brightness;
  const fire = p.finger(slider);
  fire('pointerdown', [100, 10]);
  p.server.updateDevice('desk', { brightness: 5 });
  assert.equal(slider.value, '40');
  fire('pointercancel', [100, 10]);
  p.server.updateDevice('desk', { brightness: 6 });
  assert.equal(slider.value, '6');
});

test('stream events while a sheet or form is open do not rebuild or clear it', async () => {
  const state = home();
  state.integrations = bridgeDown().integrations;
  const p = await mount(state);
  const box = p.card('Philips Hue').querySelector('input');
  p.type(box, '10.0.0.9');
  const sheet = p.openSheet(p.tile('Desk lamp'));
  const content = sheet.querySelector('.light-sheet');
  const name = sheet.querySelector('.sheet-section input[type=text]');
  p.type(name, 'Desk');
  const brightness = p.sheetField('Brightness').querySelector('input');
  p.input(brightness, 90);
  p.server.updateDevice('desk', { brightness: 12, color: '#00ff00' });
  p.server.updateIntegration({ ...bridgeDown().integrations[0], message: 'Still trying.' });
  assert.equal(p.card('Philips Hue').querySelector('input'), box);
  assert.equal(box.value, '10.0.0.9');
  assert.equal(p.sheet.querySelector('.light-sheet'), content);
  assert.equal(name.value, 'Desk');
  assert.equal(brightness.value, '90');
});
// ---- touch sliders ---------------------------------------------------------------

test('dragging sideways from anywhere on a slider sets it to where the finger is', async () => {
  const p = await mount(home());
  const slider = controls(p.tile('Desk lamp')).brightness;
  p.touch(slider, [
    [20, 10],
    [60, 10],
    [100, 10],
  ]);
  assert.equal(slider.value, '51');
  await settle();
  assert.equal(p.server.actions.at(-1)[0].set.brightness, 51);
});

test('touch-down alone changes nothing; a tap jumps to that spot', async () => {
  const p = await mount(home());
  const slider = controls(p.tile('Desk lamp')).brightness;
  p.touch(slider, [[150, 10]], { end: null });
  assert.equal(slider.value, '40');
  p.touch(slider, [[150, 10]]);
  assert.equal(slider.value, '75');
});

test('a touch that turns into a scroll changes nothing', async () => {
  const p = await mount(home());
  const slider = controls(p.tile('Desk lamp')).brightness;
  p.touch(
    slider,
    [
      [100, 10],
      [102, 60],
    ],
    { end: 'pointercancel' },
  );
  assert.equal(slider.value, '40');
  await settle();
  assert.deepEqual(p.server.requests, []);
});

test('touching the slider of an unreachable light does nothing', async () => {
  const p = await mount(home());
  const slider = controls(p.tile('Hallway')).brightness;
  p.touch(slider, [
    [10, 10],
    [150, 10],
  ]);
  await settle();
  assert.deepEqual(p.server.requests, []);
});

// ---- rooms, zones and All off ----------------------------------------------------------

test('room switch off: one group action, and all its lights look off at once', async () => {
  const p = await mount(home());
  p.input(controls(p.room('Bedroom')).power, false);
  assert.equal(p.tile('Desk lamp').classList.contains('is-on'), false);
  assert.equal(controls(p.room('Bedroom')).status.textContent, 'All off');
  await settle();
  assert.deepEqual(p.server.actions, [[{ group: 'bedroom', set: { on: false } }]]);
});

test('room switch on: every reachable light in it looks on', async () => {
  const p = await mount(home());
  p.input(controls(p.room('Bedroom')).power, false);
  p.input(controls(p.room('Bedroom')).power, true);
  assert.ok(p.tile('Ceiling').classList.contains('is-on'));
  assert.equal(controls(p.room('Bedroom')).status.textContent, 'All 2 on');
});

test('room brightness while some are on: sent alone, and only the lit lights follow', async () => {
  const p = await mount(home());
  p.input(controls(p.room('Bedroom')).brightness, 70);
  assert.equal(controls(p.tile('Desk lamp')).brightness.value, '70');
  assert.equal(p.tile('Ceiling').classList.contains('is-on'), false);
  assert.equal(controls(p.tile('Ceiling')).brightness.value, '80');
  await settle();
  assert.deepEqual(p.server.actions, [[{ group: 'bedroom', set: { brightness: 70 } }]]);
});

test('room brightness while all are off sends "on": true, and every light shows it', async () => {
  const state = home();
  state.devices[1].state.on = false;
  const p = await mount(state);
  p.input(controls(p.room('Bedroom')).brightness, 25);
  assert.equal(controls(p.room('Bedroom')).status.textContent, 'All 2 on');
  assert.equal(controls(p.tile('Ceiling')).status.textContent, '25%');
  await settle();
  assert.deepEqual(p.server.actions, [[{ group: 'bedroom', set: { on: true, brightness: 25 } }]]);
});

test('switching off the last lit light in a room switches the room off', async () => {
  const p = await mount(home());
  p.input(controls(p.tile('Desk lamp')).power, false);
  assert.equal(controls(p.room('Bedroom')).power.checked, false);
  p.input(controls(p.tile('Ceiling')).power, true);
  assert.equal(controls(p.room('Bedroom')).power.checked, true);
});

test('a room slider follows its lights as updates stream in', async () => {
  const p = await mount(home());
  p.server.updateDevice('ceiling', { on: true, brightness: 20 });
  assert.equal(controls(p.room('Bedroom')).brightness.value, '30');
});

test('zone switch and slider send group actions for the zone', async () => {
  const p = await mount(home());
  p.input(controls(p.room('Upstairs')).brightness, 55);
  p.input(controls(p.room('Upstairs')).power, false);
  await settle();
  assert.deepEqual(p.server.actions, [
    [{ group: 'upstairs', set: { brightness: 55 } }],
    [{ group: 'upstairs', set: { on: false } }],
  ]);
});

test('"All off" switches off every light (not plugs) through the group "all"', async () => {
  const state = home();
  state.devices[0].state.on = true;
  const p = await mount(state);
  p.$('#all-off').click();
  assert.equal(
    p
      .$$('.tile.is-on')
      .map((t) => t.querySelector('.tile-name').textContent)
      .join(),
    'Plug',
  );
  assert.equal(controls(p.room('Bedroom')).power.checked, false);
  await settle();
  assert.deepEqual(p.server.actions, [[{ group: 'all', set: { on: false } }]]);
});

// ---- moving lights between rooms by dragging ----------------------------------------

const PICK_UP_MS = 20;
const writes = (p) => p.server.requests.filter((r) => r.method !== 'GET');
const lifted = (p) => Boolean(p.$('.tile-ghost'));
const looseSection = (p) => p.$('.home [data-drop=""]');

test('holding a tile and dropping it on another room moves the light there, without switching it', async () => {
  const p = await mount(home(), { pickUpMs: PICK_UP_MS });
  const fire = p.pointerOn(p.tile('Desk lamp'));
  fire('pointerdown');
  await tick(PICK_UP_MS + 10);
  assert.ok(lifted(p));
  fire('pointermove', p.room('Office'));
  fire('pointerup', p.room('Office'));
  p.tile('Desk lamp').querySelector('.tile-name').click();
  await settle();
  assert.deepEqual(writes(p), [
    { method: 'PATCH', path: '/api/v1/groups/office', body: { deviceIds: ['plug', 'desk'] } },
  ]);
  assert.equal(lifted(p), false);
});

test('dropping a tile on "Other lights" takes the light out of its room', async () => {
  const p = await mount(home(), { pickUpMs: PICK_UP_MS });
  const fire = p.pointerOn(p.tile('Ceiling'));
  fire('pointerdown');
  await tick(PICK_UP_MS + 10);
  fire('pointermove', looseSection(p).querySelector('.section-title'));
  fire('pointerup', looseSection(p).querySelector('.section-title'));
  await settle();
  assert.deepEqual(writes(p), [
    { method: 'PATCH', path: '/api/v1/groups/bedroom', body: { deviceIds: ['desk'] } },
  ]);
});

test('a light in no room can be dragged into a room', async () => {
  const p = await mount(home(), { pickUpMs: PICK_UP_MS });
  const fire = p.pointerOn(p.tile('Hallway'));
  fire('pointerdown');
  await tick(PICK_UP_MS + 10);
  fire('pointermove', p.room('Bedroom'));
  fire('pointerup', p.room('Bedroom'));
  await settle();
  assert.deepEqual(writes(p), [
    { method: 'PATCH', path: '/api/v1/groups/bedroom', body: { deviceIds: ['desk', 'ceiling', 'hall'] } },
  ]);
});

test('a finger that moves before the hold is up is scrolling: nothing lifts', async () => {
  const p = await mount(home(), { pickUpMs: PICK_UP_MS });
  const fire = p.pointerOn(p.tile('Desk lamp'));
  fire('pointerdown');
  const move = fire('pointermove', p.room('Office'));
  await tick(PICK_UP_MS + 10);
  fire('pointerup', p.room('Office'));
  await settle();
  assert.equal(lifted(p), false);
  assert.equal(move.defaultPrevented, false);
  assert.deepEqual(writes(p), []);
});

test('a mouse drags a tile straight away, with no hold', async () => {
  const p = await mount(home(), { pickUpMs: 60_000 });
  const fire = p.pointerOn(p.tile('Desk lamp'), 'mouse');
  fire('pointerdown');
  fire('pointermove', p.room('Office'));
  assert.ok(lifted(p));
  fire('pointerup', p.room('Office'));
  await settle();
  assert.equal(writes(p)[0].path, '/api/v1/groups/office');
});

test('dropping a tile back on its own room, outside any room, or pressing Escape changes nothing', async () => {
  const p = await mount(home(), { pickUpMs: PICK_UP_MS });
  const desk = p.tile('Desk lamp');
  for (const end of ['own room', 'nowhere', 'Escape']) {
    const fire = p.pointerOn(desk);
    fire('pointerdown');
    await tick(PICK_UP_MS + 10);
    if (end === 'own room') fire('pointerup', p.room('Bedroom'));
    if (end === 'nowhere') fire('pointerup', null);
    if (end === 'Escape') {
      fire('pointermove', p.room('Office'));
      p.doc.dispatchEvent(new p.window.KeyboardEvent('keydown', { key: 'Escape' }));
      assert.equal(lifted(p), false, end);
      fire('pointerup', p.room('Office'));
    }
    assert.equal(lifted(p), false, end);
  }
  await settle();
  assert.deepEqual(writes(p), []);
});

test('a quick tap on a tile still switches it, and a resting finger on the slider lifts nothing', async () => {
  const p = await mount(home(), { pickUpMs: PICK_UP_MS });
  const fire = p.pointerOn(p.tile('Desk lamp'));
  fire('pointerdown');
  fire('pointerup');
  p.tile('Desk lamp').querySelector('.tile-name').click();
  const slider = p.finger(controls(p.tile('Desk lamp')).brightness);
  slider('pointerdown', [100, 10]);
  await tick(PICK_UP_MS + 10);
  slider('pointercancel', [100, 10]);
  await settle();
  assert.equal(lifted(p), false);
  assert.deepEqual(p.server.actions, [[{ device: 'desk', set: { on: false } }]]);
});

test('a room that refuses the light shows why', async () => {
  const p = await mount(home(), { pickUpMs: PICK_UP_MS });
  p.server.handler = ({ method }) =>
    method === 'PATCH' ? errorAnswer(409, 'conflict', 'Office was just deleted.') : undefined;
  const fire = p.pointerOn(p.tile('Desk lamp'));
  fire('pointerdown');
  await tick(PICK_UP_MS + 10);
  fire('pointerup', p.room('Office'));
  await settle();
  assert.equal(p.$('#toast').textContent, 'Office was just deleted.');
});

// ---- failures -------------------------------------------------------------------

test('a failed command shows the message and releases the control to the real state', async () => {
  const p = await mount(home());
  p.server.handler = () =>
    errorAnswer(504, 'device_unreachable', 'Desk lamp did not respond. Check that it has power.');
  const c = controls(p.tile('Desk lamp'));
  p.input(c.brightness, 90);
  await until(() => !p.$('#toast').hidden);
  assert.equal(p.$('#toast').textContent, 'Desk lamp did not respond. Check that it has power.');
  assert.equal(c.brightness.value, '40');
  p.server.updateDevice('desk', { brightness: 41 });
  assert.equal(c.brightness.value, '41');
});

test('a room action where one light failed says which, and the room shows the real state', async () => {
  const p = await mount(home());
  p.server.handler = () => ({
    body: {
      results: [
        { action: 0, device: 'desk', ok: true },
        {
          action: 0,
          device: 'ceiling',
          ok: false,
          error: { code: 'device_unreachable', message: 'Ceiling did not respond. Check that it has power.' },
        },
      ],
    },
  });
  p.input(controls(p.room('Bedroom')).power, false);
  await until(() => !p.$('#toast').hidden);
  assert.equal(p.$('#toast').textContent, 'Ceiling did not respond. Check that it has power.');
  assert.equal(controls(p.room('Bedroom')).power.checked, true);
});

test('the server unreachable for a command says so in plain words', async () => {
  const p = await mount(home());
  p.server.handler = () => {
    throw new TypeError('Failed to fetch');
  };
  p.input(controls(p.tile('Plug')).power, false);
  await until(() => !p.$('#toast').hidden);
  assert.equal(p.$('#toast').textContent, "Can't reach the server. Check this device is online.");
});

test('tapping the error message dismisses it', async () => {
  const p = await mount(home());
  p.server.handler = () => errorAnswer(502, 'device_refused', 'The bridge refused.');
  p.input(controls(p.tile('Plug')).power, false);
  await until(() => !p.$('#toast').hidden);
  p.$('#toast').click();
  assert.equal(p.$('#toast').hidden, true);
});

// ---- the sheet: opening and closing ---------------------------------------------------

test('opening the sheet moves focus into it and makes the page behind inert', async () => {
  const p = await mount(home());
  const more = controls(p.tile('Desk lamp')).more;
  more.focus();
  const sheet = p.openSheet(p.tile('Desk lamp'));
  assert.ok(sheet.contains(p.doc.activeElement));
  assert.ok(p.$('.app').hasAttribute('inert'));
  assert.equal(p.$('.sheet-layer').hidden, false);
});

test('Done closes the sheet and puts focus back on "…"', async () => {
  const p = await mount(home());
  const more = controls(p.tile('Desk lamp')).more;
  more.focus();
  p.openSheet(p.tile('Desk lamp'));
  p.sheetButton('Done').click();
  assert.equal(p.sheet, undefined);
  assert.equal(p.$('.app').hasAttribute('inert'), false);
  assert.equal(p.doc.activeElement, more);
});

test('Escape closes the sheet', async () => {
  const p = await mount(home());
  p.openSheet(p.tile('Desk lamp'));
  p.key(p.sheet.querySelector('.wheel-handle'), 'Escape');
  assert.equal(p.sheet, undefined);
});

test('tapping the backdrop closes the sheet', async () => {
  const p = await mount(home());
  p.openSheet(p.tile('Desk lamp'));
  p.$('.sheet-backdrop').click();
  assert.equal(p.sheet, undefined);
});

test('a light removed elsewhere closes its open sheet', async () => {
  const p = await mount(home());
  p.openSheet(p.tile('Desk lamp'));
  p.server.change('devices', 'desk', null);
  assert.equal(p.sheet, undefined);
  assert.equal(p.$('.app').hasAttribute('inert'), false);
});

test('a live update changes the open sheet in place: its title and values follow', async () => {
  const p = await mount(home());
  const sheet = p.openSheet(p.tile('Desk lamp'));
  const content = sheet.querySelector('.light-sheet');
  p.server.updateDevice('desk', { brightness: 77, color: '#00ff00' }, { name: 'Reading lamp' });
  assert.equal(sheet.querySelector('.sheet-title').textContent, 'Reading lamp');
  assert.equal(sheet.querySelector('.light-sheet'), content);
  assert.equal(p.sheetField('Brightness').querySelector('input').value, '77');
  assert.equal(sheet.querySelector('.wheel-handle').getAttribute('aria-valuenow'), '120');
});

// ---- the sheet: colour wheel, white, effects ----------------------------------------------

test('wheel: touch-down alone sets nothing; a tap sets the colour on release', async () => {
  const p = await mount(home());
  p.openSheet(p.tile('Desk lamp'));
  p.wheel([[200, 100]], { end: null });
  await settle();
  assert.deepEqual(p.server.actions, []);
  p.wheel([[200, 100]]);
  await settle();
  assert.deepEqual(p.server.actions, [[{ device: 'desk', set: { color: '#80ff00' } }]]);
});

test('wheel: a drag sets nothing until the finger has moved 8px, then follows it', async () => {
  const p = await mount(home());
  p.openSheet(p.tile('Desk lamp'));
  p.wheel(
    [
      [100, 100],
      [104, 100],
    ],
    { end: null },
  );
  await settle();
  assert.deepEqual(p.server.actions, []);
  p.wheel([
    [100, 100],
    [150, 100],
    [200, 100],
  ]);
  await settle();
  assert.deepEqual(p.server.actions[0], [{ device: 'desk', set: { color: '#bfff80' } }]);
  assert.deepEqual(p.server.actions.at(-1), [{ device: 'desk', set: { color: '#80ff00' } }]);
});

test('wheel: a touch that turns into a scroll sets nothing', async () => {
  const p = await mount(home());
  p.openSheet(p.tile('Desk lamp'));
  p.wheel([[150, 100]], { end: 'pointercancel' });
  await settle();
  assert.deepEqual(p.server.actions, []);
});

test('wheel: arrow keys move hue and saturation in steps of 5', async () => {
  const p = await mount(home());
  p.openSheet(p.tile('Desk lamp'));
  const handle = p.sheet.querySelector('.wheel-handle');
  p.key(handle, 'ArrowRight');
  assert.equal(handle.getAttribute('aria-valuenow'), '5');
  await settle();
  p.key(handle, 'ArrowDown');
  assert.equal(handle.getAttribute('aria-valuetext'), 'Hue 5°, saturation 95%');
  await settle();
  assert.deepEqual(p.server.actions, [
    [{ device: 'desk', set: { color: '#ff1500' } }],
    [{ device: 'desk', set: { color: '#ff210d' } }],
  ]);
});

test('a preset swatch sends its colour', async () => {
  const p = await mount(home());
  p.openSheet(p.tile('Desk lamp'));
  p.sheetButton('Orange').click();
  await settle();
  assert.deepEqual(p.server.actions, [[{ device: 'desk', set: { color: '#ff9a3c' } }]]);
});

test('Colour and White tabs switch between the wheel and the temperature slider', async () => {
  const p = await mount(home());
  p.openSheet(p.tile('Desk lamp'));
  p.sheetButton('White').click();
  assert.equal(p.sheetButton('White').getAttribute('aria-selected'), 'true');
  assert.ok(p.visible(p.sheetField('Temperature')));
  assert.equal(p.visible(p.sheet.querySelector('.wheel')), false);
  p.sheetButton('Colour').click();
  assert.ok(p.visible(p.sheet.querySelector('.wheel')));
  await settle();
  assert.deepEqual(p.server.actions, []);
});

test('the white slider sends kelvin and shows it', async () => {
  const p = await mount(home());
  p.openSheet(p.tile('Ceiling'));
  const field = p.sheetField('Temperature');
  p.input(field.querySelector('input'), 4000);
  assert.equal(field.querySelector('.field-value').textContent, '4000 K');
  await settle();
  assert.deepEqual(p.server.actions, [[{ device: 'ceiling', set: { on: true, kelvin: 4000 } }]]);
});

test('choosing an effect and a gradient style sends each by its value', async () => {
  const p = await mount(fancyHome());
  p.openSheet(p.tile('TV strip'));
  p.input(p.sheetField('Effect').querySelector('select'), 'fire');
  await settle();
  p.input(p.sheetField('Gradient style').querySelector('select'), 'mirror');
  await settle();
  assert.deepEqual(p.server.actions, [
    [{ device: 'strip', set: { effect: 'fire' } }],
    [{ device: 'strip', set: { gradientStyle: 'mirror' } }],
  ]);
});

// ---- the sheet: gradient stops -----------------------------------------------------------

test('select a gradient stop and colour it: the whole gradient is sent', async () => {
  const p = await mount(fancyHome());
  p.openSheet(p.tile('TV strip'));
  p.chip('2').click();
  assert.deepEqual(p.chips(), ['All', '1', '2*']);
  assert.equal(p.sheet.querySelector('.wheel-handle').getAttribute('aria-valuenow'), '240');
  p.wheel([[200, 100]]);
  await settle();
  assert.deepEqual(p.server.actions, [[{ device: 'strip', set: { gradient: ['#ff0000', '#80ff00'] } }]]);
});

test('with "All" selected the wheel makes the whole strip one colour', async () => {
  const p = await mount(fancyHome());
  p.openSheet(p.tile('TV strip'));
  p.wheel([[200, 100]]);
  await settle();
  assert.deepEqual(p.server.actions, [[{ device: 'strip', set: { color: '#80ff00' } }]]);
});

test('add a stop up to the most the lamp takes, and remove one', async () => {
  const p = await mount(fancyHome());
  p.openSheet(p.tile('TV strip'));
  p.sheetButton('Add a colour').click();
  assert.deepEqual(p.chips(), ['All', '1', '2', '3*']);
  assert.equal(p.sheetButton('Add a colour').disabled, true);
  await settle();
  p.chip('1').click();
  p.sheetButton('Remove this colour').click();
  assert.deepEqual(p.chips(), ['All', '1*', '2']);
  assert.equal(p.visible(p.sheetButton('Remove this colour')), false);
  await settle();
  assert.deepEqual(p.server.actions, [
    [{ device: 'strip', set: { gradient: ['#ff0000', '#0000ff', '#0000ff'] } }],
    [{ device: 'strip', set: { gradient: ['#0000ff', '#0000ff'] } }],
  ]);
});

// ---- the sheet: a room's lights one by one ------------------------------------------------

test('in a room\'s sheet "All" sets the room, and a light\'s chip sets that light', async () => {
  const p = await mount(fancyHome());
  p.openSheet(p.room('Bedroom'));
  p.input(p.sheetField('Brightness').querySelector('input'), 30);
  await settle();
  p.chip('Desk lamp').click();
  assert.deepEqual(p.chips(), ['All', 'Ceiling', 'Desk lamp*', 'TV strip']);
  assert.equal(p.sheetField('Brightness').querySelector('input').value, '40');
  p.wheel([[200, 100]]);
  await settle();
  p.chip('TV strip').click();
  p.sheetButton('Blue').click();
  await settle();
  assert.deepEqual(p.server.actions, [
    [{ group: 'bedroom', set: { brightness: 30 } }],
    [{ device: 'desk', set: { color: '#80ff00' } }],
    [{ device: 'strip', set: { color: '#4d7cff' } }],
  ]);
});

test("a white-only light's chip shows just its white, and switches it on when touched", async () => {
  const p = await mount(fancyHome());
  p.openSheet(p.room('Bedroom'));
  p.chip('Ceiling').click();
  assert.equal(p.visible(p.sheet.querySelector('.wheel')), false);
  assert.equal(p.sheetField('Temperature').querySelector('input').value, '2700');
  p.input(p.sheetField('Temperature').querySelector('input'), 3500);
  await settle();
  assert.deepEqual(p.server.actions, [[{ device: 'ceiling', set: { on: true, kelvin: 3500 } }]]);
});

test('"Room details" drills into the room\'s name, type and lights, and Back returns', async () => {
  const p = await mount(home());
  p.openSheet(p.room('Bedroom'));
  p.sheetButton('Room details').click();
  assert.ok(p.sheet.querySelector('.group-sheet'));
  assert.ok(p.visible(p.sheetButton('Back')));
  p.sheetButton('Back').click();
  assert.ok(p.sheet.querySelector('.light-sheet'));
  assert.equal(p.sheet.querySelector('.sheet-title').textContent, 'Bedroom');
});

test('every light\'s sheet sends to the group "all"', async () => {
  const p = await mount(home());
  p.$('#all-more').click();
  p.input(p.sheetField('Brightness').querySelector('input'), 50);
  await settle();
  assert.deepEqual(p.server.actions, [[{ group: 'all', set: { brightness: 50 } }]]);
});

// ---- the sheet: parts ----------------------------------------------------------------

test("a part's switch sends to that part; its row drills in, and Back returns to the lamp", async () => {
  const p = await mount(fancyHome());
  p.openSheet(p.tile('Floor lamp'));
  p.input(p.sheet.querySelector('.part-row .switch-input'), true);
  await settle();
  assert.deepEqual(p.server.actions, [[{ device: 'base', set: { on: true } }]]);
  p.sheet.querySelectorAll('.part-open')[1].click();
  assert.equal(p.sheet.querySelector('.sheet-title').textContent, 'Floor lamp ring');
  p.sheetButton('Back').click();
  assert.equal(p.sheet.querySelector('.sheet-title').textContent, 'Floor lamp');
});

// ---- the sheet: name and removal ---------------------------------------------------------

test('renaming in the sheet sends PATCH with the name alone, trimmed', async () => {
  const p = await mount(home());
  p.openSheet(p.tile('Desk lamp'));
  p.typeAndLeave(p.sheet.querySelector('input[type=text]'), '  Reading   lamp ');
  await settle();
  assert.deepEqual(p.server.requests, [
    { method: 'PATCH', path: '/api/v1/devices/desk', body: { name: 'Reading lamp' } },
  ]);
});

test('Escape in the name box puts the name back and leaves the sheet open', async () => {
  const p = await mount(home());
  p.openSheet(p.tile('Desk lamp'));
  const box = p.sheet.querySelector('input[type=text]');
  p.type(box, 'Nope');
  p.key(box, 'Escape');
  assert.equal(box.value, 'Desk lamp');
  assert.ok(p.sheet);
  await settle();
  assert.deepEqual(p.server.requests, []);
});

test('a refused name stays in the box with the reason under it', async () => {
  const p = await mount(home());
  p.server.handler = () => errorAnswer(400, 'bad_request', 'A name can be at most 32 characters.', 'name');
  p.openSheet(p.tile('Desk lamp'));
  const box = p.sheet.querySelector('input[type=text]');
  p.typeAndLeave(box, 'Desk');
  await until(() => p.sheet.querySelector('.field-error').textContent !== '');
  assert.equal(p.sheet.querySelector('.field-error').textContent, 'A name can be at most 32 characters.');
  assert.equal(box.value, 'Desk');
  p.server.updateDevice('desk', { brightness: 41 });
  assert.equal(box.value, 'Desk');
});

test('"Remove this light" asks first; confirming deletes it and closes the sheet', async () => {
  const p = await mount(home());
  p.openSheet(p.tile('Desk lamp'));
  p.sheetButton('Remove this light').click();
  const question = p.sheet.querySelector('.confirm');
  assert.ok(p.visible(question));
  assert.equal(
    question.querySelector('.confirm-question').textContent,
    'Remove Desk lamp? It leaves its rooms and its integration forgets it.',
  );
  question.querySelector('.button-danger').click();
  await until(() => p.sheet === undefined);
  assert.deepEqual(p.server.requests, [{ method: 'DELETE', path: '/api/v1/devices/desk', body: undefined }]);
});

// ---- scenes ---------------------------------------------------------------------

test('tapping a scene chip recalls it, and a light that did not take it says so', async () => {
  const p = await mount(sceneHome());
  [...p.room('Bedroom').querySelectorAll('.scene-chip')][0].click();
  await settle();
  assert.deepEqual(p.server.actions, [[{ scene: 'reading' }]]);
  p.server.handler = ({ path }) =>
    path === '/api/v1/actions'
      ? {
          body: {
            results: [
              {
                action: 0,
                device: 'desk',
                ok: false,
                error: {
                  code: 'device_unreachable',
                  message: 'Desk lamp did not respond. Check that it has power.',
                },
              },
            ],
          },
        }
      : undefined;
  p.$('.home-scenes .scene-chip').click();
  await settle();
  assert.deepEqual(p.server.actions.at(-1), [{ scene: 'night' }]);
  assert.equal(p.$('#toast').textContent, 'Desk lamp did not respond. Check that it has power.');
});

test('"Save scene" asks for a name, refuses none, and saves the room as it is', async () => {
  const p = await mount(sceneHome());
  const room = p.room('Bedroom');
  room.querySelector('.chip-save').click();
  const form = room.querySelector('.scene-save');
  assert.ok(p.visible(form));
  assert.equal(p.doc.activeElement, form.querySelector('input'));
  p.submit(form);
  await settle();
  assert.equal(form.querySelector('.field-error').textContent, 'Give the scene a name, such as Reading.');
  assert.equal(p.server.requests.filter((r) => r.method === 'POST').length, 0);

  p.type(form.querySelector('input'), '  Movie   night ');
  p.server.change('devices', 'desk', { ...p.server.state.devices[1], name: 'Desk' });
  assert.equal(form.querySelector('input').value, '  Movie   night ', 'a live update keeps what is typed');
  p.submit(form);
  await settle();
  assert.deepEqual(p.server.requests.at(-1), {
    method: 'POST',
    path: '/api/v1/scenes',
    body: { name: 'Movie night', groupId: 'bedroom' },
  });
  assert.equal(p.visible(form), false, 'closed once saved');
});

test('"Save scene" on Home saves every light as the home\'s scene; a refused name stays with the reason', async () => {
  const p = await mount(sceneHome());
  const row = p.$('.home-scenes');
  row.querySelector('.chip-save').click();
  p.server.handler = ({ method }) =>
    method === 'POST'
      ? errorAnswer(400, 'bad_request', '"name" must be 32 characters or fewer', 'name')
      : undefined;
  p.type(row.querySelector('input'), 'Evening');
  p.submit(row.querySelector('form'));
  await settle();
  assert.deepEqual(p.server.requests.at(-1).body, { name: 'Evening', groupId: 'all' });
  assert.equal(row.querySelector('.field-error').textContent, '"name" must be 32 characters or fewer');
  assert.equal(row.querySelector('input').value, 'Evening');
  [...row.querySelectorAll('button')].find((b) => b.textContent === 'Cancel').click();
  assert.equal(p.visible(row.querySelector('form')), false);
  assert.equal(row.querySelector('input').value, '');
});

test('Stop sends "loop": null to the room, and the home row\'s Stop to every light', async () => {
  const state = sceneHome();
  state.devices.find((d) => d.id === 'desk').state.loop = LOOP;
  const p = await mount(state);
  p.room('Bedroom').querySelector('.chip-stop').click();
  p.$('.home-scenes .chip-stop').click();
  await settle();
  assert.deepEqual(p.server.actions, [
    [{ group: 'bedroom', set: { loop: null } }],
    [{ group: 'all', set: { loop: null } }],
  ]);
  p.server.updateDevice('desk', { loop: null });
  assert.equal(p.visible(p.room('Bedroom').querySelector('.chip-stop')), false);
});

/** Opens the Bedroom's Scenes list and returns the row of the scene named `name`. */
function sceneRow(p, name) {
  p.openSheet(p.room('Bedroom'));
  p.sheetButton('Scenes').click();
  return [...p.sheet.querySelectorAll('.scene-item')].find(
    (row) => row.querySelector('input').value === name,
  );
}

test('renaming a scene in its list sends the name alone', async () => {
  const p = await mount(sceneHome());
  const row = sceneRow(p, 'Reading');
  p.typeAndLeave(row.querySelector('input'), ' Study ');
  await settle();
  assert.deepEqual(p.server.requests.at(-1), {
    method: 'PATCH',
    path: '/api/v1/scenes/reading',
    body: { name: 'Study' },
  });
});

test('"Update to current lights" sends "states": null and says it is done', async () => {
  const p = await mount(sceneHome());
  const row = sceneRow(p, 'Sunset');
  [...row.querySelectorAll('button')].find((b) => b.textContent === 'Update to current lights').click();
  await settle();
  assert.deepEqual(p.server.requests.at(-1), {
    method: 'PATCH',
    path: '/api/v1/scenes/sunset',
    body: { states: null },
  });
  assert.equal(row.querySelector('.scene-message').textContent, 'Saved the lights as they are now.');
});

test('deleting a scene asks first, then deletes it, and its row goes', async () => {
  const p = await mount(sceneHome());
  const row = sceneRow(p, 'Reading');
  p.submit(row.querySelector('form'));
  assert.match(row.querySelector('.confirm-question').textContent, /Delete Reading\?/);
  assert.equal(p.server.requests.filter((r) => r.method === 'DELETE').length, 0);
  [...row.querySelectorAll('.button-danger')][0].click();
  await settle();
  assert.deepEqual(p.server.requests.at(-1), {
    method: 'DELETE',
    path: '/api/v1/scenes/reading',
    body: undefined,
  });
  p.server.change('scenes', 'reading', null);
  assert.equal(row.isConnected, false);
  assert.equal(p.sheet.querySelectorAll('.scene-item').length, 1);
});

test('live updates while the Scenes list is open keep its rows and what is typed in them', async () => {
  const p = await mount(sceneHome());
  const row = sceneRow(p, 'Reading');
  const input = row.querySelector('input');
  p.type(input, 'Rea');
  p.server.change('scenes', 'sunset', { ...p.server.state.scenes[0], name: 'Dusk' });
  p.server.updateDevice('desk', { brightness: 10 });
  assert.equal(row.querySelector('input'), input);
  assert.equal(input.value, 'Rea');
  assert.deepEqual(
    [...p.sheet.querySelectorAll('.scene-item input')].map((each) => each.value),
    ['Dusk', 'Rea'],
  );
});

// ---- the sheet: loop ------------------------------------------------------------

test('a starter palette and Play send that loop; a light that is off is switched on with it', async () => {
  const state = home();
  state.devices[1].state.on = false;
  const p = await mount(state);
  p.openSheet(p.tile('Desk lamp'));
  [...p.sheet.querySelectorAll('.palette')].find((b) => b.textContent === 'Fire').click();
  await settle();
  assert.deepEqual(p.server.actions, [], 'picking a palette alone sends nothing');
  p.sheetButton('Play').click();
  await settle();
  assert.deepEqual(p.server.actions, [
    [
      {
        device: 'desk',
        set: { on: true, loop: { colors: ['#ff2a00', '#ff7b00', '#ffb800'], periodMs: 60000 } },
      },
    ],
  ]);
  assert.ok(p.sheetButton('Stop'), 'Play becomes Stop');
});

test('while playing, the speed, a colour and another palette are sent at once; Stop ends it', async () => {
  const state = home();
  state.devices[1].state.loop = LOOP;
  const p = await mount(state);
  p.openSheet(p.tile('Desk lamp'));
  const speed = p.sheet.querySelector('.slider-speed');
  p.input(speed, 100);
  await settle();
  p.loopChip = [...p.sheet.querySelectorAll('.loop-editor .chip:not(.chip-action)')];
  p.loopChip[1].click();
  p.key(p.sheet.querySelectorAll('.wheel-handle')[1], 'ArrowRight');
  await settle();
  p.sheetButton('Stop').click();
  await settle();
  const sent = p.server.actions.map(([action]) => action.set);
  assert.deepEqual(sent[0], { loop: { colors: LOOP.colors, periodMs: 5000 } });
  assert.equal(sent[1].loop.periodMs, 5000);
  assert.equal(sent[1].loop.colors[0], '#ff0000');
  assert.notEqual(sent[1].loop.colors[1], '#00ff00', 'the second colour moved round the wheel');
  assert.deepEqual(sent.at(-1), { loop: null });
  assert.ok(p.sheetButton('Play'));
});

test('a colour can be added to the loop up to nine and removed down to two', async () => {
  const p = await mount(home());
  p.openSheet(p.tile('Desk lamp'));
  const add = p.sheetButton('Add a colour to the loop');
  const remove = p.sheetButton('Remove this colour from the loop');
  for (let i = 0; i < 8; i++) add.click();
  assert.equal(p.loopChips().length, 9);
  assert.equal(add.disabled, true);
  assert.ok(p.loopChips()[8].endsWith('*'), 'the new colour is selected for the wheel');
  for (let i = 0; i < 9; i++) remove.click();
  assert.equal(p.loopChips().length, 2);
  assert.equal(remove.disabled, true);
  await settle();
  assert.deepEqual(p.server.actions, [], 'nothing is sent while the loop is not playing');
});

test("Play in a room's sheet sends the loop to the room; live updates do not rebuild the editor", async () => {
  const p = await mount(fancyHome());
  p.openSheet(p.room('Bedroom'));
  const editor = p.sheet.querySelector('.loop-editor');
  p.sheetButton('Play').click();
  await settle();
  assert.deepEqual(p.server.actions[0][0].group, 'bedroom');
  assert.ok(p.server.actions[0][0].set.loop);
  p.server.updateDevice('desk', { loop: { ...LOOP, colors: ['#ff7a1a', '#ff4d6d'] } });
  assert.equal(p.sheet.querySelector('.loop-editor'), editor);
  assert.ok(p.sheetButton('Stop'));
});

// ---- settings: rooms and zones ---------------------------------------------------------

/** Ticks or unticks a light in the open group sheet. */
const member = (p, name) =>
  [...p.sheet.querySelectorAll('.member-row')].find(
    (row) => row.querySelector('.member-name').textContent === name,
  );

test('create a zone: name, type and lights, sent as one new group', async () => {
  const p = await mount(home());
  p.showTab('Settings');
  [...p.$$('#settings button')].find((button) => button.textContent === 'New room or zone').click();
  assert.equal(p.sheet.querySelector('.sheet-title').textContent, 'New room or zone');
  assert.ok(p.sheetButton('Cancel'));
  p.type(p.sheet.querySelector('input[type=text]'), ' Reading  corner ');
  p.sheet.querySelector('input[value=zone]').click();
  member(p, 'Ceiling').querySelector('input').click();
  member(p, 'Desk lamp').querySelector('input').click();
  p.sheetButton('Create').click();
  await until(() => p.sheet === undefined);
  assert.deepEqual(p.server.requests, [
    {
      method: 'POST',
      path: '/api/v1/groups',
      body: { name: 'Reading corner', type: 'zone', deviceIds: ['ceiling', 'desk'] },
    },
  ]);
});

test('renaming a room in its details sends the name alone', async () => {
  const p = await mount(home());
  p.$$('#settings .group-row')[0].click();
  p.type(p.sheet.querySelector('input[type=text]'), 'Main bedroom');
  p.sheetButton('Save').click();
  await until(() => p.sheet === undefined);
  assert.deepEqual(p.server.requests, [
    { method: 'PATCH', path: '/api/v1/groups/bedroom', body: { name: 'Main bedroom' } },
  ]);
});

test('adding a light to a room says where it is now, and it leaves its old room on Home', async () => {
  const p = await mount(home());
  p.$$('#settings .group-row')[1].click();
  assert.equal(member(p, 'Ceiling').querySelector('.member-hint').textContent, 'In Bedroom');
  member(p, 'Ceiling').querySelector('input').click();
  p.sheetButton('Save').click();
  await until(() => p.sheet === undefined);
  assert.deepEqual(p.server.requests.at(-1).body, { deviceIds: ['ceiling', 'plug'] });
  p.server.change('groups', 'bedroom', { ...p.server.state.groups[0], deviceIds: ['desk'] });
  p.server.change('groups', 'office', { ...p.server.state.groups[1], deviceIds: ['ceiling', 'plug'] });
  assert.equal(p.tile('Ceiling').closest('.room'), p.room('Office'));
});

test('a refused group shows the reason at its name and keeps what was typed', async () => {
  const p = await mount(home());
  p.server.handler = () => errorAnswer(400, 'bad_request', 'Give the room a name.', 'name');
  [...p.$$('#settings button')].find((button) => button.textContent === 'New room or zone').click();
  p.sheetButton('Create').click();
  await until(() => p.sheet.querySelector('.field-error').textContent !== '');
  assert.equal(p.sheet.querySelector('.field-error').textContent, 'Give the room a name.');
  assert.ok(p.sheet);
});

test('editing a group keeps what was changed while live updates arrive', async () => {
  const p = await mount(home());
  p.$$('#settings .group-row')[0].click();
  const box = p.sheet.querySelector('input[type=text]');
  p.type(box, 'Snug');
  member(p, 'Plug').querySelector('input').click();
  p.server.change('groups', 'bedroom', { ...p.server.state.groups[0], name: 'Bedroom 2' });
  assert.equal(box.value, 'Snug');
  assert.equal(member(p, 'Plug').querySelector('input').checked, true);
  assert.equal(p.sheet.querySelector('.sheet-title').textContent, 'Bedroom 2');
});

test('deleting a zone asks first, then deletes it', async () => {
  const p = await mount(home());
  p.$$('#settings .group-row')[2].click();
  p.sheetButton('Delete this zone').click();
  assert.equal(
    p.sheet.querySelector('.confirm-question').textContent,
    'Delete Upstairs? Its lights stay; only the zone goes.',
  );
  p.sheet.querySelector('.confirm .button-danger').click();
  await until(() => p.sheet === undefined);
  assert.deepEqual(p.server.requests, [
    { method: 'DELETE', path: '/api/v1/groups/upstairs', body: undefined },
  ]);
});

// ---- settings: home and tabs -------------------------------------------------------------

test('saving the location sends numbers, and the away delay in milliseconds', async () => {
  const p = await mount(home());
  const form = p.$('#settings .settings-section:last-child form');
  const [latitude, longitude, timeZone, away] = form.querySelectorAll('input');
  p.type(latitude, '43.6532');
  p.type(longitude, '-79,38');
  p.type(timeZone, 'America/Toronto');
  p.type(away, '5');
  p.submit(form);
  await settle();
  assert.deepEqual(p.server.requests, [
    {
      method: 'PATCH',
      path: '/api/v1/home',
      body: { latitude: 43.6532, longitude: -79.38, timeZone: 'America/Toronto', awayDelayMs: 300000 },
    },
  ]);
  p.server.change('home', undefined, { ...p.server.state.home, latitude: 43.65 });
  assert.equal(latitude.value, '43.65');
});

test('a location that is not a number is refused at its field, and nothing is sent', async () => {
  const p = await mount(home());
  const form = p.$('#settings .settings-section:last-child form');
  p.type(form.querySelector('input'), 'north');
  p.submit(form);
  await settle();
  assert.equal(form.querySelector('.field-error').textContent, 'Latitude must be a number, like 43.65.');
  assert.deepEqual(p.server.requests, []);
});

test("switching tabs keeps the other tab's DOM and what was typed in it", async () => {
  const p = await mount(home());
  const tile = p.tile('Desk lamp');
  p.showTab('Settings');
  assert.equal(p.visible(tile), false);
  assert.equal(p.$('.tabbar-button[aria-current=page]').textContent.trim(), 'Settings');
  const latitude = p.$('#settings form input');
  p.type(latitude, '12');
  p.server.updateDevice('desk', { brightness: 55 });
  p.showTab('Home');
  assert.equal(p.tile('Desk lamp'), tile);
  assert.ok(p.visible(tile));
  assert.equal(controls(tile).brightness.value, '55');
  p.showTab('Settings');
  assert.equal(latitude.value, '12');
});

// ---- integration cards --------------------------------------------------------------

test('an action with a field sends what was typed, trimmed, and clears the box', async () => {
  const p = await mount(unpaired());
  const card = p.card('Philips Hue');
  const box = card.querySelector('input');
  p.type(box, ' 192.168.1.20 ');
  p.submit(cardParts(card).form('Pair'));
  assert.equal(card.querySelector('button[type=submit]').textContent, 'Pair…');
  assert.equal(card.querySelector('button[type=submit]').disabled, true);
  await settle();
  assert.deepEqual(p.server.requests, [
    { method: 'POST', path: '/api/v1/integrations/hue/pair', body: { ip: '192.168.1.20' } },
  ]);
  assert.equal(box.value, '');
  assert.equal(card.querySelector('button[type=submit]').textContent, 'Pair');
});

test('presses while an action runs are ignored', async () => {
  const p = await mount(unpaired());
  p.server.delayMs = 20;
  const form = cardParts(p.card('Philips Hue')).form('Pair');
  p.submit(form);
  p.submit(form);
  await tick(40);
  assert.equal(p.server.requests.length, 1);
});

test('an action error naming a field is shown at that field, and the typed value stays', async () => {
  const p = await mount(unpaired());
  p.server.handler = () =>
    errorAnswer(400, 'bad_request', "Enter the bridge's address, like 192.168.1.20.", 'ip');
  const card = p.card('Philips Hue');
  p.type(card.querySelector('input'), 'bridge');
  p.submit(cardParts(card).form('Pair'));
  await settle();
  assert.equal(
    card.querySelector('.field-error').textContent,
    "Enter the bridge's address, like 192.168.1.20.",
  );
  assert.equal(card.querySelector('input').getAttribute('aria-invalid'), 'true');
  assert.equal(card.querySelector('input').value, 'bridge');
  assert.equal(card.querySelector('.message').textContent, '');
});

test('an action error without a field is shown under the button, and can be retried', async () => {
  const p = await mount(unpaired());
  p.server.handler = () =>
    errorAnswer(
      409,
      'conflict',
      'Press the link button on the bridge first, then tap Pair within 30 seconds.',
    );
  const card = p.card('Philips Hue');
  p.submit(cardParts(card).form('Pair'));
  await settle();
  assert.match(card.querySelector('.message').textContent, /Press the link button/);
  p.server.handler = null;
  p.submit(cardParts(card).form('Pair'));
  await settle();
  assert.equal(card.querySelector('.message').textContent, '');
  assert.equal(p.server.requests.length, 2);
});

test('an action without fields is one button that posts an empty body', async () => {
  const p = await mount(home());
  p.submit(cardParts(p.settingsCard('Philips Hue')).form('Search for new lights'));
  await settle();
  assert.deepEqual(p.server.requests, [
    { method: 'POST', path: '/api/v1/integrations/hue/search', body: {} },
  ]);
});

test('an action with a confirm asks first; Cancel sends nothing, confirming sends it', async () => {
  const p = await mount(home());
  p.showTab('Settings');
  const card = p.settingsCard('Philips Hue');
  const form = cardParts(card).form('Unpair');
  p.submit(form);
  const question = form.querySelector('.confirm');
  assert.ok(p.visible(question));
  assert.equal(
    question.querySelector('.confirm-question').textContent,
    'Forget this bridge? Its lights leave this page.',
  );
  question.querySelector('.button-secondary').click();
  assert.equal(p.visible(question), false);
  await settle();
  assert.deepEqual(p.server.requests, []);

  p.submit(form);
  question.querySelector('.button-danger').click();
  await settle();
  assert.deepEqual(p.server.requests, [
    { method: 'POST', path: '/api/v1/integrations/hue/unpair', body: {} },
  ]);
});

test('pairing succeeds: the stream brings the lights and the card moves out of the way', async () => {
  const p = await mount(unpaired());
  p.submit(cardParts(p.card('Philips Hue')).form('Pair'));
  await settle();
  const paired = home();
  p.server.updateIntegration(paired.integrations[0]);
  for (const device of paired.devices) p.server.change('devices', device.id, device);
  assert.equal(p.$$('.tile').length, 4);
  assert.equal(p.card('Philips Hue'), undefined);
  assert.equal(cardParts(p.settingsCard('Philips Hue')).status, 'Connected');
});

// ---- the stream -----------------------------------------------------------------

test('hiding the page closes the stream; showing it again reopens it and resyncs', async () => {
  const p = await mount(home());
  const first = p.server.stream;
  p.setHidden(true);
  assert.equal(first.readyState, 2);
  assert.equal(p.server.stream, undefined);
  assert.equal(p.$('#offline').hidden, true);

  p.server.state.devices[1].state.brightness = 15;
  p.setHidden(false);
  assert.equal(p.server.streams.length, 2);
  p.server.connect();
  assert.equal(controls(p.tile('Desk lamp')).brightness.value, '15');
});

test('a stream the browser gave up on is reopened after a pause', async () => {
  const p = await mount(home());
  p.server.fail({ closed: true });
  assert.ok(p.visible(p.$('#offline')));
  await until(() => p.server.streams.length === 2);
  p.server.connect();
  assert.equal(p.$('#offline').hidden, true);
});

test('a stream the browser is retrying by itself is not opened twice', async () => {
  const p = await mount(home());
  p.server.fail();
  await tick(40);
  assert.equal(p.server.streams.length, 1);
});

test('the bridge going unreachable while the page is open shows its card', async () => {
  const p = await mount(home());
  p.server.updateIntegration(bridgeDown().integrations[0]);
  for (const device of p.server.state.devices)
    p.server.change('devices', device.id, { ...device, reachable: false });
  assert.equal(cardParts(p.card('Philips Hue')).status, 'Not responding');
  assert.equal(p.$$('.tile.is-unreachable').length, 4);
});

// ---- automations ------------------------------------------------------------------

const requestsTo = (p, path) =>
  p.server.requests.filter((r) => r.path.startsWith(path) && r.method !== 'GET');

test('each preset fills the new automation form, and Create posts it', async () => {
  const cases = [
    [
      'Wake up',
      {
        name: 'Wake up',
        when: { time: '07:00', days: ['mon', 'tue', 'wed', 'thu', 'fri'] },
        actions: [
          { group: 'bedroom', set: { on: true, brightness: 1, kelvin: 2200 } },
          { group: 'bedroom', set: { brightness: 100, kelvin: 4000, transitionMs: 1800000 } },
        ],
      },
    ],
    [
      'Go to sleep',
      {
        name: 'Go to sleep',
        when: { time: '22:30' },
        actions: [{ group: 'bedroom', set: { on: false, transitionMs: 900000 } }],
      },
    ],
    [
      'Lights off at…',
      { name: 'Lights off', when: { time: '23:00' }, actions: [{ group: 'all', set: { on: false } }] },
    ],
    ['Timer', { name: 'Timer', when: { inMs: 1200000 }, actions: [{ group: 'all', set: { on: false } }] }],
  ];
  for (const [preset, posted] of cases) {
    const p = await mount(home());
    p.showTab('Automations');
    const sheet = p.openAutomation(null);
    assert.equal(sheet.querySelector('.sheet-title').textContent, 'New automation');
    p.chip(preset).click();
    p.sheetButton('Create').click();
    await until(() => !p.sheet);
    assert.deepEqual(requestsTo(p, '/api/v1/automations'), [
      { method: 'POST', path: '/api/v1/automations', body: posted },
    ]);
  }
});

test('a sunset automation half an hour early, only between two times, is created as typed', async () => {
  const p = await mount(automationHome());
  const sheet = p.openAutomation(null);
  p.type(sheet.querySelector('.automation-sheet > .field input'), ' Evening ');
  sheet.querySelector('input[value=sunset]').click();
  p.input(sheet.querySelector('.when-sun input[type=number]'), 30);
  sheet.querySelector('.when-sun select').value = 'before';
  sheet.querySelector('.day-chip').click();
  const [darkBox, betweenBox] = sheet.querySelectorAll('.automation-part .check');
  assert.equal(p.visible(sheet.querySelector('.between-times')), false);
  betweenBox.click();
  assert.ok(p.visible(sheet.querySelector('.between-times')));
  p.type(sheet.querySelector('input[aria-label="From time"]'), '16:00');
  p.type(sheet.querySelector('input[aria-label="Until time"]'), '20:00');
  assert.equal(darkBox.checked, false);
  const row = sheet.querySelector('.action-row');
  row.querySelector('select[aria-label=Lights]').value = 'group:bedroom';
  row.querySelector('select[aria-label=Lights]').dispatchEvent(new p.window.Event('change'));
  const what = row.querySelector('select[aria-label="What to do"]');
  assert.deepEqual(
    [...what.options].map((o) => o.textContent),
    [
      'Turn off',
      'Turn on',
      'Turn on at a brightness',
      'Change brightness (lights that are on)',
      'Scene: Reading',
      'Scene: Sunset',
    ],
  );
  what.value = 'scene:reading';
  what.dispatchEvent(new p.window.Event('change'));
  row.querySelector('select[aria-label=Fade]').value = '300000';
  p.sheetButton('Create').click();
  await until(() => !p.sheet);
  assert.deepEqual(requestsTo(p, '/api/v1/automations')[0].body, {
    name: 'Evening',
    when: { sun: 'sunset', offsetMs: -1800000, days: ['tue', 'wed', 'thu', 'fri', 'sat', 'sun'] },
    onlyIf: { after: '16:00', before: '20:00' },
    actions: [{ scene: 'reading', transitionMs: 300000 }],
  });
});

test('"Add another" adds a step and × removes one', async () => {
  const p = await mount(home());
  const sheet = p.openAutomation(null);
  p.sheetButton('Add another').click();
  assert.equal(sheet.querySelectorAll('.action-row').length, 2);
  sheet.querySelectorAll('.action-remove')[0].click();
  assert.equal(sheet.querySelectorAll('.action-row').length, 1);
});

test('saving shows the server’s error at the field it names, and keeps the sheet open', async () => {
  const p = await mount(automationHome());
  const sheet = p.openAutomation('Wake up');
  p.server.handler = ({ method }) =>
    method === 'PATCH'
      ? errorAnswer(
          400,
          'bad_request',
          '"brightness" must be a whole number from 1 to 100',
          'actions[1].set.brightness',
        )
      : undefined;
  p.input(sheet.querySelectorAll('input[aria-label="Brightness, in %"]')[1], 0);
  p.sheetButton('Save').click();
  await until(() => sheet.querySelectorAll('.action-row')[1].querySelector('.field-error').textContent);
  assert.equal(
    sheet.querySelectorAll('.action-row')[1].querySelector('.field-error').textContent,
    '"brightness" must be a whole number from 1 to 100',
  );
  assert.equal(sheet.querySelectorAll('.action-row')[0].querySelector('.field-error').textContent, '');
  assert.ok(p.sheet, 'still open');

  p.server.handler = ({ method }) =>
    method === 'PATCH' ? errorAnswer(400, 'bad_request', '"time" must be "HH:MM"', 'when.time') : undefined;
  p.sheetButton('Save').click();
  await until(() => sheet.querySelectorAll('.automation-part .field-error')[0].textContent);
  assert.equal(
    sheet.querySelectorAll('.automation-part .field-error')[0].textContent,
    '"time" must be "HH:MM"',
  );
});

test('editing sends only what changed', async () => {
  const p = await mount(automationHome());
  const sheet = p.openAutomation('Wake up');
  p.type(sheet.querySelector('input[type=time][aria-label=Time]'), '06:45');
  p.sheetButton('Save').click();
  await until(() => !p.sheet);
  assert.deepEqual(requestsTo(p, '/api/v1/automations'), [
    {
      method: 'PATCH',
      path: '/api/v1/automations/wake',
      body: { when: { time: '06:45', days: ['mon', 'tue', 'wed', 'thu', 'fri'] } },
    },
  ]);
});

test('a step made elsewhere is sent back unchanged when saving', async () => {
  const state = automationHome();
  const odd = { device: 'desk', set: { color: '#ff0000' } };
  state.automations[0].actions.push(odd);
  const p = await mount(state);
  const sheet = p.openAutomation('Wake up');
  p.type(sheet.querySelector('.automation-sheet > .field input'), 'Morning');
  sheet.querySelectorAll('.action-remove')[0].click();
  p.sheetButton('Save').click();
  await until(() => !p.sheet);
  assert.deepEqual(requestsTo(p, '/api/v1/automations')[0].body, {
    name: 'Morning',
    actions: [state.automations[0].actions[1], odd],
  });
});

test('the switch turns an automation off and on; a failure puts it back and says why', async () => {
  const p = await mount(automationHome());
  p.showTab('Automations');
  const wake = p.$$('.automation-card')[2].querySelector('.switch-input');
  wake.click();
  await settle();
  assert.deepEqual(requestsTo(p, '/api/v1/automations'), [
    { method: 'PATCH', path: '/api/v1/automations/wake', body: { enabled: false } },
  ]);
  p.server.handler = () => errorAnswer(504, 'device_unreachable', "Can't reach the server.");
  const night = p.$$('.automation-card')[0].querySelector('.switch-input');
  night.click();
  await until(() => !p.$('#toast').hidden);
  assert.equal(night.checked, false);
  assert.equal(p.$('#toast').textContent, "Can't reach the server.");
  assert.equal(p.sheet, undefined, 'the switch does not open the editor');
});

test('"Run now" sends the steps as they stand and says how it went', async () => {
  const p = await mount(automationHome());
  const sheet = p.openAutomation('Night');
  p.sheetButton('Run now').click();
  await until(() => sheet.querySelector('.run-result').textContent === 'Done.');
  assert.deepEqual(p.server.actions, [[{ group: 'all', set: { on: false, transitionMs: 900000 } }]]);
});

test('"Delete this automation" asks first; confirming deletes it and closes the sheet', async () => {
  const p = await mount(automationHome());
  const sheet = p.openAutomation('Night');
  p.sheetButton('Delete this automation').click();
  assert.equal(sheet.querySelector('.confirm-question').textContent, 'Delete Night?');
  assert.deepEqual(requestsTo(p, '/api/v1/automations'), []);
  [...sheet.querySelectorAll('.confirm button')]
    .find((b) => b.textContent === 'Delete this automation')
    .click();
  await until(() => !p.sheet);
  assert.deepEqual(requestsTo(p, '/api/v1/automations'), [
    { method: 'DELETE', path: '/api/v1/automations/night', body: undefined },
  ]);
});

test('stream events while the editor is open do not rebuild it or lose what was typed', async () => {
  const p = await mount(automationHome());
  const sheet = p.openAutomation('Wake up');
  const name = sheet.querySelector('.automation-sheet > .field input');
  const row = sheet.querySelector('.action-row');
  p.type(name, 'Typed');
  p.server.change('automations', 'wake', { ...p.server.state.automations[0], name: 'Renamed elsewhere' });
  p.server.change('groups', 'den', { id: 'den', name: 'Den', type: 'room', deviceIds: [] });
  p.server.updateDevice('desk', { brightness: 10 });
  assert.equal(sheet.querySelector('.automation-sheet > .field input'), name);
  assert.equal(name.value, 'Typed');
  assert.equal(sheet.querySelector('.action-row'), row);
  assert.ok(
    [...row.querySelectorAll('select[aria-label=Lights] option')].some((o) => o.textContent === 'Den'),
    'a new room becomes a choice',
  );
  assert.equal(row.querySelector('select[aria-label=Lights]').value, 'group:bedroom');
  p.server.change('automations', 'wake', null);
  assert.equal(p.sheet, undefined, 'deleted elsewhere: the sheet closes');
});
