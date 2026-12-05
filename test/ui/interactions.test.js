// Everything a person can do on the page, and what happens when they do.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { Toast } from '../../public/js/toast.js';
import { kelvinToHex } from '../../src/color.js';
import { bridgeDown, closePages, controls, home, mount, tick, unpaired, until } from '../support/page.js';

afterEach(closePages);

const ERROR_LINK_BUTTON = 'Press the round link button on the bridge, then try again within 30 seconds';

// ---- pairing -----------------------------------------------------------------------

test('regression: a bridge IP in the box is not wiped by background refreshes', async () => {
  const p = await mount(unpaired());
  const box = p.$('#bridge-ip');
  box.value = '10.0.0.2';
  await p.dashboard.refresh();
  await p.dashboard.refresh();
  assert.equal(p.$('#bridge-ip'), box, 'must be the same element, not a rebuilt one');
  assert.equal(box.value, '10.0.0.2');
});

test('Pair sends the typed address, trimmed', async () => {
  const p = await mount(unpaired());
  p.$('#bridge-ip').value = '  10.0.0.2 ';
  p.submit(p.$('.card-pairing'));
  await tick();
  assert.deepEqual(p.api.calls, [
    { kind: 'action', driver: 'hue', action: 'pair', body: { ip: '10.0.0.2' } },
  ]);
});

test('Pair with the box left empty shows what the server says: where to find the address', async () => {
  const p = await mount(unpaired());
  const askForIt =
    "Enter the bridge's IP address. The Hue app shows it in its settings, with your bridge's details";
  p.api.onAction = () => {
    throw new Error(askForIt);
  };
  p.submit(p.$('.card-pairing'));
  await tick(5);
  assert.deepEqual(p.api.calls[0].body, { ip: '' });
  assert.equal(p.$('.card-pairing .message').textContent, askForIt);
});

test('pressing Enter in the box pairs without reloading the page', async () => {
  const p = await mount(unpaired());
  const event = new p.window.Event('submit', { bubbles: true, cancelable: true });
  p.$('.card-pairing').dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  await tick();
  assert.equal(p.api.calls.length, 1);
});

test('while pairing: the button is disabled, says "Pairing…", and extra presses are ignored', async () => {
  const p = await mount(unpaired());
  let finish;
  p.api.onAction = () => new Promise((resolve) => (finish = resolve));
  const button = p.$('.card-pairing .button');

  p.submit(p.$('.card-pairing'));
  await tick();
  assert.equal(button.disabled, true);
  assert.equal(button.textContent, 'Pairing…');
  p.submit(p.$('.card-pairing'));
  await tick();
  assert.equal(p.api.calls.length, 1);

  finish();
  await tick(5);
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, 'Pair');
});

test('pairing fails: the reason is shown, stays through refreshes, and you can retry', async () => {
  const p = await mount(unpaired());
  p.api.onAction = () => {
    throw new Error(ERROR_LINK_BUTTON);
  };
  p.$('#bridge-ip').value = '10.0.0.2';
  p.submit(p.$('.card-pairing'));
  await tick(5);

  const message = p.$('.card-pairing .message');
  assert.equal(message.textContent, ERROR_LINK_BUTTON);
  assert.equal(message.getAttribute('role'), 'alert');
  await p.dashboard.refresh();
  assert.equal(message.textContent, ERROR_LINK_BUTTON);
  assert.equal(p.$('#bridge-ip').value, '10.0.0.2');
  assert.equal(p.$('.card-pairing .button').disabled, false);

  // Second attempt succeeds: the old message is cleared while it runs.
  p.api.onAction = () => {
    p.api.state = home();
  };
  p.submit(p.$('.card-pairing'));
  assert.equal(message.textContent, '');
  await tick(5);
  assert.equal(p.visible(p.$('.card-pairing')), false);
  assert.equal(p.$$('.tile').length, 4);
});

test('pairing succeeds: the card is replaced by the lights straight away', async () => {
  const p = await mount(unpaired());
  p.api.onAction = () => {
    p.api.state = home();
  };
  p.submit(p.$('.card-pairing'));
  await tick(5);
  assert.equal(p.visible(p.$('.card-pairing')), false);
  assert.deepEqual(p.texts('.rooms .room-name'), ['Bedroom', 'Office']);
});

// ---- bridge problem ---------------------------------------------------------------------

const DIFFERENT_BRIDGE = 'That is a different bridge. Unpair first, then pair with it.';

test('"Unpair" forgets the bridge and returns to a clean pairing card', async () => {
  const p = await mount(bridgeDown());
  p.api.onAction = () => {
    p.api.state = unpaired();
  };
  p.$('.card-problem .button-secondary').click();
  await tick(5);
  assert.deepEqual(p.api.calls, [{ kind: 'action', driver: 'hue', action: 'unpair', body: {} }]);
  assert.equal(p.visible(p.$('.card-problem')), false);
  assert.ok(p.visible(p.$('.card-pairing')));
  assert.equal(p.$('.card-pairing .message').textContent, '');
});

