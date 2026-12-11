// What the page shows in every state it can be in.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, test } from 'node:test';
import {
  automationHome,
  bridgeDown,
  cardParts,
  closePages,
  controls,
  device,
  fancyHome,
  home,
  hueOk,
  hueSetup,
  mount,
  unpaired,
  LOOP,
  NOW,
  sceneHome,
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
  assert.equal(p.$('#all-more').hidden, true);
  assert.equal(p.visible(p.$('.home')), false);
});

test('before the snapshot arrives on Automations or Settings: "Connecting…" too, and nothing to press', async () => {
  const automations = await mount(automationHome(), { address: '/#automations', connect: false });
  assert.ok(automations.visible(automations.$('#loading')));
  assert.equal(automations.visible(automations.$('.automations-empty')), false);
  assert.equal(automations.visible(automations.$('.new-automation')), false);
  automations.server.connect();
  assert.equal(automations.visible(automations.$('#loading')), false);
  assert.ok(automations.visible(automations.$('.new-automation')));

  const settings = await mount(home(), { address: '/#settings', connect: false });
  assert.ok(settings.visible(settings.$('#loading')));
  assert.equal(settings.visible(settings.$('.settings form')), false);
  assert.equal(settings.visible(settings.$('.settings')), false);
  settings.server.connect();
  assert.equal(settings.visible(settings.$('#loading')), false);
  assert.ok(settings.visible(settings.$('.settings form')));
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
  assert.equal(p.$$('#content .notice:not([hidden])').length, 0);
  assert.equal(p.$$('#content .section:not([hidden])').length, 0);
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

test('integration ok with lights: Home shows no card; Settings has it under "Integrations"', async () => {
  const p = await mount(home());
  assert.equal(p.card('Philips Hue'), undefined);
  const card = p.settingsCard('Philips Hue');
  assert.equal(card.closest('.section').querySelector('.section-title').textContent, 'Integrations');
  assert.equal(cardParts(card).status, 'Connected');
  assert.deepEqual(cardParts(card).buttons, ['Search for new lights', 'Unpair']);
  assert.deepEqual(cardParts(card).fields, []);
});

test('integration ok with a warning: the warning shows on its card', async () => {
  const state = home();
  state.integrations = [hueOk({ message: 'The bridge has a software update waiting.' })];
  const p = await mount(state);
  assert.equal(cardParts(p.settingsCard('Philips Hue')).message, 'The bridge has a software update waiting.');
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
  assert.equal(p.$$('#content .notice:not([hidden])').length, 0);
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
  assert.ok(controls(tile).more);
  assert.equal(controls(tile).status.textContent, 'On');
});

test('a tile is power, brightness and "…": colour and white live in the sheet', async () => {
  const p = await mount(home());
  const tile = p.tile('Desk lamp');
  assert.equal(tile.querySelectorAll('input').length, 2);
  assert.equal(controls(tile).more.textContent, '…');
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
  assert.equal(c.more.getAttribute('aria-label'), 'Desk lamp: more controls');
  assert.equal(controls(p.room('Bedroom')).power.getAttribute('aria-label'), 'Bedroom power');
  assert.equal(controls(p.room('Bedroom')).more.getAttribute('aria-label'), 'Bedroom: more controls');
});

test('names are shown as text, never interpreted as HTML', async () => {
  const state = home();
  state.devices[0].name = '<img src=x onerror=alert(1)>';
  const p = await mount(state);
  assert.equal(p.$$('img').length, 0);
  assert.ok(p.tile('<img src=x onerror=alert(1)>'));
});

test('names on Home are plain headings: renaming lives in the sheet, not in a mode', async () => {
  const p = await mount(home());
  assert.equal(p.$('#edit-names'), null);
  // The only text box on Home is the name of a new scene, shown after "Save scene".
  const boxes = p.$$('#content button.name-button, #content input[type=text]').filter(p.visible);
  assert.equal(boxes.length, 0);
});

// ---- the sheet --------------------------------------------------------------------

/** What a visible part of the open sheet shows. */
const visibleIn = (p, selector) => [...p.sheet.querySelectorAll(selector)].filter((node) => p.visible(node));

test('sheet for a colour light: brightness, Colour and White tabs, the wheel, eight presets, name', async () => {
  const p = await mount(home());
  const sheet = p.openSheet(p.tile('Desk lamp'));
  assert.equal(sheet.getAttribute('role'), 'dialog');
  assert.equal(sheet.getAttribute('aria-modal'), 'true');
  assert.equal(sheet.querySelector('.sheet-title').textContent, 'Desk lamp');
  assert.equal(p.sheetField('Brightness').querySelector('.field-value').textContent, '40%');
  assert.deepEqual(
    visibleIn(p, '[role=tab]').map((tab) => [tab.textContent, tab.getAttribute('aria-selected')]),
    [
      ['Colour', 'true'],
      ['White', 'false'],
    ],
  );
  const handle = sheet.querySelector('.wheel-handle');
  assert.ok(p.visible(handle));
  assert.equal(handle.getAttribute('role'), 'slider');
  assert.equal(handle.getAttribute('aria-valuetext'), 'Hue 0°, saturation 100%');
  assert.equal(visibleIn(p, '.color-panel .swatch-button').length, 8);
  assert.equal(p.visible(p.sheetField('Temperature')), false);
  assert.equal(sheet.querySelector('.sheet-section input[type=text]').value, 'Desk lamp');
  assert.ok(p.sheetButton('Remove this light'));
  assert.deepEqual(p.chips(), [], 'no stops or lights to pick from');
});

test('sheet for a light showing white opens on the White tab', async () => {
  const state = home();
  Object.assign(state.devices[1].state, { kelvin: 3000, color: '#ffd9a0' });
  const p = await mount(state);
  p.openSheet(p.tile('Desk lamp'));
  assert.equal(p.sheetButton('White').getAttribute('aria-selected'), 'true');
  assert.ok(p.visible(p.sheetField('Temperature')));
  assert.equal(p.sheetField('Temperature').querySelector('.field-value').textContent, '3000 K');
});

test('sheet for a white-only light: the temperature slider in its own range, no tabs or wheel', async () => {
  const p = await mount(home());
  p.openSheet(p.tile('Ceiling'));
  const slider = p.sheetField('Temperature').querySelector('input');
  assert.deepEqual([slider.min, slider.max, slider.value], ['2200', '6500', '2700']);
  assert.equal(visibleIn(p, '[role=tab]').length, 0);
  assert.equal(visibleIn(p, '.wheel-disc').length, 0);
});

test('sheet for a plug: no brightness or colour, just its name and "Remove this plug"', async () => {
  const p = await mount(home());
  p.openSheet(p.tile('Plug'));
  assert.equal(p.sheetField('Brightness'), undefined);
  assert.equal(p.sheet.querySelector('.color-panel'), null);
  assert.ok(p.sheetButton('Remove this plug'));
});

test('sheet for a gradient light: its colours as chips, gradient style and effects by name', async () => {
  const p = await mount(fancyHome());
  p.openSheet(p.tile('TV strip'));
  assert.deepEqual(p.chips(), ['All*', '1', '2']);
  assert.equal(p.sheetButton('Add a colour').disabled, false);
  assert.equal(p.visible(p.sheetButton('Remove this colour')), false);
  const effect = p.sheetField('Effect').querySelector('select');
  assert.deepEqual(
    [...effect.options].map((option) => option.textContent),
    ['None', 'Candle', 'Fire', 'Prism'],
  );
  assert.equal(effect.value, 'none');
  assert.equal(p.sheetField('Gradient style').querySelector('select').value, 'blend');
});

test('sheet for a light with parts: one row per part with its switch and status', async () => {
  const p = await mount(fancyHome());
  p.openSheet(p.tile('Floor lamp'));
  const rows = p.sheet.querySelectorAll('.part-row');
  assert.deepEqual(
    [...rows].map((row) => [
      row.querySelector('.part-name').textContent,
      row.querySelector('.part-status').textContent,
      row.querySelector('.switch-input').checked,
    ]),
    [
      ['Floor lamp base', 'Off', false],
      ['Floor lamp ring', '50%', true],
    ],
  );
});

test('parts of a lamp that is off show as off', async () => {
  const p = await mount(fancyHome({ lampOn: false }));
  p.openSheet(p.tile('Floor lamp'));
  assert.deepEqual(p.texts('.sheet .part-status'), ['Off', 'Off']);
  assert.ok(p.$$('.sheet .part-row .switch-input').every((input) => !input.checked));
});

test('a control the device cannot report says "As last set here"', async () => {
  const p = await mount(fancyHome());
  p.openSheet(p.tile('Floor lamp'));
  assert.equal(p.$$('.sheet .assumed').length, 0);
  p.sheet.querySelector('.part-open').click();
  assert.equal(p.sheet.querySelector('.sheet-title').textContent, 'Floor lamp base');
  assert.deepEqual(
    visibleIn(p, '.assumed').map((caption) => caption.textContent),
    ['As last set here', 'As last set here'],
  );
});

test('sheet for a room: "All" and a chip per light in its colour, then the room details row', async () => {
  const p = await mount(fancyHome());
  p.openSheet(p.room('Bedroom'));
  assert.equal(p.sheet.querySelector('.sheet-title').textContent, 'Bedroom');
  assert.deepEqual(p.chips(), ['All*', 'Ceiling', 'Desk lamp', 'TV strip']);
  assert.ok(p.chip('Ceiling').classList.contains('is-off'));
  assert.equal(p.chip('Desk lamp').querySelector('.chip-dot').style.background, 'rgb(255, 0, 0)');
  assert.ok(p.sheetButton('Room details'));
  assert.equal(p.sheet.querySelector('input[type=text]'), null);
  assert.ok(p.sheetField('Effect'));
});

test('the summary\'s "…" opens every light\'s sheet: brightness, colour and white, no name', async () => {
  const p = await mount(fancyHome());
  assert.ok(p.visible(p.$('#all-more')));
  p.$('#all-more').click();
  assert.equal(p.sheet.querySelector('.sheet-title').textContent, 'All lights');
  assert.ok(p.sheetField('Brightness'));
  assert.ok(p.sheetButton('White'));
  const rows = [...p.sheet.querySelectorAll('.chip-row')].filter((row) => !row.closest('.loop-editor'));
  assert.deepEqual(rows, [], 'no chip per light');
  assert.equal(p.sheetField('Effect'), undefined);
  assert.ok(p.sheet.querySelector('.loop-editor'), 'every light can loop together');
  assert.deepEqual(
    [...p.sheet.querySelectorAll('.row-button')].map((row) => row.textContent),
    ['Scenes'],
    "under Details only the home's scenes",
  );
  assert.equal(p.sheet.querySelector('input[type=text]'), null);
});

test("an unreachable light's sheet: its controls are disabled, its name can still change", async () => {
  const p = await mount(home());
  p.openSheet(p.tile('Hallway'));
  assert.equal(p.sheetField('Brightness').querySelector('input').disabled, true);
  assert.equal(p.sheet.querySelector('input[type=text]').disabled, false);
});

// ---- scenes and loops -------------------------------------------------------------

test('scene chips: none yet is just "Save scene"; several are in name order, a dynamic one with the play mark', async () => {
  const empty = await mount(home());
  assert.deepEqual(empty.sceneChips(empty.room('Bedroom')), ['Save scene']);
  const p = await mount(sceneHome());
  assert.deepEqual(p.sceneChips(p.room('Bedroom')), ['Reading', 'Sunset ▶', 'Save scene']);
  const sunset = [...p.room('Bedroom').querySelectorAll('.scene-chip')][1];
  assert.equal(sunset.getAttribute('aria-label'), 'Sunset, moving colours');
  assert.deepEqual(p.sceneChips(p.room('Office')), ['Save scene']);
  const row = p.$('.home-scenes');
  assert.equal(row.querySelector('.scene-row').getAttribute('aria-label'), 'Scenes for the whole home');
  assert.deepEqual(p.sceneChips(row), ['Night', 'Save scene'], "the home's own row, under the summary");
});

test('a room without lights offers no "Save scene"', async () => {
  const state = fancyHome();
  state.groups.push({ id: 'garage', name: 'Garage', type: 'room', deviceIds: [] });
  const p = await mount(state);
  assert.equal(p.visible(p.room('Garage').querySelector('.scenes')), false);
  assert.ok(p.visible(p.room('Bedroom').querySelector('.scenes')));
});

test('while a light of the room loops, its row starts with Stop, and so does the home row', async () => {
  const state = sceneHome();
  state.devices.find((d) => d.id === 'desk').state.loop = LOOP;
  const p = await mount(state);
  assert.deepEqual(p.sceneChips(p.room('Bedroom')), ['Stop', 'Reading', 'Sunset ▶', 'Save scene']);
  assert.deepEqual(p.sceneChips(p.$('.home-scenes')), ['Stop', 'Night', 'Save scene']);
  assert.deepEqual(p.sceneChips(p.room('Office')), ['Save scene']);
});

test('a tile playing a loop shows the play mark; one that is off does not', async () => {
  const state = fancyHome();
  state.devices.find((d) => d.id === 'desk').state.loop = LOOP;
  const p = await mount(state);
  const mark = (name) => p.visible(p.tile(name).querySelector('.play-mark'));
  assert.equal(mark('Desk lamp'), true);
  assert.equal(controls(p.tile('Desk lamp')).status.textContent, '40% · Loop');
  assert.equal(mark('TV strip'), false);
  p.server.updateDevice('desk', { on: false });
  assert.equal(mark('Desk lamp'), false);
});

test('the loop editor of a light that is not looping: Sunset to start from, six palettes, Play', async () => {
  const p = await mount(home());
  p.openSheet(p.tile('Desk lamp'));
  const editor = p.sheet.querySelector('.loop-editor');
  assert.equal(editor.querySelector('.sheet-section-title').textContent, 'Loop');
  assert.deepEqual(
    [...editor.querySelectorAll('.palette-name')].map((n) => n.textContent),
    ['Sunset', 'Ocean', 'Forest', 'Candy', 'Fire', 'Rainbow'],
  );
  assert.deepEqual(p.loopChips(), [
    'rgb(255, 122, 26)*',
    'rgb(255, 77, 109)',
    'rgb(123, 44, 191)',
    'rgb(255, 209, 102)',
  ]);
  assert.ok(p.sheetButton('Play'));
  assert.equal(editor.querySelector('.slider-speed').value, '39', 'a minute a turn');
  assert.deepEqual(
    [...editor.querySelectorAll('.slider-ends span')].map((n) => n.textContent),
    ['Slow', 'Fast'],
  );
});

test('the loop editor of a playing light shows its colours and speed, and offers Stop', async () => {
  const state = home();
  state.devices[1].state.loop = { ...LOOP, periodMs: 5000 };
  const p = await mount(state);
  p.openSheet(p.tile('Desk lamp'));
  assert.deepEqual(p.loopChips(), ['rgb(255, 0, 0)*', 'rgb(0, 255, 0)', 'rgb(0, 0, 255)']);
  assert.equal(p.sheet.querySelector('.slider-speed').value, '100', 'as fast as it goes');
  assert.ok(p.sheetButton('Stop'));
});

test("a room's sheet has a loop for the whole room, and a white-only member's chip hides it", async () => {
  const p = await mount(fancyHome());
  p.openSheet(p.room('Bedroom'));
  assert.ok(p.visible(p.sheet.querySelector('.loop-editor')));
  p.chip('Ceiling').click();
  assert.equal(p.visible(p.sheet.querySelector('.loop-editor')), false);
});

test("a room's Scenes list: a row per scene with its name, Update and Delete; none says how to make one", async () => {
  const p = await mount(sceneHome());
  p.openSheet(p.room('Bedroom'));
  p.sheetButton('Scenes').click();
  assert.equal(p.sheet.querySelector('.sheet-title').textContent, 'Bedroom scenes');
  assert.deepEqual(
    [...p.sheet.querySelectorAll('.scene-item input[type=text]')].map((input) => input.value),
    ['Reading', 'Sunset'],
  );
  const updates = [...p.sheet.querySelectorAll('.scene-item button')].filter(
    (button) => button.textContent === 'Update to current lights',
  );
  assert.equal(updates.length, 2);
  assert.ok(p.sheetButton('Update to current lights'));
  assert.ok(p.sheetButton('Delete'));
  assert.equal(p.visible(p.sheet.querySelector('.scene-list-view > .field-hint')), false);

  const q = await mount(home());
  q.openSheet(q.room('Office'));
  q.sheetButton('Scenes').click();
  assert.match(q.sheet.querySelector('.scene-list-view > .field-hint').textContent, /No scenes yet/);
});

// ---- tabs and settings ------------------------------------------------------------

test('tabs: Home shows first, then Automations and Settings', async () => {
  const p = await mount(home());
  assert.deepEqual(
    p.texts('.tabbar-button').map((text) => text.trim()),
    ['Home', 'Automations', 'Settings'],
  );
  assert.equal(p.visible(p.$('#screen-automations')), false);
  assert.equal(p.$('.tabbar-button[aria-current=page]').textContent.trim(), 'Home');
  assert.ok(p.visible(p.$('#screen-home')));
  assert.equal(p.visible(p.$('#screen-settings')), false);
});

test('opened at /#automations: shows Automations at once and marks its tab current', async () => {
  const p = await mount(automationHome(), { address: '/#automations', connect: false });
  assert.ok(p.visible(p.$('#screen-automations')));
  assert.equal(p.visible(p.$('#screen-home')), false);
  assert.equal(p.visible(p.$('#screen-settings')), false);
  assert.deepEqual(p.currentTabs(), ['Automations']);

  p.server.connect();
  assert.ok(p.visible(p.$('.automation-card')));
  assert.equal(p.window.location.href, 'http://home.test/#automations');
});

test('opened at /#settings: shows Settings and marks its tab current', async () => {
  const p = await mount(home(), { address: '/#settings' });
  assert.ok(p.visible(p.$('#screen-settings')));
  assert.equal(p.visible(p.$('#screen-home')), false);
  assert.equal(p.visible(p.$('#screen-automations')), false);
  assert.deepEqual(p.currentTabs(), ['Settings']);
});

test('opened at /#home or at a fragment the page does not know: shows Home', async () => {
  for (const address of ['/#home', '/#nowhere', '/#']) {
    const p = await mount(home(), { address });
    assert.ok(p.visible(p.$('#screen-home')), address);
    assert.equal(p.visible(p.$('#screen-automations')), false, address);
    assert.equal(p.visible(p.$('#screen-settings')), false, address);
    assert.deepEqual(p.currentTabs(), ['Home'], address);
  }
});

test("nothing on the page has a screen's name as its id, so its address does not scroll the page", async () => {
  // A browser opening /#settings scrolls to an element with that id, past the screen's title.
  // jsdom does not scroll, so what is checked is that there is nothing to scroll to.
  const p = await mount(home());
  for (const tab of p.$$('.tabbar-button')) assert.equal(p.doc.getElementById(tab.dataset.screen), null);
});

test('settings: integrations, rooms then zones with their light counts, and the home', async () => {
  const p = await mount(home());
  assert.deepEqual(p.texts('.settings .section-title'), ['Integrations', 'Rooms and zones', 'Home']);
  assert.deepEqual(p.texts('.settings .group-row'), [
    'BedroomRoom · 2 lights',
    'OfficeRoom · 1 light',
    'UpstairsZone · 2 lights',
  ]);
  assert.equal(p.visible(p.$('.settings .muted')), false);
});

test('settings without rooms says so', async () => {
  const p = await mount(unpaired());
  p.showTab('Settings');
  assert.ok(p.visible(p.$('.settings .muted')));
  assert.equal(p.$('.settings .muted').textContent, 'No rooms yet.');
});

test('settings without a location: the home fields are empty with examples', async () => {
  const p = await mount(home());
  const fields = [...p.$$('.settings .field')].map((field) => [
    field.querySelector('.field-label').textContent,
    field.querySelector('input').value,
  ]);
  assert.deepEqual(fields, [
    ['Latitude', ''],
    ['Longitude', ''],
    ['Time zone', ''],
    ['Away delay, in minutes', ''],
  ]);
  assert.equal(
    p.$('.settings .home-sun').textContent,
    'Without a location, automations at sunrise or sunset and "It is dark" cannot run.',
  );
});

test('settings with a location shows it, and the away delay in minutes', async () => {
  const state = home();
  state.home = {
    latitude: 43.65,
    longitude: -79.38,
    timeZone: 'America/Toronto',
    awayDelayMs: 180000,
    sunriseAt: '2026-12-04T12:34:26Z',
    sunsetAt: '2026-12-04T21:40:56Z',
  };
  const p = await mount(state);
  assert.equal(p.$('.settings .home-sun').textContent, 'Today: sunrise 07:34, sunset 16:40.');
  assert.deepEqual(
    p.$$('.settings .field input').map((input) => input.value),
    ['43.65', '-79.38', 'America/Toronto', '3'],
  );
  p.server.change('home', undefined, { ...state.home, sunriseAt: null, sunsetAt: null });
  assert.equal(p.$('.settings .home-sun').textContent, 'Today the sun does not rise or set here.');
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

test('an integration going unreachable shows its card on Home, and Settings keeps its own card', async () => {
  const p = await mount(home());
  const settingsCard = p.settingsCard('Philips Hue');
  p.server.updateIntegration(bridgeDown().integrations[0]);
  const card = p.card('Philips Hue');
  assert.equal(cardParts(card).status, 'Not responding');
  assert.equal(p.settingsCard('Philips Hue'), settingsCard);
  assert.equal(cardParts(settingsCard).status, 'Not responding');
  p.server.updateIntegration(hueOk());
  assert.equal(p.card('Philips Hue'), undefined);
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

// ---- automations ------------------------------------------------------------------

test('automations empty: says what they do, and offers "New automation"', async () => {
  const p = await mount(home());
  p.showTab('Automations');
  assert.ok(p.visible(p.$('#screen-automations')));
  assert.ok(p.visible(p.$('.automations-empty')));
  assert.match(p.$('.automations-empty').textContent, /at a time, at sunrise or sunset, or after a timer/);
  assert.deepEqual(p.automationCards(), []);
  assert.ok(p.visible(p.$('.new-automation')));
});

test('automation cards: a sentence, when each runs next, and a switch; one switched off says Off', async () => {
  const p = await mount(automationHome());
  p.showTab('Automations');
  assert.equal(p.visible(p.$('.automations-empty')), false);
  assert.deepEqual(p.automationCards(), [
    ['Night', 'Every day at 23:00 if it is dark · All lights: off, 15 min fade', 'Off', false],
    ['Timer', 'Timer · Bedroom: scene Reading', 'Runs in 14 min', true],
    [
      'Wake up',
      'Weekdays at 07:30 · Bedroom: on, brightness 1 %, warm white, then Bedroom: brightness 100 %, neutral white, 30 min fade',
      'Next: today 07:30',
      true,
    ],
  ]);
  assert.ok(p.$$('.automation-card')[0].classList.contains('is-off'));
});

test('a timer counts down, and "today" becomes "tomorrow" and a weekday as time passes', async () => {
  let now = NOW;
  const p = await mount(automationHome(), { now: () => now });
  now += 10 * 60_000;
  const wake = p.server.state.automations[0];
  p.server.change('automations', 'wake', { ...wake, nextRunAt: '2026-12-07T12:30:00.000Z' });
  assert.equal(p.automationCards()[1][2], 'Runs in 4 min');
  assert.equal(p.automationCards()[2][2], 'Next: Mon 07:30');
  p.server.change('automations', 'wake', { ...wake, nextRunAt: '2026-12-05T12:30:00.000Z' });
  assert.equal(p.automationCards()[2][2], 'Next: tomorrow 07:30');
  p.server.change('automations', 'wake', { ...wake, nextRunAt: '2026-12-24T23:00:00.000Z' });
  assert.equal(p.automationCards()[2][2], 'Next: 24 Dec 18:00');
});

test('a sunset automation without a location says to set one, on its card and in its editor', async () => {
  const state = automationHome();
  state.automations = [
    {
      id: 'dusk',
      name: 'Dusk',
      enabled: true,
      when: { sun: 'sunset', offsetMs: -1800000 },
      actions: [{ group: 'all', set: { on: true } }],
      lastRunAt: null,
      nextRunAt: null,
    },
  ];
  const p = await mount(state);
  assert.deepEqual(p.automationCards(), [
    ['Dusk', '30 min before sunset · All lights: on', 'Set your location in Settings', true],
  ]);
  assert.ok(p.$('.automation-next').classList.contains('is-warning'));
  p.showTab('Automations');
  const sheet = p.openAutomation('Dusk');
  assert.equal(sheet.querySelector('input[value=sunset]').checked, true);
  assert.ok(p.visible(sheet.querySelector('.notice-inline')));
  assert.equal(sheet.querySelector('.when-sun input[type=number]').value, '30');
  assert.equal(sheet.querySelector('.when-sun select').value, 'before');
  p.server.change('home', undefined, { ...state.home, latitude: 43.65, longitude: -79.38 });
  assert.equal(p.visible(sheet.querySelector('.notice-inline')), false, 'gone once the home has a place');
});

test('the editor shows an automation: its time, days, guards and steps', async () => {
  const p = await mount(automationHome());
  p.showTab('Automations');
  const sheet = p.openAutomation('Wake up');
  assert.equal(sheet.querySelector('.sheet-title').textContent, 'Wake up');
  assert.equal(p.sheetButton('Cancel').textContent, 'Cancel');
  assert.equal(sheet.querySelector('input[type=time][aria-label=Time]').value, '07:30');
  assert.deepEqual(
    [...sheet.querySelectorAll('.day-chip')].map((chip) => chip.getAttribute('aria-pressed')),
    ['true', 'true', 'true', 'true', 'true', 'false', 'false'],
  );
  const rows = [...sheet.querySelectorAll('.action-row')].map((row) => [
    row.querySelector('select[aria-label=Lights]').value,
    row.querySelector('select[aria-label="What to do"]').value,
    row.querySelector('input[aria-label="Brightness, in %"]').value,
    row.querySelector('select[aria-label=White]').value,
    row.querySelector('select[aria-label=Fade]').value,
  ]);
  assert.deepEqual(rows, [
    ['group:bedroom', 'on-set', '1', '2200', '0'],
    ['group:bedroom', 'set', '100', '4000', '1800000'],
  ]);
  assert.ok(p.sheetButton('Run now'));
  assert.ok(p.sheetButton('Delete this automation'));
  assert.equal(sheet.querySelector('.chip-row'), null, 'presets are for new automations only');
});

test('an action the rows cannot express is shown as text and kept', async () => {
  const state = automationHome();
  state.automations[0].actions.push({ device: 'desk', set: { color: '#ff0000' } });
  const p = await mount(state);
  const sheet = p.openAutomation('Wake up');
  const kept = sheet.querySelector('.action-kept');
  assert.equal(kept.querySelector('.action-kept-text').textContent, 'Desk lamp: colour #ff0000');
  assert.match(kept.textContent, /Made elsewhere; kept as it is\./);
});
