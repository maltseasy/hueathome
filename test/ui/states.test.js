// What the page shows in every state it can be in.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, test } from 'node:test';
import {
  FakeApi,
  bridgeDown,
  closePages,
  controls,
  home,
  mount,
  tick,
  unpaired,
  until,
} from '../support/page.js';

const stylesheet = fs.readFileSync(new URL('../../public/styles.css', import.meta.url), 'utf8');

afterEach(closePages);

// ---- connection ---------------------------------------------------------------

test('before the first response: shows "Connecting…" and nothing else', async () => {
  const p = await mount(home(), { refresh: false });
  assert.ok(p.visible(p.$('#loading')));
  assert.equal(p.$('#loading').textContent, 'Connecting…');
  assert.equal(p.$('#offline').hidden, true);
  assert.equal(p.$('#summary').textContent, '');
  assert.equal(p.$$('.tile').length, 0);
  assert.equal(p.visible(p.$('.card-pairing')), false);
});

test('server unreachable on first load: says so', async () => {
  const api = new FakeApi(home());
  api.offline = "Can't reach the server";
  const p = await mount(api);
  assert.equal(p.$('#offline').hidden, false);
  assert.equal(p.$('#offline').textContent, "Can't reach server");
  assert.equal(p.$$('.tile').length, 0);
});

test('server drops out later: keeps the lights on screen, flags it, and recovers', async () => {
  const p = await mount(home());
  p.api.offline = 'down';
  await p.dashboard.refresh();
  assert.equal(p.$('#offline').hidden, false);
  assert.equal(p.$$('.tile').length, 4);

  p.api.offline = null;
  await p.dashboard.refresh();
  assert.equal(p.$('#offline').hidden, true);
});

test('a slow, older response never overwrites a newer one', async () => {
  const api = new FakeApi(home());
  const pending = [];
  api.getState = () => new Promise((resolve) => pending.push(resolve));
  const p = await mount(api, { refresh: false });

  const first = p.dashboard.refresh();
  const second = p.dashboard.refresh();
  const newer = home();
  newer.devices[1].name = 'Newer name';
  pending[1](newer);
  await second;
  pending[0](home());
  await first;
  assert.ok(p.tile('Newer name'));
  assert.equal(p.tile('Desk lamp'), undefined);
});

// ---- not paired -----------------------------------------------------------------

test('not paired: shows only the pairing card', async () => {
  const p = await mount(unpaired());
  assert.ok(p.visible(p.$('.card-pairing')));
  assert.equal(p.$('.card-pairing h2').textContent, 'Connect your Hue Bridge');
  assert.deepEqual(p.texts('.card-pairing .steps li'), [
    "Type the bridge's IP address below. The Hue app shows it in its settings, with your bridge's details.",
    'Press the round link button on top of the bridge.',
    'Within 30 seconds, tap Pair.',
  ]);
  assert.equal(p.$('.card-pairing .field-label').textContent, 'Bridge IP address');
  assert.equal(p.$('#bridge-ip').placeholder, 'For example 192.168.1.20');
  assert.doesNotMatch(p.$('.card-pairing').textContent, /optional|automatically|blank/i);
  assert.equal(p.$('#loading').hidden, true);
  assert.equal(p.visible(p.$('.card-problem')), false);
  assert.equal(p.$$('.notice:not([hidden])').length, 0);
  assert.equal(p.$$('.section:not([hidden])').length, 0);
  assert.equal(p.$('#summary').textContent, '');
});

// ---- bridge problems --------------------------------------------------------------

test('bridge unreachable: explains the problem instead of showing an empty home', async () => {
  const p = await mount(bridgeDown());
  const card = p.$('.card-problem');
  assert.ok(p.visible(card));
  assert.equal(card.querySelector('h2').textContent, 'Problem with Philips Hue');
  assert.match(
    card.querySelector('.problem-detail').textContent,
    /Couldn't reach the Hue bridge at 10\.0\.0\.2/,
  );
  assert.equal(p.visible(p.$('.card-pairing')), false);
  assert.equal(p.$$('.notice:not([hidden])').length, 0);
});