test('"Unpair" fails: says why and can be pressed again', async () => {
  const p = await mount(bridgeDown());
  p.api.onAction = () => {
    throw new Error("Can't reach the server");
  };
  const button = p.$('.card-problem .button-secondary');
  button.click();
  await tick(5);
  assert.equal(p.$('.card-problem .message').textContent, "Can't reach the server");
  assert.equal(button.disabled, false);
  assert.ok(p.visible(p.$('.card-problem')));
});

test('regression: a new address typed in the problem card is not wiped by background refreshes', async () => {
  const p = await mount(bridgeDown());
  const box = p.$('#bridge-new-ip');
  box.value = '10.0.0.7';
  await p.dashboard.refresh();
  await p.dashboard.refresh();
  assert.equal(p.$('#bridge-new-ip'), box, 'must be the same element, not a rebuilt one');
  assert.equal(box.value, '10.0.0.7');
});

test('"Use this address" sends the typed address, trimmed, and the lights come back', async () => {
  const p = await mount(bridgeDown());
  p.api.onAction = () => {
    p.api.state = home();
  };
  p.$('#bridge-new-ip').value = ' 10.0.0.7  ';
  p.submit(p.$('.card-problem form'));
  await tick(5);
  assert.deepEqual(p.api.calls, [
    { kind: 'action', driver: 'hue', action: 'pair', body: { ip: '10.0.0.7' } },
  ]);
  assert.equal(p.visible(p.$('.card-problem')), false);
  assert.equal(p.$$('.tile').length, 4);
  assert.equal(p.$('#bridge-new-ip').value, '', 'a later problem starts with an empty box');
});

test('"Use this address" fails: says why, keeps the address, and can be tried again', async () => {
  const p = await mount(bridgeDown());
  let finish;
  p.api.onAction = () =>
    new Promise((resolve, reject) => {
      finish = () => reject(new Error(DIFFERENT_BRIDGE));
    });
  const use = p.$('.card-problem button[type=submit]');
  p.$('#bridge-new-ip').value = '10.0.0.9';
  p.submit(p.$('.card-problem form'));
  await tick();
  assert.equal(use.disabled, true);
  assert.equal(p.$('.card-problem .button-secondary').disabled, true, 'no unpairing halfway through');
  p.submit(p.$('.card-problem form'));
  await tick();
  assert.equal(p.api.calls.length, 1, 'extra presses are ignored');

  finish();
  await tick(5);
  assert.equal(p.$('.card-problem .message').textContent, DIFFERENT_BRIDGE);
  assert.equal(p.$('#bridge-new-ip').value, '10.0.0.9');
  assert.equal(use.disabled, false);
  await p.dashboard.refresh();
  assert.equal(p.$('.card-problem .message').textContent, DIFFERENT_BRIDGE, 'stays through refreshes');
});

// ---- one light --------------------------------------------------------------------------

test('switching a light off: looks off at once and sends the command', async () => {
  const p = await mount(home());
  const tile = p.tile('Desk lamp');
  p.input(controls(tile).power, false);
  assert.equal(tile.classList.contains('is-on'), false);
  assert.equal(controls(tile).status.textContent, 'Off');
  await tick();
  assert.deepEqual(p.api.commands, [{ kind: 'device', driver: 'hue', id: '1', change: { on: false } }]);
});

test('switching a light on: looks on at once and sends the command', async () => {
  const p = await mount(home());
  const tile = p.tile('Ceiling');
  p.input(controls(tile).power, true);
  assert.ok(tile.classList.contains('is-on'));
  assert.equal(controls(tile).status.textContent, '80%');
  await tick();
  assert.deepEqual(p.api.commands, [{ kind: 'device', driver: 'hue', id: '2', change: { on: true } }]);
});

test('switching a plain plug', async () => {
  const p = await mount(home());
  p.input(controls(p.tile('Plug')).power, false);
  assert.equal(controls(p.tile('Plug')).status.textContent, 'Off');
  await tick();
  assert.deepEqual(p.api.commands[0], { kind: 'device', driver: 'hue', id: '3', change: { on: false } });
});

test('moving brightness: status and fill follow, and the value is sent as a number', async () => {
  const p = await mount(home());
  const c = controls(p.tile('Desk lamp'));
  p.input(c.brightness, 90);
  assert.equal(c.status.textContent, '90%');
  assert.ok(Math.abs(Number(c.brightness.style.getPropertyValue('--ratio')) - 89 / 99) < 1e-9);
  await tick();
  assert.deepEqual(p.api.commands, [{ kind: 'device', driver: 'hue', id: '1', change: { brightness: 90 } }]);
});

