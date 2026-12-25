// The server on fakes, with rooms, on port 8788 (PORT): a Hue bridge, the Govee floor lamp, a Zigbee
// presence sensor that sees someone (EMPTY=1: no one, so its room counts down to switching off), a Zigbee
// button whose one press switches its room, a Zigbee knob whose turns dim the whole home, a contact on the
// hall's door, which opens a moment after the start and switches nothing, and a Dreo
// humidifier (DRY=1: its tank is empty), and a pad whose second key picks a scene collection and steps
// through it. What the iPhone app's UI tests run against, and a way to look at
// the page without touching a real light.
import { fail, hexToXy } from '../src/color.js';
import { CAPABILITIES as HUMIDIFIER } from '../src/drivers/dreo.js';
import { goveeDriver } from '../src/drivers/govee.js';
import { fakeLamp, startApp, stubDriver, until } from '../test/fakes.js';

const light = (n, name, on, brightness, color, away = false) => ({
  id: `light-${n}`,
  name,
  mac: `00:17:88:01:00:00:00:0${n}-0b`,
  on,
  brightness,
  away,
  ...(color ? { xy: hexToXy(color) } : {}),
});
const lights = [
  light(1, 'Desk lamp', true, 80, '#5000ff'),
  light(2, 'Ceiling', false, 100),
  light(3, 'Shelf strip', true, 55, '#a437ff'),
  light(4, 'Bedside left', true, 35),
  light(5, 'Bedside right', true, 35),
  light(6, 'Reading light', true, 70, '#ffb141'),
  light(7, 'Pendant', true, 90),
  light(8, 'Hallway', true, 50),
  light(9, 'Landing', false, 60, null, true),
];
const rooms = {
  Office: ['Ceiling', 'Desk lamp', 'Shelf strip', 'Floor lamp', 'Office pad'],
  Bedroom: [
    'Bedside left',
    'Bedside right',
    'Reading light',
    'Bedroom sensor',
    'Bedroom humidifier',
    'Bedside button',
  ],
  Kitchen: ['Pendant'],
  Hallway: ['Hallway', 'Landing', 'Hallway knob', 'Hall door'],
  Garage: [],
};

// A presence sensor with a night light of its own, as the real one has: it shows what it is told.
const sensor = {
  nativeId: '0x00000000000000a1',
  address: 'zigbee:00000000000000a1',
  name: 'Bedroom sensor',
  model: 'Night light and motion sensor',
  kind: 'sensor',
  parent: null,
  reachable: true,
  capabilities: {
    on: { type: 'boolean' },
    brightness: { type: 'number', min: 1, max: 100, unit: '%' },
    color: { type: 'color' },
    occupied: { type: 'boolean', access: 'r' },
    illuminance: { type: 'number', unit: 'lx', access: 'r' },
    temperature: { type: 'number', unit: '°C', label: 'Temperature', access: 'r' },
  },
  // It starts with no one, so that someone coming a moment later (or going, with EMPTY) is a change the
  // server sees: it is what gives the sensor its "since" and its room something to switch on.
  state: { on: false, brightness: 30, color: '#ffb141', occupied: false, illuminance: 12, temperature: 20.4 },
};
// A button as zigbee.js reports one: it says its battery, and would say each press as it is made.
const button = {
  nativeId: '0x00000000000000b1',
  address: 'zigbee:00000000000000b1',
  name: 'Bedside button',
  model: 'Smart button',
  kind: 'sensor',
  parent: null,
  reachable: true,
  capabilities: {
    battery: { type: 'number', unit: '%', label: 'Battery', access: 'r' },
    press: { type: 'event', values: ['single', 'double', 'hold'], access: 'r' },
  },
  state: { battery: 100 },
};
// A knob as zigbee.js reports one: a button that is also turned and pushed in and turned, with two presses
// that nothing it does ever says.
const knob = {
  ...button,
  nativeId: '0x00000000000000b2',
  address: 'zigbee:00000000000000b2',
  name: 'Hallway knob',
  model: 'Smart knob',
  capabilities: {
    ...button.capabilities,
    press: {
      type: 'event',
      values: [
        'single',
        'rotate_right',
        'rotate_left',
        'color_temperature_step_up',
        'color_temperature_step_down',
        'saturation_move',
        'hold',
        'hue_stop',
        'double',
      ],
      access: 'r',
    },
  },
};
// A remote with several keys, as zigbee.js reports one: each key's presses under the key's number.
const pad = {
  ...button,
  nativeId: '0x00000000000000b3',
  address: 'zigbee:00000000000000b3',
  name: 'Office pad',
  model: 'Scene button',
  capabilities: {
    ...button.capabilities,
    press: {
      type: 'event',
      values: [1, 2].flatMap((key) =>
        ['single', 'double', 'long', 'triple'].map((how) => `${how}_button_${key}`),
      ),
      access: 'r',
    },
  },
};
// A contact on a door, as zigbee.js reports one: the door open is someone there, said as a door's.
const door = {
  ...button,
  nativeId: '0x00000000000000c1',
  address: 'zigbee:00000000000000c1',
  name: 'Hall door',
  model: 'Door sensor',
  capabilities: {
    battery: button.capabilities.battery,
    occupied: { type: 'boolean', access: 'r', door: true },
  },
  state: { battery: 100, occupied: false },
};
const zigbee = stubDriver();
zigbee.name = 'Zigbee';
zigbee.actions = { join() {} };
zigbee.status = () => ({ status: 'ok', message: null, actions: [{ name: 'join', label: 'Add a device' }] });
// What it says is a copy: the server keeps what it was told, and a change must differ from the last thing said.
const copy = (device) => ({ ...device, state: { ...device.state } });
const say = () => zigbee.report([copy(sensor), button, knob, pad, copy(door)]);
zigbee.set = async (nativeId, change) => {
  Object.assign(sensor.state, change);
  say();
};
zigbee.start = async (report) => {
  zigbee.report = report;
  say();
};

