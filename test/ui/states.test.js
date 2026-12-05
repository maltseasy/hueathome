// What the page shows in every state it can be in.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, test } from 'node:test';
import {
  bridgeDown,
  cardParts,
  closePages,
  controls,
  device,
  home,
  hueOk,
  hueSetup,
  mount,
  unpaired,
} from '../support/page.js';

const stylesheet = fs.readFileSync(new URL('../../public/styles.css', import.meta.url), 'utf8');

afterEach(closePages);

// ---- connection ---------------------------------------------------------------

test('before the snapshot arrives: shows "Connecting…" and nothing else', async () => {
  const p = await mount(home(), { connect: false });
  assert.ok(p.visible(p.$('#loading')));
  assert.equal(p.$('#loading').textContent, 'Connecting…');
  assert.equal(p.$('#offline').hidden, true);
  assert.equal(p.$('#summary').textContent, '');
  assert.equal(p.$$('.tile').length, 0);
  assert.equal(p.$$('.card-integration').length, 0);
  assert.equal(p.$('#all-off').hidden, true);
  assert.equal(p.$('#edit-names').hidden, true);
});

test('the page opens the event stream and nothing else to learn the state', async () => {
  const p = await mount(home());
  assert.deepEqual(
    p.server.streams.map((s) => s.url),
    ['/api/v1/events'],
  );
  assert.deepEqual(p.server.requests, []);
});

test('cannot reach the server on first load: says so and keeps "Connecting…"', async () => {
  const p = await mount(home(), { connect: false });
  p.server.fail();
  assert.ok(p.visible(p.$('#offline')));
  assert.equal(p.$('#offline').textContent, "Can't reach the server. Retrying…");
  assert.ok(p.visible(p.$('#loading')));
});

test('server drops out later: keeps the lights on screen, flags it, and recovers', async () => {
  const p = await mount(home());
  p.server.fail();
  assert.ok(p.visible(p.$('#offline')));
  assert.equal(p.$$('.tile').length, 4);

  p.server.connect();
  assert.equal(p.$('#offline').hidden, true);
});

// ---- integrations -------------------------------------------------------------------

test('first run: the integration card shows its message, fields and buttons from its actions', async () => {
  const p = await mount(unpaired());
  const card = p.card('Philips Hue');
  assert.ok(p.visible(card));
  const parts = cardParts(card);
  assert.equal(parts.status, 'Not set up');
  assert.match(
    parts.message,
    /shows it in its settings, with your bridge.s details\. Then press the round link button/,
  );
  assert.deepEqual(parts.fields, [
    { label: 'Bridge IP address', placeholder: 'For example 192.168.1.20', value: '' },
  ]);
  assert.deepEqual(parts.buttons, ['Pair']);
  assert.equal(p.$('#loading').hidden, true);
  assert.equal(p.$$('.notice:not([hidden])').length, 0);
  assert.equal(p.$$('.section:not([hidden])').length, 0);
  assert.equal(p.$('#summary').textContent, '');
});

test('first run with two integrations: every card shows at the top', async () => {
  const state = unpaired();
  state.integrations.push({ ...hueSetup(), id: 'govee', name: 'Govee', actions: [] });
  const p = await mount(state);
  assert.deepEqual(p.texts('.home > .integrations .card-integration h2'), ['Philips Hue', 'Govee']);
});