test('moving brightness on a light that is off shows it as on', async () => {
  const p = await mount(home());
  const tile = p.tile('Ceiling');
  p.input(controls(tile).brightness, 35);
  assert.equal(controls(tile).power.checked, true);
  assert.ok(tile.classList.contains('is-on'));
  assert.equal(controls(tile).status.textContent, '35%');
});

test('a control you just changed is not snapped back by a stale server value', async () => {
  const p = await mount(home());
  const c = controls(p.tile('Desk lamp'));
  p.input(c.brightness, 90);
  p.input(c.power, false);
  await p.dashboard.refresh(); // the server still reports brightness 40, on
  assert.equal(c.brightness.value, '90');
  assert.equal(c.power.checked, false);
  assert.equal(p.tile('Desk lamp').classList.contains('is-on'), false);
});

test('controls you did not touch keep following the server while another is held', async () => {
  const p = await mount(home());
  const c = controls(p.tile('Desk lamp'));
  p.input(c.brightness, 90);
  p.api.state.devices[1].kelvin = 5000;
  p.api.state.devices[0].on = true;
  await p.dashboard.refresh();
  assert.equal(c.temperature.value, '5000');
  assert.equal(controls(p.tile('Ceiling')).power.checked, true);
});

test('once the hold runs out, the server value wins again', async () => {
  const p = await mount(home(), { holdMs: 30 });
  const c = controls(p.tile('Desk lamp'));
  p.input(c.brightness, 90);
  await tick(50);
  await p.dashboard.refresh();
  assert.equal(c.brightness.value, '40');
});

test('dragging a slider: requests never overlap and the last value always arrives', async () => {
  const p = await mount(home());
  p.api.commandDelayMs = 10;
  const slider = controls(p.tile('Desk lamp')).brightness;
  for (const value of [50, 55, 60, 65, 70, 75]) p.input(slider, value);
  await until(() => p.api.inFlight === 0 && p.api.commands.at(-1)?.change.brightness === 75);
  const sent = p.api.commands.map((call) => call.change.brightness);
  assert.equal(sent[0], 50);
  assert.equal(sent.at(-1), 75);
  assert.ok(sent.length <= 3, `expected in-between values to be skipped, got ${sent}`);
  assert.equal(p.api.maxInFlight, 1);
});

test('changes to different lights are sent independently', async () => {
  const p = await mount(home());
  p.api.commandDelayMs = 10;
  p.input(controls(p.tile('Desk lamp')).power, false);
  p.input(controls(p.tile('Plug')).power, false);
  await tick();
  assert.equal(p.api.inFlight, 2);
});

test('after commands finish, the page re-reads the real state by itself', async () => {
  const p = await mount(home());
  const before = p.api.stateRequests;
  p.input(controls(p.tile('Desk lamp')).power, false);
  await until(() => p.api.stateRequests > before);
  assert.ok(p.api.stateRequests > before);
});

// ---- colour and temperature ---------------------------------------------------------------

test('the colour section opens and closes, and says so to screen readers', async () => {
  const p = await mount(home());
  const c = controls(p.tile('Desk lamp'));
  assert.equal(c.more.hidden, true);
  assert.equal(c.moreToggle.getAttribute('aria-expanded'), 'false');
  assert.equal(c.moreToggle.getAttribute('aria-controls'), c.more.id);

  c.moreToggle.click();
  assert.equal(c.more.hidden, false);
  assert.equal(c.moreToggle.getAttribute('aria-expanded'), 'true');

  c.moreToggle.click();
  assert.equal(c.more.hidden, true);
  assert.equal(c.moreToggle.getAttribute('aria-expanded'), 'false');
});

test('an open colour section stays open through refreshes; each tile has its own', async () => {
  const p = await mount(home());
  const desk = controls(p.tile('Desk lamp'));
  desk.moreToggle.click();
  await p.dashboard.refresh();
  assert.equal(desk.more.hidden, false);
  assert.equal(controls(p.tile('Ceiling')).more.hidden, true);
  assert.notEqual(desk.more.id, controls(p.tile('Ceiling')).more.id);
});

test('tapping a preset colour: the tile takes that colour at once and it is sent', async () => {
  const p = await mount(home());
  const tile = p.tile('Desk lamp');
  const blue = controls(tile).presets.find((b) => b.getAttribute('aria-label') === 'Blue');
  blue.click();
  assert.equal(tile.style.getPropertyValue('--light'), '#4d7cff');
  assert.equal(controls(tile).customColor.value, '#4d7cff');
  await tick();
  assert.deepEqual(p.api.commands, [
    { kind: 'device', driver: 'hue', id: '1', change: { color: '#4d7cff' } },
  ]);
});