// A Dreo humidifier as dreo.js reports one. Like the real one, Auto and Sleep keep a target each and it shows
// the one of the mode it is in; it takes a mist only in Manual and a target only in Auto or Sleep.
const humidifier = {
  nativeId: 'DEMO000000000001',
  address: 'dreo:DEMO000000000001',
  name: 'Bedroom humidifier',
  model: 'Dreo DR-HHM001S',
  kind: 'humidifier',
  parent: null,
  reachable: true,
  capabilities: HUMIDIFIER,
  state: {
    on: true,
    mode: 'auto',
    targetHumidity: 50,
    mist: 3,
    humidity: 44,
    tankEmpty: Boolean(process.env.DRY),
  },
};
const targets = { auto: 50, sleep: 45 };
const dreo = stubDriver('dreo');
dreo.name = 'Dreo';
const tell = () => dreo.report([{ ...humidifier, state: { ...humidifier.state } }]);
dreo.set = async (nativeId, { on, mode, targetHumidity, mist }) => {
  const state = humidifier.state;
  try {
    if (on !== undefined) state.on = on;
    if (mode !== undefined) state.mode = mode;
    const kept = state.mode === 'sleep' ? 'sleep' : 'auto';
    if (targetHumidity !== undefined) {
      if (state.mode === 'manual')
        throw fail(409, 'conflict', 'A target humidity is for Auto or Sleep. Choose one first.');
      targets[kept] = targetHumidity;
    }
    state.targetHumidity = targets[kept];
    if (mist !== undefined) {
      if (state.mode !== 'manual') throw fail(409, 'conflict', 'Mist is set in Manual. Choose Manual first.');
      state.mist = mist;
    }
  } finally {
    tell();
  }
};
dreo.start = async (report) => {
  dreo.report = report;
  tell();
};

// A scene writer that needs no key: the colours given (or a sunset) shared out, a white where none can show.
const writer = stubDriver('claude');
writer.name = 'Claude';
writer.write = async ({ colors, lights }) => {
  const palette = colors.length > 0 ? colors : ['#ff5a1f', '#ffb347', '#b0308c'];
  const none = { kelvin: null, color: null, segments: null, effect: null };
  return {
    colors: palette,
    lights: lights.map(({ key, colour, segments }, n) => ({
      ...{ ...none, light: key, on: true, brightness: colour ? 80 : 35 },
      ...(segments > 0
        ? { segments: Array.from({ length: segments }, (_, at) => palette[at % palette.length]) }
        : colour
          ? { color: palette[n % palette.length] }
          : { kelvin: 2200 }),
    })),
  };
};

const lamp = await fakeLamp();
const quiet = { info() {}, warn() {}, error() {} };
const govee = goveeDriver({ config: {}, save() {}, log: quiet, net: lamp.net });