test('integration unreachable: its card leads the page with the "Use this address" field', async () => {
  const state = home();
  state.integrations = bridgeDown().integrations;
  const p = await mount(state);
  const card = p.card('Philips Hue');
  assert.equal(p.$('.home').firstElementChild.firstElementChild, card);
  const parts = cardParts(card);
  assert.equal(parts.status, 'Not responding');
  assert.match(parts.message, /Can't reach the Hue bridge at 10\.0\.0\.2/);
  assert.deepEqual(parts.fields, [
    { label: "The bridge's new IP address", placeholder: 'For example 192.168.1.20', value: '' },
  ]);
  assert.deepEqual(parts.buttons, ['Use this address', 'Unpair']);
});

test('integration ok with lights: its card waits under "Integrations" at the bottom', async () => {
  const p = await mount(home());
  const card = p.card('Philips Hue');
  assert.ok(p.visible(card));
  assert.equal(card.closest('.section').querySelector('.section-title').textContent, 'Integrations');
  assert.equal(p.$('.home').lastElementChild, card.closest('.section'));
  assert.equal(cardParts(card).status, 'Connected');
  assert.deepEqual(cardParts(card).buttons, ['Search for new lights', 'Unpair']);
  assert.deepEqual(cardParts(card).fields, []);
});

test('integration ok with a warning: the warning shows on its card', async () => {
  const state = home();
  state.integrations = [hueOk({ message: 'The bridge has a software update waiting.' })];
  const p = await mount(state);
  assert.equal(cardParts(p.card('Philips Hue')).message, 'The bridge has a software update waiting.');
});

test('paired but no lights yet: says so, with the card offering a search', async () => {
  const state = home();
  state.devices = [];
  state.groups = [];
  const p = await mount(state);
  assert.ok(p.visible(p.$('.home > .notice')));
  assert.equal(p.$('.notice:not([hidden])').textContent, 'No lights yet.');
  const card = p.card('Philips Hue');
  assert.equal(card.closest('.section'), null, 'shown at the top, not in the bottom section');
  assert.deepEqual(cardParts(card).buttons, ['Search for new lights', 'Unpair']);
  assert.equal(p.$('#all-off').hidden, true);
});

test('"No lights yet" is not claimed while an integration needs a person', async () => {
  const p = await mount(bridgeDown());
  assert.equal(p.$$('.notice:not([hidden])').length, 0);
});

// ---- the home ----------------------------------------------------------------

test('home: rooms in name order, each with its lights in name order', async () => {
  const p = await mount(home());
  assert.deepEqual(p.texts('.rooms > .room > .room-head .room-name'), ['Bedroom', 'Office']);
  assert.deepEqual(p.texts('.rooms .room:first-child .tile-name'), ['Ceiling', 'Desk lamp']);
});

test('home: lights in no room are listed under "Other lights"', async () => {
  const p = await mount(home());
  const section = p.tile('Hallway').closest('.section');
  assert.equal(section.querySelector('.section-title').textContent, 'Other lights');
});

test('home with no rooms at all: lights are listed under "Lights"', async () => {
  const state = home();
  state.groups = [];
  const p = await mount(state);
  assert.equal(p.tile('Hallway').closest('.section').querySelector('.section-title').textContent, 'Lights');
  assert.equal(p.$$('.tile').length, 4);
});

test('home: each light appears exactly once, and parts of a lamp are not listed', async () => {
  const state = home();
  state.devices.push(device('ring', 'Floor lamp ring', { parent: 'desk' }));
  const p = await mount(state);
  assert.deepEqual(p.texts('.tile-name').sort(), ['Ceiling', 'Desk lamp', 'Hallway', 'Plug']);
});

test('zone: a switch and slider, no duplicate tiles, its status counts lights', async () => {
  const p = await mount(home());
  const zone = p.room('Upstairs');
  assert.ok(zone.closest('.zones'));
  assert.equal(zone.querySelectorAll('.tile').length, 0);
  assert.ok(controls(zone).power.checked);
  assert.equal(controls(zone).status.textContent, 'On · 2 lights');
  assert.equal(controls(zone).brightness.value, '40');
});

test('home without zones: the Zones heading is hidden', async () => {
  const state = home();
  state.groups = state.groups.filter((g) => g.type === 'room');
  const p = await mount(state);
  assert.equal(p.texts('.section:not([hidden]) > .section-title').includes('Zones'), false);
});

test('summary counts lights that are on and reachable, not plugs', async () => {
  const p = await mount(home());
  assert.equal(p.$('#summary').textContent, '1 of 3 lights on');
  assert.ok(p.visible(p.$('#all-off')));
  p.server.updateDevice('desk', { on: false });
  assert.equal(p.$('#summary').textContent, 'All lights off');
});

// ---- rooms ---------------------------------------------------------------------

test('room some on: switch on, status counts, slider shows the mean of the lit lights', async () => {
  const p = await mount(home());
  const room = controls(p.room('Bedroom'));
  assert.equal(room.power.checked, true);
  assert.equal(room.status.textContent, '1 of 2 on');
  assert.equal(room.brightness.value, '40', 'only Desk lamp is on, at 40%');
});

test('room all on: brightness is the mean of every member', async () => {
  const state = home();
  state.devices[0].state.on = true;
  const p = await mount(state);
  const room = controls(p.room('Bedroom'));
  assert.equal(room.status.textContent, 'All 2 on');
  assert.equal(room.brightness.value, '60', 'mean of 80 and 40');
});

test('room all off: switch off, "All off", and its bar is dimmed at the brightness its lights come back at', async () => {
  const state = home();
  state.devices[1].state.on = false;
  const p = await mount(state);
  p.doc.head.append(Object.assign(p.doc.createElement('style'), { textContent: stylesheet }));
  const room = p.room('Bedroom');
  assert.equal(controls(room).power.checked, false);
  assert.equal(controls(room).status.textContent, 'All off');
  assert.equal(room.classList.contains('is-on'), false);
  assert.equal(
    controls(room).brightness.value,
    '60',
    'the mean its lights come back at, not the middle of the bar',
  );
  assert.match(stylesheet, /\.room:not\(\.is-on\) > \.slider-touch > \.slider-brightness/);
});

test('empty room: says it has no lights and its controls are disabled', async () => {
  const state = home();
  state.groups.push({ id: 'attic', name: 'Attic', type: 'room', deviceIds: [] });
  const p = await mount(state);
  const room = controls(p.room('Attic'));
  assert.equal(room.status.textContent, 'No lights');
  assert.equal(room.power.disabled, true);
});

test('a room naming a light the page does not have is drawn without it', async () => {
  const state = home();
  state.groups[0].deviceIds.push('gone');
  const p = await mount(state);
  assert.deepEqual(p.texts('.rooms .room:first-child .tile-name'), ['Ceiling', 'Desk lamp']);
  assert.equal(controls(p.room('Bedroom')).status.textContent, '1 of 2 on');
});

test('room of plain plugs has a switch but no brightness slider', async () => {
  const p = await mount(home());
  const office = p.room('Office');
  assert.ok(controls(office).power);
  assert.equal(p.visible(controls(office).brightness), false);
});

// ---- tiles ----------------------------------------------------------------------

test('tile on: shows its brightness and colour', async () => {
  const p = await mount(home());
  const tile = p.tile('Desk lamp');
  const c = controls(tile);
  assert.ok(tile.classList.contains('is-on'));
  assert.equal(c.power.checked, true);
  assert.equal(c.brightness.value, '40');
  assert.equal(c.status.textContent, '40%');
  assert.equal(tile.style.getPropertyValue('--light'), '#ff0000');
});

test('tile off: looks off but keeps its brightness setting', async () => {
  const p = await mount(home());
  const tile = p.tile('Ceiling');
  assert.equal(tile.classList.contains('is-on'), false);
  assert.equal(controls(tile).status.textContent, 'Off');
  assert.equal(controls(tile).brightness.value, '80');
});

test('tile unreachable: marked, not counted as on, and every control but its name disabled', async () => {
  const p = await mount(home());
  const tile = p.tile('Hallway');
  assert.ok(tile.classList.contains('is-unreachable'));
  assert.equal(tile.classList.contains('is-on'), false);
  assert.equal(controls(tile).status.textContent, 'Unreachable');
  assert.equal(controls(tile).power.disabled, true);
  assert.equal(controls(tile).brightness.disabled, true);
});

test('tile plug: just a switch, status "On"', async () => {
  const p = await mount(home());
  const tile = p.tile('Plug');
  assert.ok(tile.classList.contains('is-plug'));
  assert.equal(controls(tile).brightness, null);
  assert.equal(controls(tile).moreToggle, null);
  assert.equal(controls(tile).status.textContent, 'On');
});

test('white-only light: "Temperature" section in its own range, without colour swatches', async () => {
  const p = await mount(home());
  const c = controls(p.tile('Ceiling'));
  assert.equal(c.moreToggle.textContent, 'Temperature');
  assert.equal(c.temperature.min, '2200');
  assert.equal(c.temperature.max, '6500');
  assert.equal(c.temperature.value, '2700');
  assert.equal(c.presets.length, 0);
  assert.equal(c.customColor, null);
});

test('colour light: "Colour" section has temperature, eight presets and a custom picker', async () => {
  const p = await mount(home());
  const c = controls(p.tile('Desk lamp'));
  assert.equal(c.moreToggle.textContent, 'Colour');
  assert.equal(c.temperature.max, '6535');
  assert.equal(c.presets.length, 8);
  assert.equal(c.customColor.value, '#ff0000');
  assert.equal(c.more.hidden, true);
});

test('tile gradient: the swatch shows the gradient, the tint is its first colour', async () => {
  const state = home();
  state.devices[1].state.gradient = ['#ff7a3d', '#b04cff', '#2f6bff'];
  const p = await mount(state);
  const tile = p.tile('Desk lamp');
  assert.equal(tile.style.getPropertyValue('--light'), '#ff7a3d');
  assert.equal(
    tile.style.getPropertyValue('--light-fill'),
    'linear-gradient(135deg, #ff7a3d, #b04cff, #2f6bff)',
  );
});

test('tile of a lamp whose parts differ: painted from its lit parts', async () => {
  const state = home();
  state.devices.push(
    device('lamp', 'Floor lamp', { state: { color: null } }),
    device('ring', 'Ring', { parent: 'lamp', state: { color: '#2f6bff' } }),
    device('lower', 'Lower', { parent: 'lamp', state: { color: '#ff4d6d' } }),
    device('ripple', 'Ripple', { parent: 'lamp', state: { on: false, color: '#00ff00' } }),
  );
  const p = await mount(state);
  const tile = p.tile('Floor lamp');
  assert.equal(tile.style.getPropertyValue('--light-fill'), 'linear-gradient(135deg, #2f6bff, #ff4d6d)');
});

test('tile playing a loop or running an effect says so in its status', async () => {
  const state = home();
  state.devices[1].state.loop = { colors: ['#ff0000', '#0000ff'], periodMs: 5000, phase: 0 };
  state.devices.push(device('strip', 'TV strip', { state: { brightness: 70, effect: 'candle' } }));
  const p = await mount(state);
  assert.equal(controls(p.tile('Desk lamp')).status.textContent, '40% · Loop');
  assert.equal(controls(p.tile('TV strip')).status.textContent, '70% · Candle');
});

test('a light reported before its first state has an empty state and still renders', async () => {
  const state = home();
  state.devices.push({ ...device('new', 'New bulb'), state: {} });
  const p = await mount(state);
  assert.equal(controls(p.tile('New bulb')).status.textContent, 'Off');
});

test('sliders expose how full they are, so the filled part can be drawn', async () => {
  const p = await mount(home());
  assert.equal(controls(p.tile('Desk lamp')).brightness.style.getPropertyValue('--ratio'), String(39 / 99));
});

test('every control has a spoken label that names its light or room', async () => {
  const p = await mount(home());
  const c = controls(p.tile('Desk lamp'));
  assert.equal(c.power.getAttribute('aria-label'), 'Desk lamp power');
  assert.equal(c.brightness.getAttribute('aria-label'), 'Desk lamp brightness');
  assert.equal(c.temperature.getAttribute('aria-label'), 'Desk lamp colour temperature');
  assert.equal(controls(p.room('Bedroom')).power.getAttribute('aria-label'), 'Bedroom power');
});

test('names are shown as text, never interpreted as HTML', async () => {
  const state = home();
  state.devices[0].name = '<img src=x onerror=alert(1)>';
  const p = await mount(state);
  assert.equal(p.$$('img').length, 0);
  assert.ok(p.tile('<img src=x onerror=alert(1)>'));
});

test('normally names are plain text and the header offers "Rename"', async () => {
  const p = await mount(home());
  assert.ok(p.visible(p.$('#edit-names')));
  assert.ok(p.$$('.name-button').every((button) => button.disabled));
});

test('with nothing to rename there is no Rename button', async () => {
  const p = await mount(unpaired());
  assert.equal(p.$('#edit-names').hidden, true);
});

// ---- live updates -----------------------------------------------------------------

test('a change event updates one tile in place and reuses every element', async () => {
  const p = await mount(home());
  const before = p.$$('*');
  const tile = p.tile('Ceiling');
  p.server.updateDevice('ceiling', { on: true, brightness: 25 });
  assert.equal(p.tile('Ceiling'), tile);
  assert.equal(controls(tile).status.textContent, '25%');
  assert.equal(controls(p.room('Bedroom')).status.textContent, 'All 2 on');
  assert.deepEqual(p.$$('*'), before);
});

test('added, renamed and removed lights and rooms are picked up from change events', async () => {
  const p = await mount(home());
  p.server.change('devices', 'lamp', device('lamp', 'Lamp'));
  p.server.change('devices', 'hall', null);
  p.server.change('groups', 'office', { ...p.server.state.groups[1], name: 'Study' });
  p.server.change('groups', 'upstairs', null);
  assert.ok(p.tile('Lamp'));
  assert.equal(p.tile('Hallway'), undefined);
  assert.deepEqual(p.texts('.rooms > .room > .room-head .room-name'), ['Bedroom', 'Study']);
  assert.equal(p.room('Upstairs'), undefined);
});

test('a light moved into a room leaves "Other lights", and the heading hides when empty', async () => {
  const p = await mount(home());
  p.server.change('groups', 'office', {
    id: 'office',
    name: 'Office',
    type: 'room',
    deviceIds: ['plug', 'hall'],
  });
  assert.ok(p.tile('Hallway').closest('.room'));
  assert.equal(
    p
      .$$('.section:not([hidden]) > .section-title')
      .map((n) => n.textContent)
      .includes('Other lights'),
    false,
  );
});

test('an integration changing status moves its card without rebuilding it', async () => {
  const p = await mount(home());
  const card = p.card('Philips Hue');
  p.server.updateIntegration(bridgeDown().integrations[0]);
  assert.equal(p.card('Philips Hue'), card);
  assert.equal(card.closest('.section'), null);
  assert.equal(p.texts('.section:not([hidden]) > .section-title').includes('Integrations'), false);
});

test('unpairing elsewhere: lights disappear and the setup card returns', async () => {
  const p = await mount(home());
  p.server.state = unpaired();
  p.server.connect();
  assert.equal(p.$$('.tile').length, 0);
  assert.equal(cardParts(p.card('Philips Hue')).status, 'Not set up');
});

test('the stylesheet sizes touch targets for fingers and pads for the notch', () => {
  assert.match(stylesheet, /env\(safe-area-inset-top\)/);
  assert.match(stylesheet, /env\(safe-area-inset-bottom\)/);
  assert.match(stylesheet, /--touch-target: 44px/);
});