test('every preset sends its own colour', async () => {
  const p = await mount(home());
  const presets = controls(p.tile('Desk lamp')).presets;
  for (const button of presets) {
    button.click();
    await tick(20);
  }
  assert.deepEqual(
    p.api.commands.map((call) => call.change.color),
    presets.map((button) => button.dataset.color),
  );
  assert.equal(new Set(p.api.commands.map((call) => call.change.color)).size, 8);
});

test('picking a custom colour sends it', async () => {
  const p = await mount(home());
  const tile = p.tile('Desk lamp');
  p.input(controls(tile).customColor, '#123456');
  assert.equal(tile.style.getPropertyValue('--light'), '#123456');
  await tick();
  assert.deepEqual(p.api.commands[0].change, { color: '#123456' });
});

test('moving temperature: sent in kelvin and the tile previews the white', async () => {
  const p = await mount(home());
  const tile = p.tile('Desk lamp');
  p.input(controls(tile).temperature, 6500);
  assert.equal(tile.style.getPropertyValue('--light'), 'rgb(223 234 255)');
  await tick();
  assert.deepEqual(p.api.commands[0].change, { kelvin: 6500 });
});

test('the white previewed for a temperature is the white the server reports for it', async () => {
  const p = await mount(home());
  const tile = p.tile('Desk lamp');
  const slider = controls(tile).temperature;
  const asCss = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(' ')})`;
  for (let kelvin = Number(slider.min); kelvin <= Number(slider.max); kelvin += Number(slider.step)) {
    p.input(slider, kelvin);
    assert.equal(tile.style.getPropertyValue('--light'), asCss(kelvinToHex(kelvin)), `at ${kelvin} K`);
  }
});

test('choosing a colour on a light that is off turns it on', async () => {
  const state = home();
  state.devices[1].on = false;
  const p = await mount(state);
  const tile = p.tile('Desk lamp');
  controls(tile).presets[0].click();
  assert.equal(controls(tile).power.checked, true);
  assert.ok(tile.classList.contains('is-on'));
});

test('a previewed colour is kept through stale refreshes, then gives way to the server', async () => {
  const p = await mount(home(), { holdMs: 30 });
  const tile = p.tile('Desk lamp');
  controls(tile).presets[3].click();
  await p.dashboard.refresh();
  assert.equal(tile.style.getPropertyValue('--light'), '#5bd66b');
  await tick(50);
  p.api.state.devices[1].color = '#5ad56a'; // what the bulb actually settled on
  await p.dashboard.refresh();
  assert.equal(tile.style.getPropertyValue('--light'), '#5ad56a');
});

// ---- rooms and zones ------------------------------------------------------------------------

test('switching a room off: one group command, and all its lights look off at once', async () => {
  const p = await mount(home());
  const room = p.room('Bedroom');
  p.input(controls(room).power, false);
  assert.equal(room.classList.contains('is-on'), false);
  assert.equal(controls(room).status.textContent, 'All off');
  assert.equal(controls(p.tile('Desk lamp')).power.checked, false);
  assert.equal(p.tile('Desk lamp').classList.contains('is-on'), false);
  await tick();
  assert.deepEqual(p.api.commands, [{ kind: 'group', driver: 'hue', id: '10', change: { on: false } }]);
});

test('switching a room on: all its lights look on at once', async () => {
  const state = home();
  state.devices[1].on = false;
  state.groups[0].on = false;
  const p = await mount(state);
  const room = p.room('Bedroom');
  p.input(controls(room).power, true);
  assert.equal(controls(room).status.textContent, 'All 2 on');
  assert.ok(p.tile('Ceiling').classList.contains('is-on'));
  assert.ok(p.tile('Desk lamp').classList.contains('is-on'));
  await tick();
  assert.deepEqual(p.api.commands[0].change, { on: true });
});

test('room brightness: one group command; every light in it shows the new level and turns on', async () => {
  const p = await mount(home());
  const room = p.room('Bedroom');
  p.input(controls(room).brightness, 25);
  assert.equal(controls(p.tile('Desk lamp')).brightness.value, '25');
  assert.equal(controls(p.tile('Ceiling')).brightness.value, '25');
  assert.equal(controls(p.tile('Ceiling')).power.checked, true);
  assert.equal(controls(room).status.textContent, 'All 2 on');
  await tick();
  assert.deepEqual(p.api.commands, [{ kind: 'group', driver: 'hue', id: '10', change: { brightness: 25 } }]);
});

test('a room command does not touch lights in other rooms or unreachable lights', async () => {
  const state = home();
  state.groups[0].deviceIds.push('4'); // Hallway (unreachable) joins the Bedroom
  const p = await mount(state);
  p.input(controls(p.room('Bedroom')).power, false);
  assert.equal(controls(p.tile('Plug')).power.checked, true);
  assert.equal(controls(p.tile('Hallway')).power.checked, true);
  assert.equal(controls(p.tile('Hallway')).status.textContent, 'Unreachable');
});

test('switching off the last lit light in a room switches the room off; switching one on brings it back', async () => {
  const p = await mount(home());
  const room = p.room('Bedroom');
  p.input(controls(p.tile('Desk lamp')).power, false);
  assert.equal(controls(room).power.checked, false);
  assert.equal(controls(room).status.textContent, 'All off');
  assert.equal(room.classList.contains('is-on'), false);

  p.input(controls(p.tile('Ceiling')).power, true);
  assert.equal(controls(room).power.checked, true);
  assert.equal(controls(room).status.textContent, '1 of 2 on');
  await tick(30);
  assert.deepEqual(
    p.api.commands.map((call) => [call.kind, call.id]),
    [
      ['device', '1'],
      ['device', '2'],
    ],
    'changing single lights must not send room commands',
  );
});

test('zone switch and slider send group commands for the zone', async () => {
  const p = await mount(home());
  const zone = p.$('.zones .room');
  p.input(controls(zone).power, false);
  assert.equal(controls(zone).status.textContent, 'Off · 2 lights');
  await tick(20);
  p.input(controls(zone).brightness, 70);
  assert.equal(controls(zone).status.textContent, 'On · 2 lights');
  await tick(20);
  assert.deepEqual(p.api.commands, [
    { kind: 'group', driver: 'hue', id: '20', change: { on: false } },
    { kind: 'group', driver: 'hue', id: '20', change: { brightness: 70 } },
  ]);
});

test('a light under "Other lights" can be controlled like any other', async () => {
  const state = home();
  state.devices[2].reachable = true;
  const p = await mount(state);
  p.input(controls(p.tile('Hallway')).brightness, 10);
  await tick();
  assert.deepEqual(p.api.commands, [{ kind: 'device', driver: 'hue', id: '4', change: { brightness: 10 } }]);
});

// ---- adding lights ------------------------------------------------------------------------------

const SEARCHING = 'Searching for about a minute. New lights appear as they are found.';
const newBulb = (p, id = '9', name = 'New bulb') =>
  p.api.state.devices.push({ ...p.api.state.devices[0], id, name });
const addCard = (p) => ({
  button: p.$('.card-add .button'),
  progress: p.$('.card-add .progress'),
  message: p.$('.card-add .message'),
});

test('Search asks the bridge once; meanwhile the button says "Searching…" and ignores presses', async () => {
  const p = await mount(home());
  const { button, progress } = addCard(p);
  button.click();
  assert.equal(button.disabled, true);
  assert.equal(button.textContent, 'Searching…');
  button.click();
  await tick();
  button.click();
  assert.deepEqual(p.api.calls, [{ kind: 'action', driver: 'hue', action: 'search', body: {} }]);
  assert.equal(progress.textContent, SEARCHING);
  assert.equal(button.disabled, true);
});

test('a light found during the search gets a tile and is named, while the search carries on', async () => {
  const p = await mount(home());
  const { button, progress } = addCard(p);
  button.click();
  await tick();
  await p.dashboard.refresh();
  assert.equal(progress.textContent, SEARCHING, 'lights that were already there are not news');

  newBulb(p);
  await p.dashboard.refresh();
  assert.ok(p.tile('New bulb'));
  assert.equal(progress.textContent, 'Found New bulb. Still searching…');
  assert.equal(button.disabled, true);

  newBulb(p, '12', 'Second bulb');
  await p.dashboard.refresh();
  assert.equal(progress.textContent, 'Found New bulb, Second bulb. Still searching…');
});

test('when the search ends, it says what was found and can be run again', async () => {
  const p = await mount(home(), { searchMs: 30 });
  const { button, progress } = addCard(p);
  button.click();
  await tick();
  newBulb(p);
  await p.dashboard.refresh();
  await until(() => !button.disabled);
  assert.equal(progress.textContent, 'Found New bulb.');
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, 'Search for new lights');

  button.click();
  await tick();
  assert.equal(progress.textContent, SEARCHING, 'a new search starts from a clean slate');
  assert.equal(p.api.calls.length, 2);
});

test('a search that finds nothing says what to check', async () => {
  const p = await mount(home(), { searchMs: 20 });
  const { button, progress } = addCard(p);
  button.click();
  await until(() => !button.disabled);
  assert.equal(
    progress.textContent,
    'No new lights found. Check the bulb is on, in pairing mode and next to the bridge, then search again.',
  );
  assert.equal(button.disabled, false);
  await p.dashboard.refresh();
  assert.match(progress.textContent, /^No new lights found/, 'the result stays through refreshes');
});

test('a light renamed during a search is not mistaken for a new one', async () => {
  const p = await mount(home());
  addCard(p).button.click();
  await tick();
  p.api.state.devices[0].name = 'Renamed';
  await p.dashboard.refresh();
  assert.equal(addCard(p).progress.textContent, SEARCHING);
});

test('a search that cannot start shows the reason and can be retried', async () => {
  const p = await mount(home());
  const { button, progress, message } = addCard(p);
  p.api.onAction = () => {
    throw new Error("Couldn't reach the Hue bridge at 10.0.0.2 (connection failed)");
  };
  button.click();
  await tick();
  assert.equal(message.textContent, "Couldn't reach the Hue bridge at 10.0.0.2 (connection failed)");
  assert.equal(progress.textContent, '');
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, 'Search for new lights');

  p.api.onAction = null;
  button.click();
  await tick();
  assert.equal(message.textContent, '');
  assert.equal(progress.textContent, SEARCHING);
});

test('the "Add a light" card is never rebuilt by refreshes', async () => {
  const p = await mount(home());
  const { button } = addCard(p);
  button.click();
  await tick();
  await p.dashboard.refresh();
  await p.dashboard.refresh();
  assert.equal(addCard(p).button, button);
  assert.equal(button.textContent, 'Searching…');
});

// ---- tapping a tile ---------------------------------------------------------------------------

test('tapping the top of a tile (not just the small switch) turns the light off and on', async () => {
  const p = await mount(home());
  const tile = p.tile('Desk lamp');
  tile.querySelector('.tile-name').click();
  assert.equal(controls(tile).power.checked, false);
  assert.equal(controls(tile).status.textContent, 'Off');
  await tick(20);
  tile.querySelector('.swatch').click();
  assert.equal(controls(tile).power.checked, true);
  await tick(20);
  assert.deepEqual(
    p.api.commands.map((call) => [call.id, call.change]),
    [
      ['1', { on: false }],
      ['1', { on: true }],
    ],
  );
});

test('using the switch itself still sends exactly one command', async () => {
  const p = await mount(home());
  const power = controls(p.tile('Plug')).power;
  power.click();
  await tick(20);
  assert.deepEqual(
    p.api.commands.map((call) => call.change),
    [{ on: false }],
  );
});

test('tapping an unreachable tile does nothing', async () => {
  const p = await mount(home());
  p.tile('Hallway').querySelector('.tile-head').click();
  await tick(20);
  assert.deepEqual(p.api.commands, []);
});

test('tapping below the top of a tile (sliders, colour section) does not switch it', async () => {
  const p = await mount(home());
  const tile = p.tile('Desk lamp');
  tile.click();
  controls(tile).moreToggle.click();
  await tick(20);
  assert.deepEqual(p.api.commands, []);
});

test('tapping a tile switches the room status too', async () => {
  const p = await mount(home());
  p.tile('Desk lamp').querySelector('.tile-head').click();
  assert.equal(controls(p.room('Bedroom')).status.textContent, 'All off');
  assert.equal(controls(p.room('Bedroom')).power.checked, false);
});

// ---- sliders under a finger ---------------------------------------------------------------------

test('dragging sideways from anywhere on a slider sets it to where the finger is', async () => {
  const p = await mount(home());
  const slider = controls(p.tile('Desk lamp')).brightness;
  p.touch(slider, [
    [20, 10],
    [60, 11],
    [150, 12],
  ]);
  assert.equal(slider.value, '75');
  assert.equal(controls(p.tile('Desk lamp')).status.textContent, '75%');
  await until(() => p.api.commands.at(-1)?.change.brightness === 75);
  assert.equal(p.api.commands.at(-1).change.brightness, 75);
});

test('a tap on a slider jumps to that spot', async () => {
  const p = await mount(home());
  const slider = controls(p.room('Bedroom')).brightness;
  p.touch(slider, [[50, 10]]);
  assert.equal(slider.value, '26');
  await tick(20);
  assert.deepEqual(p.api.commands, [{ kind: 'group', driver: 'hue', id: '10', change: { brightness: 26 } }]);
});

test('a touch that turns into a scroll changes nothing', async () => {
  const p = await mount(home());
  const slider = controls(p.tile('Desk lamp')).brightness;
  p.touch(slider, [[150, 10]], { end: 'pointercancel' });
  p.touch(
    slider,
    [
      [150, 10],
      [153, 60],
    ],
    { end: 'pointercancel' },
  );
  await tick(20);
  assert.equal(slider.value, '40');
  assert.deepEqual(p.api.commands, []);
});

test('a finger dragged past either end stops at the limit', async () => {
  const p = await mount(home());
  const slider = controls(p.tile('Desk lamp')).brightness;
  p.touch(slider, [
    [100, 10],
    [400, 10],
  ]);
  assert.equal(slider.value, '100');
  p.touch(slider, [
    [100, 10],
    [-50, 10],
  ]);
  assert.equal(slider.value, '1');
});

test('the temperature slider follows a finger in its own steps', async () => {
  const p = await mount(home());
  const slider = controls(p.tile('Desk lamp')).temperature;
  p.touch(slider, [[100, 10]]);
  assert.equal(slider.value, '4300');
});

test('touching the slider of an unreachable light does nothing', async () => {
  const p = await mount(home());
  const slider = controls(p.tile('Hallway')).brightness;
  p.touch(slider, [[20, 10]]);
  assert.equal(slider.value, '100');
  assert.deepEqual(p.api.commands, []);
});

test('a mouse is left to the slider itself', async () => {
  const p = await mount(home());
  const slider = controls(p.tile('Desk lamp')).brightness;
  for (const type of ['pointerdown', 'pointerup']) {
    const event = new p.window.Event(type, { bubbles: true });
    Object.assign(event, { pointerId: 1, pointerType: 'mouse', clientX: 150, clientY: 10 });
    slider.parentElement.dispatchEvent(event);
  }
  assert.equal(slider.value, '40');
});

// ---- renaming ---------------------------------------------------------------------------------

test('renaming a light: tap the name, type, Enter; the new name shows at once and is sent', async () => {
  const p = await mount(home());
  const tile = p.tile('Desk lamp');
  p.rename(tile, 'Reading lamp');
  assert.equal(tile.querySelector('.tile-name').textContent, 'Reading lamp');
  assert.equal(p.visible(tile.querySelector('.name-input')), false);
  assert.equal(p.doc.activeElement, tile.querySelector('.name-button'));
  await tick();
  assert.deepEqual(p.api.calls, [{ kind: 'rename-device', driver: 'hue', id: '1', name: 'Reading lamp' }]);
});

test('outside rename mode, a name cannot be opened for renaming', async () => {
  const p = await mount(home());
  const tile = p.tile('Desk lamp');
  tile.querySelector('.name-button').click();
  assert.equal(p.visible(tile.querySelector('.name-input')), false);
});

test('in rename mode, tapping a tile does not switch the light', async () => {
  const p = await mount(home());
  p.startRenaming();
  p.tile('Desk lamp').querySelector('.tile-head').click();
  await tick(20);
  assert.deepEqual(p.api.commands, []);
});

test('Done leaves rename mode and saves a name still being typed', async () => {
  const p = await mount(home());
  p.startRenaming();
  const tile = p.tile('Desk lamp');
  tile.querySelector('.name-button').click();
  tile.querySelector('.name-input').value = 'Reading lamp';
  p.$('#edit-names').click();
  await tick();
  assert.equal(p.$('#edit-names').textContent, 'Rename');
  assert.ok(p.$$('.name-button').every((button) => button.disabled));
  assert.equal(p.visible(tile.querySelector('.name-input')), false);
  assert.deepEqual(p.api.calls, [{ kind: 'rename-device', driver: 'hue', id: '1', name: 'Reading lamp' }]);
});

test('rename mode survives refreshes and covers lights that appear later', async () => {
  const p = await mount(home());
  p.startRenaming();
  p.api.state.devices.push({ ...p.api.state.devices[3], id: '9', name: 'New plug' });
  await p.dashboard.refresh();
  assert.equal(p.$('#edit-names').textContent, 'Done');
  assert.equal(p.tile('New plug').querySelector('.name-button').disabled, false);
});

test('leaving the rename box saves too', async () => {
  const p = await mount(home());
  p.rename(p.tile('Plug'), 'Fan', 'blur');
  await tick();
  assert.deepEqual(p.api.calls, [{ kind: 'rename-device', driver: 'hue', id: '3', name: 'Fan' }]);
});

test('Escape cancels a rename and sends nothing', async () => {
  const p = await mount(home());
  const tile = p.tile('Desk lamp');
  p.rename(tile, 'Oops', 'Escape');
  await tick();
  assert.equal(tile.querySelector('.tile-name').textContent, 'Desk lamp');
  assert.equal(p.visible(tile.querySelector('.name-input')), false);
  assert.deepEqual(p.api.calls, []);
});

test('an empty or unchanged name sends nothing; spaces are tidied', async () => {
  const p = await mount(home());
  p.rename(p.tile('Desk lamp'), '   ');
  p.rename(p.tile('Desk lamp'), ' Desk lamp ');
  p.rename(p.tile('Plug'), '  Coffee   machine ');
  await tick();
  assert.equal(p.tile('Desk lamp').querySelector('.tile-name').textContent, 'Desk lamp');
  assert.deepEqual(p.api.calls, [{ kind: 'rename-device', driver: 'hue', id: '3', name: 'Coffee machine' }]);
});

test('renaming a room and a zone sends group renames', async () => {
  const p = await mount(home());
  p.rename(p.room('Bedroom'), 'Main bedroom');
  p.rename(p.room('Upstairs'), 'Top floor');
  await tick();
  assert.deepEqual(p.api.calls, [
    { kind: 'rename-group', driver: 'hue', id: '10', name: 'Main bedroom' },
    { kind: 'rename-group', driver: 'hue', id: '20', name: 'Top floor' },
  ]);
  assert.ok(p.room('Main bedroom'));
  assert.ok(p.room('Top floor'));
});

test('renaming an unreachable light works', async () => {
  const p = await mount(home());
  p.rename(p.tile('Hallway'), 'Landing');
  await tick();
  assert.equal(p.api.calls[0].name, 'Landing');
});

test('a rename in progress is not undone by an older name from the server', async () => {
  const p = await mount(home());
  p.api.commandDelayMs = 30;
  const tile = p.tile('Desk lamp');
  p.rename(tile, 'Reading lamp');
  await p.dashboard.refresh();
  assert.equal(tile.querySelector('.tile-name').textContent, 'Reading lamp');
});

test('typing in the rename box is not disturbed by background refreshes', async () => {
  const p = await mount(home());
  const tile = p.tile('Desk lamp');
  p.startRenaming();
  tile.querySelector('.name-button').click();
  const box = tile.querySelector('.name-input');
  box.value = 'Half typ';
  await p.dashboard.refresh();
  await p.dashboard.refresh();
  assert.equal(tile.querySelector('.name-input'), box, 'must be the same element, not a rebuilt one');
  assert.equal(box.value, 'Half typ');
  assert.equal(p.visible(box), true);
});

test('after a rename the page re-reads the server and follows its name and order', async () => {
  const p = await mount(home(), { holdMs: 300 });
  const tile = p.tile('Plug');
  p.rename(tile, 'Zzz');
  p.api.state.devices.find((d) => d.id === '3').name = 'Zzz!';
  await tick(10);
  assert.equal(tile.querySelector('.tile-name').textContent, 'Zzz');
  await tick(300);
  await p.dashboard.refresh();
  assert.equal(tile.querySelector('.tile-name').textContent, 'Zzz!');
  assert.equal(controls(tile).power.getAttribute('aria-label'), 'Zzz! power');
});

test('a failed rename shows the error and puts the old name back', async () => {
  const p = await mount(home());
  p.api.renameError = 'The bridge refused: name too long';
  const tile = p.tile('Desk lamp');
  p.rename(tile, 'Reading lamp');
  await tick(10);
  assert.equal(p.$('#toast').hidden, false);
  assert.equal(p.$('#toast').textContent, 'The bridge refused: name too long');
  assert.equal(tile.querySelector('.tile-name').textContent, 'Desk lamp');
});

// ---- when a command fails --------------------------------------------------------------------

test('command fails: the reason pops up, and the control goes back to the real state', async () => {
  const p = await mount(home());
  p.api.commandError = 'The bridge refused: device is unreachable';
  const tile = p.tile('Desk lamp');
  p.input(controls(tile).power, false);
  await until(() => controls(tile).power.checked); // command fails, then the page re-reads the state

  const toast = p.$('#toast');
  assert.equal(toast.hidden, false);
  assert.equal(toast.textContent, 'The bridge refused: device is unreachable');
  assert.equal(toast.getAttribute('role'), 'alert');
  assert.equal(controls(tile).power.checked, true, 'the switch must not keep claiming the light is off');
  assert.ok(tile.classList.contains('is-on'));
});

test('room command fails: the room and its lights go back to the real state', async () => {
  const p = await mount(home());
  p.api.commandError = 'nope';
  p.input(controls(p.room('Bedroom')).power, false);
  await until(() => controls(p.room('Bedroom')).power.checked);
  assert.equal(controls(p.room('Bedroom')).power.checked, true);
  assert.equal(controls(p.tile('Desk lamp')).power.checked, true);
  assert.equal(controls(p.room('Bedroom')).status.textContent, '1 of 2 on');
});

test('tapping the error message dismisses it', async () => {
  const p = await mount(home());
  p.api.commandError = 'nope';
  p.input(controls(p.tile('Plug')).power, false);
  await tick(10);
  p.$('#toast').click();
  assert.equal(p.$('#toast').hidden, true);
});

test('the error message goes away by itself, and a new error restarts the clock', async () => {
  const p = await mount(home());
  const element = p.$('#toast');
  const toast = new Toast(element, { durationMs: 30 });
  toast.show('first');
  await tick(20);
  toast.show('second');
  await tick(20);
  assert.equal(element.hidden, false);
  assert.equal(element.textContent, 'second');
  await tick(25);
  assert.equal(element.hidden, true);
});