const cleanup = [() => lamp.close()];
const { app, api, state } = await startApp(
  { after: (fn) => cleanup.unshift(fn) },
  { lights, extraDrivers: [govee, zigbee, dreo, writer] },
);
await api('POST', '/integrations/govee/scan', {});
await until(async () => (await state()).devices.some((each) => each.name === 'Floor lamp'));
const { devices } = await state();
const ids = {};
for (const [name, members] of Object.entries(rooms)) {
  const deviceIds = devices.filter((each) => members.includes(each.name)).map((each) => each.id);
  ids[name] = (await api('POST', '/groups', { name, type: 'room', deviceIds })).body.id;
}
const presence = { on: true, from: null, to: null, offAfterMs: 300_000 };
await api('PATCH', `/groups/${ids.Bedroom}`, { presence });
await api('POST', '/automations', {
  name: 'Bedroom off at night',
  when: { time: '23:30' },
  actions: [{ group: ids.Bedroom, set: { on: false } }],
});
await api('POST', '/automations', {
  name: 'Bedroom on and off',
  when: { button: devices.find((each) => each.name === 'Bedside button').id, press: 'single' },
  actions: [{ group: ids.Bedroom, set: { on: true }, toggle: true }],
});
for (const [name, press, dim] of [
  ['Whole home dimmer', 'rotate_left', -10],
  ['Whole home brighter', 'rotate_right', 10],
])
  await api('POST', '/automations', {
    name,
    when: { button: devices.find((each) => each.name === 'Hallway knob').id, press },
    actions: [{ group: 'all', set: {}, dim }],
  });
await api('POST', '/automations', {
  name: 'Leaving home',
  when: { location: 'leave' },
  actions: [{ group: 'all', set: { on: false } }],
});
for (const [name, group, about, dynamic] of [
  ['Sunset', ids.Office, 'A slow sunset', { speed: 60 }],
  ['Evening', 'all', 'Warm and low everywhere', null],
]) {
  const { body } = await api('POST', '/scenes/draft', { group, about });
  const { id } = (await api('POST', '/scenes', { name, group, about, dynamic, ...body })).body;
  // The pad's first key shows the Office's scene and, held, keeps the Office as it is in it.
  if (group === ids.Office)
    for (const [does, press, step] of [
      ['Shows', 'single_button_1', { scene: id }],
      ['Keeps the lights in', 'long_button_1', { keep: id }],
    ])
      await api('POST', '/automations', {
        name: `${does} ${name}`,
        when: { button: devices.find((each) => each.name === 'Office pad').id, press },
        actions: [{ group, set: {}, ...step }],
      });
}
// A scene collection the pad's second key picks: the Office and the Kitchen, with the Bedroom following
// along. Pressed twice the key goes a scene on where the pad has picked, three times one back; held, it
// switches the collection's lights.
const sunset = (await state()).scenes.find((each) => each.name === 'Sunset').id;
const white = (name, kelvin, brightness) => ({ name, set: { kelvin, brightness } });
const collection = (
  await api('POST', '/collections', {
    name: 'Office and Kitchen',
    groups: [ids.Office, ids.Kitchen],
    along: [ids.Bedroom],
    scenes: [{ scene: sunset }, white('Bright', 2700, 100), white('Relax', 2200, 56)],
  })
).body.id;
for (const [name, press, step] of [
  ['Picks Office and Kitchen', 'single_button_2', { collection }],
  ['Where picked next scene', 'double_button_2', { collection: 'picked', scene: 'next' }],
  ['Where picked previous scene', 'triple_button_2', { collection: 'picked', scene: 'previous' }],
  ['Office and Kitchen on and off', 'long_button_2', { collection, set: { on: true }, toggle: true }],
])
  await api('POST', '/automations', {
    name,
    when: { button: devices.find((each) => each.name === 'Office pad').id, press },
    actions: [{ set: {}, ...step }],
  });
await app.listen({ port: Number(process.env.PORT ?? 8788), host: '127.0.0.1' });
setTimeout(() => {
  sensor.state.occupied = !process.env.EMPTY;
  door.state.occupied = true;
  say();
}, 1000);
// The light changes now and then, as it does by a window: the sensor's last hour has something to draw.
const weather = setInterval(() => {
  sensor.state.illuminance = 8 + Math.round(Math.random() * 8);
  say();
}, 20_000);
console.log(`Demo home on http://localhost:${app.server.address().port} (Ctrl-C to stop)`);
process.on('SIGINT', async () => {
  clearInterval(weather);
  for (const fn of cleanup) await fn();
  process.exit(0);
});