test('bridge problem: offers to use a new address for the bridge, or to unpair', async () => {
  const card = (await mount(bridgeDown())).$('.card-problem');
  assert.equal(card.querySelector('.field-label').textContent, "The bridge's new IP address");
  assert.equal(card.querySelector('#bridge-new-ip').value, '');
  assert.equal(card.querySelector('#bridge-new-ip').placeholder, 'For example 192.168.1.20');
  assert.equal(card.querySelector('button[type=submit]').textContent, 'Use this address');
  assert.equal(card.querySelector('.button-secondary').textContent, 'Unpair');
  assert.match(card.textContent, /If its address has changed, enter the new one/);
});

test('bridge answers but refuses, or the server hit a bug: the card never says the bridge is out of reach', async () => {
  for (const error of [
    'The bridge refused: unauthorized user',
    'Something went wrong on the server. Its log has the details',
  ]) {
    const state = bridgeDown();
    state.drivers[0].error = error;
    const p = await mount(state);
    const card = p.$('.card-problem');
    assert.ok(p.visible(card));
    assert.equal(card.querySelector('h2').textContent, 'Problem with Philips Hue');
    assert.equal(card.querySelector('.problem-detail').textContent, error);
    assert.doesNotMatch(card.textContent, /can't reach|usually fixes itself/i);
    assert.match(card.textContent, /If it no longer accepts this server, or it is another bridge, unpair/);
  }
});

test('bridge comes back: the problem card goes away and lights appear', async () => {
  const p = await mount(bridgeDown());
  p.api.state = home();
  await p.dashboard.refresh();
  assert.equal(p.visible(p.$('.card-problem')), false);
  assert.equal(p.$$('.tile').length, 4);
});

// ---- paired, nothing to show --------------------------------------------------------

test('paired but the bridge has no lights: says so', async () => {
  const state = home();
  state.devices = [];
  state.groups = [];
  const p = await mount(state);
  const notices = p.$$('.notice:not([hidden])');
  assert.equal(notices.length, 1);
  assert.equal(notices[0].textContent, 'No lights found on the bridge yet.');
  assert.equal(p.visible(p.$('.card-pairing')), false);
});

// ---- adding lights ------------------------------------------------------------------

test('a paired home offers "Add a light" below the lights, idle until asked', async () => {
  const p = await mount(home());
  const card = p.$('.card-add');
  assert.ok(p.visible(card));
  assert.equal(card.querySelector('h2').textContent, 'Add a light');
  assert.equal(card.querySelectorAll('.steps li').length, 3);
  const button = card.querySelector('.button');
  assert.equal(button.textContent, 'Search for new lights');
  assert.equal(button.disabled, false);
  assert.equal(card.querySelector('.progress').textContent, '');
  assert.equal(card.querySelector('.message').textContent, '');
  assert.equal(p.$('#content').lastElementChild, card);
});

test('a bridge with no lights yet still offers "Add a light"', async () => {
  const state = home();
  state.devices = [];
  state.groups = [];
  const p = await mount(state);
  assert.ok(p.visible(p.$('.card-add')));
});

test('"Add a light" is not offered before connecting, when unpaired, or with the bridge down', async () => {
  for (const p of [
    await mount(home(), { refresh: false }),
    await mount(unpaired()),
    await mount(bridgeDown()),
  ]) {
    assert.equal(p.visible(p.$('.card-add')), false);
  }
});

// ---- paired home --------------------------------------------------------------------

test('home: rooms in name order, each with its lights in name order', async () => {
  const p = await mount(home());
  assert.equal(p.$('#loading').hidden, true);
  assert.deepEqual(p.texts('.rooms .room-name'), ['Bedroom', 'Office']);
  assert.deepEqual(
    [...p.room('Bedroom').querySelectorAll('.tile-name')].map((n) => n.textContent),
    ['Ceiling', 'Desk lamp'],
  );
  assert.deepEqual(
    [...p.room('Office').querySelectorAll('.tile-name')].map((n) => n.textContent),
    ['Plug'],
  );
});

test('home: lights outside every room are listed under "Other lights"', async () => {
  const p = await mount(home());
  const section = p
    .$$('.section:not([hidden])')
    .find((s) => s.querySelector('.section-title').textContent === 'Other lights');
  assert.ok(section);
  assert.deepEqual(
    [...section.querySelectorAll('.tile-name')].map((n) => n.textContent),
    ['Hallway'],
  );
});

test('home with no rooms at all: lights are listed under "Lights"', async () => {
  const state = home();
  state.groups = [];
  const p = await mount(state);
  assert.deepEqual(p.texts('.section:not([hidden]) .section-title'), ['Lights']);
  assert.equal(p.$$('.tile').length, 4);
});

test('home: each light appears exactly once', async () => {
  const p = await mount(home());
  assert.deepEqual(p.texts('.tile-name').sort(), ['Ceiling', 'Desk lamp', 'Hallway', 'Plug']);
});

test('home: zones get a switch and slider but no duplicate light tiles', async () => {
  const p = await mount(home());
  const zone = p.$('.zones .room');
  assert.equal(zone.querySelector('.room-name').textContent, 'Upstairs');
  assert.equal(zone.querySelectorAll('.tile').length, 0);
  assert.equal(controls(zone).status.textContent, 'On · 2 lights');
  assert.ok(controls(zone).power);
  assert.equal(controls(zone).brightness.value, '50');
});

test('home without zones: the Zones heading is hidden', async () => {
  const state = home();
  state.groups = state.groups.filter((g) => g.type === 'room');
  const p = await mount(state);
  assert.equal(p.texts('.section:not([hidden]) .section-title').includes('Zones'), false);
});

test('summary line counts lights that are on and reachable', async () => {
  const state = home();
  const p = await mount(state);
  assert.equal(p.$('#summary').textContent, '2 of 4 lights on'); // Hallway is "on" but unreachable

  for (const device of state.devices) device.on = false;
  await p.dashboard.refresh();
  assert.equal(p.$('#summary').textContent, 'All lights off');

  p.api.state.devices = [{ ...state.devices[1], on: true }];
  p.api.state.groups = [];
  await p.dashboard.refresh();
  assert.equal(p.$('#summary').textContent, '1 of 1 light on');
});

// ---- a light tile ----------------------------------------------------------------------

test('colour light that is on: shows its values and colour', async () => {
  const p = await mount(home());
  const tile = p.tile('Desk lamp');
  const c = controls(tile);
  assert.ok(tile.classList.contains('is-on'));
  assert.equal(c.power.checked, true);
  assert.equal(c.status.textContent, '40%');
  assert.equal(c.brightness.value, '40');
  assert.equal(c.temperature.value, '3000');
  assert.equal(c.customColor.value, '#ff0000');
  assert.equal(tile.style.getPropertyValue('--light'), '#ff0000');
});

test('light that is off: looks off but keeps its brightness setting', async () => {
  const p = await mount(home());
  const tile = p.tile('Ceiling');
  assert.equal(tile.classList.contains('is-on'), false);
  assert.equal(controls(tile).power.checked, false);
  assert.equal(controls(tile).status.textContent, 'Off');
  assert.equal(controls(tile).brightness.value, '80');
});

test('plain on/off plug: just a switch, status "On"', async () => {
  const p = await mount(home());
  const tile = p.tile('Plug');
  const c = controls(tile);
  assert.equal(c.status.textContent, 'On');
  assert.equal(c.brightness, null);
  assert.equal(c.moreToggle, null);
  assert.equal(tile.querySelectorAll('input:not(.name-input)').length, 1);
});

test('white light with adjustable temperature: "Temperature" section without colour swatches', async () => {
  const p = await mount(home());
  const c = controls(p.tile('Ceiling'));
  assert.equal(c.moreToggle.textContent, 'Temperature');
  assert.ok(c.temperature);
  assert.equal(c.presets.length, 0);
  assert.equal(c.customColor, null);
});

test('colour light: "Colour" section has temperature, eight presets and a custom picker', async () => {
  const p = await mount(home());
  const c = controls(p.tile('Desk lamp'));
  assert.equal(c.moreToggle.textContent, 'Colour');
  assert.ok(c.temperature);
  assert.equal(c.presets.length, 8);
  assert.ok(c.customColor);
});

test('unreachable light: marked, not counted as on, and every control but its name is disabled', async () => {
  const p = await mount(home());
  const tile = p.tile('Hallway');
  assert.ok(tile.classList.contains('is-unreachable'));
  assert.equal(tile.classList.contains('is-on'), false);
  assert.equal(controls(tile).status.textContent, 'Unreachable');
  const name = [...tile.querySelectorAll('.name-button, .name-input')];
  assert.ok([...tile.querySelectorAll('input, button')].every((el) => el.disabled || name.includes(el)));
  p.startRenaming();
  assert.ok(
    name.every((el) => !el.disabled),
    'the name lives on the bridge, so it can still be changed',
  );
});

test('unreachable light with colour controls: the section toggle and swatches are disabled too', async () => {
  const state = home();
  state.devices[1].reachable = false;
  const p = await mount(state);
  const c = controls(p.tile('Desk lamp'));
  assert.equal(c.moreToggle.disabled, true);
  assert.ok(c.presets.every((button) => button.disabled));
});

test('light becomes reachable again: controls are enabled and the mark is gone', async () => {
  const p = await mount(home());
  p.api.state.devices[2].reachable = true;
  await p.dashboard.refresh();
  const tile = p.tile('Hallway');
  assert.equal(tile.classList.contains('is-unreachable'), false);
  assert.ok(tile.classList.contains('is-on'));
  assert.ok([...tile.querySelectorAll('input')].every((el) => !el.disabled));
});

test('sliders expose how full they are, so the filled part can be drawn', async () => {
  const p = await mount(home());
  const ratio = (el) => Number(el.style.getPropertyValue('--ratio'));
  assert.ok(Math.abs(ratio(controls(p.tile('Desk lamp')).brightness) - 39 / 99) < 1e-9);
  assert.ok(Math.abs(ratio(controls(p.tile('Desk lamp')).temperature) - 1000 / 4500) < 1e-9);
});

test('every control has a spoken label that names its light or room', async () => {
  const p = await mount(home());
  const c = controls(p.tile('Desk lamp'));
  assert.equal(c.power.getAttribute('aria-label'), 'Desk lamp power');
  assert.equal(c.power.getAttribute('role'), 'switch');
  assert.equal(c.brightness.getAttribute('aria-label'), 'Desk lamp brightness');
  assert.equal(c.temperature.getAttribute('aria-label'), 'Desk lamp colour temperature');
  assert.equal(c.customColor.getAttribute('aria-label'), 'Desk lamp custom colour');
  assert.deepEqual(
    c.presets.map((b) => b.getAttribute('aria-label')),
    ['Red', 'Orange', 'Yellow', 'Green', 'Cyan', 'Blue', 'Purple', 'Pink'],
  );
  assert.equal(controls(p.room('Bedroom')).power.getAttribute('aria-label'), 'Bedroom power');
  for (const input of p.$$('.tile input, .room input')) assert.ok(input.getAttribute('aria-label'));
});

test('names that get cut off are available in full as a tooltip', async () => {
  const p = await mount(home());
  assert.equal(p.tile('Desk lamp').querySelector('.tile-name').title, 'Desk lamp');
  assert.equal(p.room('Bedroom').querySelector('.room-name').title, 'Bedroom');
});

test('normally names are plain text: they cannot be tapped, and the header offers "Rename"', async () => {
  const p = await mount(home());
  const edit = p.$('#edit-names');
  assert.equal(p.visible(edit), true);
  assert.equal(edit.textContent.trim(), 'Rename');
  assert.equal(edit.getAttribute('aria-pressed'), 'false');
  assert.equal(p.doc.body.classList.contains('is-editing'), false);
  assert.ok(p.$$('.name-button').every((button) => button.disabled));
});

test('with nothing to rename (unpaired, bridge down) there is no Rename button', async () => {
  assert.equal((await mount(unpaired())).$('#edit-names').hidden, true);
  assert.equal((await mount(bridgeDown())).$('#edit-names').hidden, true);
});

test('rename mode: every name is a button that says what it does; boxes stay hidden until used', async () => {
  const p = await mount(home());
  p.startRenaming();
  assert.equal(p.$('#edit-names').textContent, 'Done');
  assert.equal(p.$('#edit-names').getAttribute('aria-pressed'), 'true');
  assert.equal(p.doc.body.classList.contains('is-editing'), true);
  const buttons = p.$$('.name-button');
  assert.equal(buttons.length, 7, 'four lights, two rooms and a zone');
  for (const button of buttons) {
    assert.equal(button.disabled, false);
    assert.equal(button.getAttribute('aria-label'), `Rename ${button.textContent}`);
    assert.equal(p.visible(button), true);
  }
  for (const box of p.$$('.name-input')) assert.equal(p.visible(box), false);
});

test('rename box: holds the current name, limited to 32 characters, and is labelled', async () => {
  const p = await mount(home());
  const tile = p.tile('Desk lamp');
  p.startRenaming();
  tile.querySelector('.name-button').click();
  const box = tile.querySelector('.name-input');
  assert.equal(p.visible(box), true);
  assert.equal(p.visible(tile.querySelector('.name-button')), false);
  assert.equal(box.value, 'Desk lamp');
  assert.equal(box.maxLength, 32);
  assert.equal(box.getAttribute('aria-label'), 'New name for Desk lamp');
  assert.equal(p.doc.activeElement, box);
});

test('names are shown as text, never interpreted as HTML', async () => {
  const state = home();
  state.devices[3].name = '<img src=x onerror=alert(1)>';
  state.groups[0].name = '<b>Bedroom</b>';
  const p = await mount(state);
  assert.equal(p.$('.tile img'), null);
  assert.equal(p.$('.room-name b'), null);
  assert.ok(p.tile('<img src=x onerror=alert(1)>'));
  assert.ok(p.room('<b>Bedroom</b>'));
});

// ---- a room panel ------------------------------------------------------------------------

test('room status reflects how many of its lights are on', async () => {
  const state = home();
  const p = await mount(state);
  const status = () => controls(p.room('Bedroom')).status.textContent;
  assert.equal(status(), '1 of 2 on');

  state.devices[0].on = true;
  await p.dashboard.refresh();
  assert.equal(status(), 'All 2 on');

  state.devices[0].on = false;
  state.devices[1].on = false;
  state.groups[0].on = false;
  await p.dashboard.refresh();
  assert.equal(status(), 'All off');
  assert.equal(p.room('Bedroom').classList.contains('is-on'), false);
});

test('room shows its switch and brightness from the server', async () => {
  const p = await mount(home());
  const c = controls(p.room('Bedroom'));
  assert.equal(c.power.checked, true);
  assert.equal(c.brightness.value, '60');
  assert.ok(p.room('Bedroom').classList.contains('is-on'));
});

test('a room or zone that is off has its brightness bar dimmed, like a light that is off', async () => {
  const state = home();
  state.devices[1].on = false; // the other Bedroom light is off already
  state.groups[0].on = false;
  state.groups[2].on = false;
  const p = await mount(state);
  // The dimming is done by the stylesheet alone, which the test page does not load by itself.
  p.doc.head.append(Object.assign(p.doc.createElement('style'), { textContent: stylesheet }));
  const bar = (node) => {
    const style = p.window.getComputedStyle(controls(node).brightness);
    return { opacity: style.opacity, fill: style.getPropertyValue('--fill') };
  };

  const dimmed = bar(p.tile('Desk lamp'));
  assert.ok(Number(dimmed.opacity) < 1);
  assert.deepEqual(bar(p.room('Bedroom')), dimmed);
  assert.deepEqual(bar(p.room('Upstairs')), dimmed);

  state.devices[1].on = true;
  state.groups[0].on = true;
  state.groups[2].on = true;
  await p.dashboard.refresh();
  assert.equal(bar(p.room('Bedroom')).opacity, '1');
  assert.equal(bar(p.room('Upstairs')).opacity, '1');
});

test('room of plain plugs has a switch but no brightness slider', async () => {
  const p = await mount(home());
  assert.equal(controls(p.room('Office')).brightness, null);
  assert.ok(controls(p.room('Office')).power);
});

test('room that lists a light the bridge no longer reports: still renders', async () => {
  const state = home();
  state.groups[0].deviceIds.push('999');
  const p = await mount(state);
  assert.equal(p.room('Bedroom').querySelectorAll('.tile').length, 2);
  assert.equal(controls(p.room('Bedroom')).status.textContent, '1 of 3 on');
});

test('empty room: says it has no lights', async () => {
  const state = home();
  state.groups[1].deviceIds = [];
  state.groups[1].on = false;
  const p = await mount(state);
  assert.equal(controls(p.room('Office')).status.textContent, 'No lights');
});

// ---- staying in step with the server ---------------------------------------------------------

test('refresh updates values in place and reuses every element', async () => {
  const p = await mount(home());
  const tile = p.tile('Desk lamp');
  const slider = controls(tile).brightness;
  const room = p.room('Bedroom');

  p.api.state.devices[1].brightness = 75;
  p.api.state.devices[1].on = false;
  p.api.state.devices[1].color = '#00ff00';
  await p.dashboard.refresh();

  assert.equal(p.tile('Desk lamp'), tile);
  assert.equal(controls(tile).brightness, slider);
  assert.equal(p.room('Bedroom'), room);
  assert.equal(slider.value, '75');
  assert.equal(controls(tile).power.checked, false);
  assert.equal(controls(tile).status.textContent, 'Off');
  assert.equal(tile.style.getPropertyValue('--light'), '#00ff00');
});

test('renamed, added and removed lights and rooms are picked up', async () => {
  const p = await mount(home());
  const state = p.api.state;
  state.devices = state.devices.filter((d) => d.name !== 'Plug');
  state.devices[1].name = 'Reading lamp';
  state.devices.unshift({ ...state.devices[0], id: '7', name: 'Attic' });
  state.groups[0].deviceIds.push('7');
  state.groups = state.groups.filter((g) => g.name !== 'Office');
  await p.dashboard.refresh();

  assert.deepEqual(p.texts('.rooms .room-name'), ['Bedroom']);
  assert.deepEqual(
    [...p.room('Bedroom').querySelectorAll('.tile-name')].map((n) => n.textContent),
    ['Attic', 'Ceiling', 'Reading lamp'],
  );
  assert.equal(p.tile('Plug'), undefined);
  assert.equal(controls(p.tile('Reading lamp')).power.getAttribute('aria-label'), 'Reading lamp power');
});

test('a light moved into a room leaves "Other lights", and the heading hides when empty', async () => {
  const p = await mount(home());
  p.api.state.groups[1].deviceIds.push('4');
  await p.dashboard.refresh();
  assert.ok(p.room('Office').contains(p.tile('Hallway')));
  assert.equal(p.texts('.section:not([hidden]) .section-title').includes('Other lights'), false);
});

test('unpairing elsewhere: lights disappear and the pairing card returns', async () => {
  const p = await mount(home());
  p.api.state = unpaired();
  await p.dashboard.refresh();
  assert.equal(p.$$('.tile').length, 0);
  assert.equal(p.$$('.room').length, 0);
  assert.ok(p.visible(p.$('.card-pairing')));
  assert.equal(p.$('#summary').textContent, '');
});

// ---- polling -------------------------------------------------------------------------------

test('start() polls on a timer, skips while the tab is hidden, and stop() ends it', async () => {
  const p = await mount(home(), { refresh: false, pollMs: 10 });
  p.dashboard.start();
  await until(() => p.api.stateRequests >= 3);
  const whileVisible = p.api.stateRequests;
  assert.ok(whileVisible >= 3, `expected several polls, got ${whileVisible}`);

  Object.defineProperty(p.doc, 'hidden', { value: true, configurable: true });
  await tick(15); // let any in-flight poll finish
  const whenHidden = p.api.stateRequests;
  await tick(40);
  assert.equal(p.api.stateRequests, whenHidden);

  Object.defineProperty(p.doc, 'hidden', { value: false, configurable: true });
  p.doc.dispatchEvent(new p.window.Event('visibilitychange'));
  await tick(5);
  assert.ok(p.api.stateRequests > whenHidden, 'refreshes as soon as the tab is shown again');

  p.dashboard.stop();
  await tick(15);
  const afterStop = p.api.stateRequests;
  await tick(40);
  assert.equal(p.api.stateRequests, afterStop);
});
