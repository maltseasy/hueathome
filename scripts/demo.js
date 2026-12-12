// The server on fakes, with rooms, on port 8788 (PORT): a Hue bridge, the Govee floor lamp, a Zigbee
// presence sensor that sees someone (EMPTY=1: no one, so its room counts down to switching off) and a Dreo
// humidifier in the Bedroom (DRY=1: its tank is empty). What the iPhone app's UI tests run against, and a
// way to look at the page without touching a real light.
import { hexToXy } from '../src/color.js';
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
  Office: ['Ceiling', 'Desk lamp', 'Shelf strip', 'Floor lamp'],
  Bedroom: ['Bedside left', 'Bedside right', 'Reading light', 'Bedroom sensor'],
  Kitchen: ['Pendant'],
  Hallway: ['Hallway', 'Landing'],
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
const zigbee = stubDriver();
zigbee.name = 'Zigbee';
zigbee.actions = { join() {} };
zigbee.status = () => ({ status: 'ok', message: null, actions: [{ name: 'join', label: 'Add a device' }] });
// What it says is a copy: the server keeps what it was told, and a change must differ from the last thing said.
const say = () => zigbee.report([{ ...sensor, state: { ...sensor.state } }]);
zigbee.set = async (nativeId, change) => {
  Object.assign(sensor.state, change);
  say();
};
zigbee.start = async (report) => {
  zigbee.report = report;
  say();
};

// A Dreo humidifier, as the real driver reports it. Auto and Sleep each keep a target; a command is answered
// a moment later, as Dreo's cloud does.
const humidifier = {
  nativeId: 'SN1',
  address: 'dreo:SN1',
  name: 'Humidifier',
  model: 'Dreo DR-HHM001S',
  kind: 'humidifier',
  parent: null,
  reachable: true,
  capabilities: {
    on: { type: 'boolean' },
    mode: { type: 'enum', values: ['manual', 'auto', 'sleep'] },
    targetHumidity: { type: 'number', min: 30, max: 90, unit: '%' },
    mist: { type: 'number', min: 1, max: 6 },
    humidity: { type: 'number', unit: '%', label: 'Humidity', access: 'r' },
    tankEmpty: { type: 'boolean', label: 'Tank empty', access: 'r' },
  },
  state: {
    on: true,
    mode: 'auto',
    targetHumidity: 50,
    mist: 2,
    humidity: 41,
    tankEmpty: Boolean(process.env.DRY),
  },
};
const targets = { auto: 50, sleep: 55 };
const dreo = stubDriver('dreo');
dreo.name = 'Dreo';
const tell = () => dreo.report([{ ...humidifier, state: { ...humidifier.state } }]);
dreo.set = async (nativeId, change) => {
  const { state } = humidifier;
  if (change.mode) state.targetHumidity = targets[change.mode] ?? state.targetHumidity;
  Object.assign(state, change);
  if (change.targetHumidity) targets[state.mode] = change.targetHumidity;
  setTimeout(tell, 300);
};
dreo.start = async (report) => {
  dreo.report = report;
  tell();
};
rooms.Bedroom.push('Humidifier');

const lamp = await fakeLamp();
const quiet = { info() {}, warn() {}, error() {} };
const govee = goveeDriver({ config: {}, save() {}, log: quiet, net: lamp.net });

const cleanup = [() => lamp.close()];
const { app, api, state } = await startApp(
  { after: (fn) => cleanup.unshift(fn) },
  { lights, extraDrivers: [govee, zigbee, dreo] },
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
await app.listen({ port: Number(process.env.PORT ?? 8788), host: '127.0.0.1' });
setTimeout(() => {
  sensor.state.occupied = !process.env.EMPTY;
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
