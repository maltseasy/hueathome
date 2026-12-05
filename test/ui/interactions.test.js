// Everything a person can do on the page, and what happens when they do.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  bridgeDown,
  cardParts,
  closePages,
  controls,
  errorAnswer,
  home,
  mount,
  tick,
  unpaired,
  until,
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

test('tapping below the top of a tile does not switch it', async () => {
  const p = await mount(home());
  controls(p.tile('Desk lamp')).moreToggle.click();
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
  await settle();
  p.input(controls(tile).temperature, 4000);
  await settle();
  assert.deepEqual(p.server.actions, [
    [{ device: 'ceiling', set: { on: true, brightness: 30 } }],
    [{ device: 'ceiling', set: { kelvin: 4000 } }],
  ]);
});

test('choosing a colour on a light that is off turns it on', async () => {
  const state = home();
  state.devices[1].state.on = false;
  const p = await mount(state);
  controls(p.tile('Desk lamp')).presets[5].click();
  await settle();
  assert.deepEqual(p.server.actions, [[{ device: 'desk', set: { on: true, color: '#4d7cff' } }]]);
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

test('a colour and then the white slider while a request is in flight send only kelvin', async () => {
  const p = await mount(home());
  p.server.delayMs = 15;
  const c = controls(p.tile('Desk lamp'));
  p.input(c.brightness, 60);
  c.presets[0].click();
  p.input(c.temperature, 3000);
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

test('the colour section opens and closes, and says so to screen readers', async () => {
  const p = await mount(home());
  const c = controls(p.tile('Desk lamp'));
  c.moreToggle.click();
  assert.equal(c.more.hidden, false);
  assert.equal(c.moreToggle.getAttribute('aria-expanded'), 'true');
  c.moreToggle.click();
  assert.equal(c.more.hidden, true);
});

test('a preset colour: the tile takes it at once, and it is sent', async () => {
  const p = await mount(home());
  const tile = p.tile('Desk lamp');
  controls(tile).presets[1].click();
  assert.equal(tile.style.getPropertyValue('--light'), '#ff9a3c');
  await settle();
  assert.deepEqual(p.server.actions, [[{ device: 'desk', set: { color: '#ff9a3c' } }]]);
});

test('picking a custom colour sends it', async () => {
  const p = await mount(home());
  p.input(controls(p.tile('Desk lamp')).customColor, '#123456');
  await settle();
  assert.deepEqual(p.server.actions, [[{ device: 'desk', set: { color: '#123456' } }]]);
});

test('moving temperature: sent in kelvin and the tile previews the white', async () => {
  const p = await mount(home());
  const tile = p.tile('Desk lamp');
  p.input(controls(tile).temperature, 2000);
  assert.equal(tile.style.getPropertyValue('--light'), 'rgb(255 171 94)');
  await settle();
  assert.deepEqual(p.server.actions, [[{ device: 'desk', set: { kelvin: 2000 } }]]);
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

test('stream events while typing a name or an address do not rebuild or clear it', async () => {
  const state = home();
  state.integrations = bridgeDown().integrations;
  const p = await mount(state);
  const box = p.card('Philips Hue').querySelector('input');
  p.type(box, '10.0.0.9');
  box.focus();
  p.rename(p.tile('Desk lamp'), 'Desk', null);
  const nameBox = p.tile('Desk lamp').querySelector('.name-input');
  p.server.updateDevice('desk', { brightness: 12 });
  p.server.updateIntegration({ ...bridgeDown().integrations[0], message: 'Still trying.' });
  assert.equal(p.card('Philips Hue').querySelector('input'), box);
  assert.equal(box.value, '10.0.0.9');
  assert.equal(p.tile('Desk lamp').querySelector('.name-input'), nameBox);
  assert.equal(nameBox.value, 'Desk');
  assert.equal(nameBox.hidden, false);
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

// ---- renaming -------------------------------------------------------------------

test('renaming a light sends PATCH with the name alone, and it shows at once', async () => {
  const p = await mount(home());
  p.rename(p.tile('Desk lamp'), '  Reading   lamp ');
  assert.ok(p.tile('Reading lamp'));
  await settle();
  assert.deepEqual(p.server.requests, [
    { method: 'PATCH', path: '/api/v1/devices/desk', body: { name: 'Reading lamp' } },
  ]);
});

test('renaming a room and a zone sends group PATCHes', async () => {
  const p = await mount(home());
  p.rename(p.room('Bedroom'), 'Main bedroom');
  p.rename(p.room('Upstairs'), 'First floor');
  await settle();
  assert.deepEqual(
    p.server.requests.map((r) => [r.method, r.path, r.body]),
    [
      ['PATCH', '/api/v1/groups/bedroom', { name: 'Main bedroom' }],
      ['PATCH', '/api/v1/groups/upstairs', { name: 'First floor' }],
    ],
  );
});

test('outside rename mode a name cannot be opened, and in it a tile tap does not switch', async () => {
  const p = await mount(home());
  assert.equal(p.tile('Desk lamp').querySelector('.name-button').disabled, true);
  p.startRenaming();
  p.tile('Desk lamp').querySelector('.tile-head').click();
  await settle();
  assert.deepEqual(p.server.requests, []);
});

test('Escape cancels a rename and sends nothing', async () => {
  const p = await mount(home());
  p.rename(p.tile('Desk lamp'), 'Nope', 'Escape');
  await settle();
  assert.ok(p.tile('Desk lamp'));
  assert.deepEqual(p.server.requests, []);
});

test('a failed rename shows the error and puts the old name back', async () => {
  const p = await mount(home());
  p.server.handler = () => errorAnswer(400, 'bad_request', 'A name can be at most 32 characters.', 'name');
  p.rename(p.tile('Desk lamp'), 'Desk');
  await until(() => !p.$('#toast').hidden);
  assert.equal(p.$('#toast').textContent, 'A name can be at most 32 characters.');
  assert.ok(p.tile('Desk lamp'));
});

test('a rename in progress is not undone by an older name from the stream', async () => {
  const p = await mount(home());
  p.rename(p.tile('Desk lamp'), 'Desk');
  p.server.updateDevice('desk', { brightness: 41 });
  assert.ok(p.tile('Desk'));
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
  p.submit(cardParts(p.card('Philips Hue')).form('Search for new lights'));
  await settle();
  assert.deepEqual(p.server.requests, [
    { method: 'POST', path: '/api/v1/integrations/hue/search', body: {} },
  ]);
});

test('an action with a confirm asks first; Cancel sends nothing, confirming sends it', async () => {
  const p = await mount(home());
  const card = p.card('Philips Hue');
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
  assert.ok(p.card('Philips Hue').closest('.section'));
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
