// The server on a fake Hue bridge, with rooms, on port 8788 (PORT): what the iPhone app's UI tests
// run against, and a way to look at the page without touching a real light.
import { hexToXy } from '../src/color.js';
import { startApp } from '../test/fakes.js';

const light = (n, name, on, brightness, color) => ({
  id: `light-${n}`,
  name,
  mac: `00:17:88:01:00:00:00:0${n}-0b`,
  on,
  brightness,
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
  light(9, 'Landing', false, 60),
];
const rooms = {
  Office: ['Ceiling', 'Desk lamp', 'Shelf strip'],
  Bedroom: ['Bedside left', 'Bedside right', 'Reading light'],
  Kitchen: ['Pendant'],
  Hallway: ['Hallway', 'Landing'],
  Garage: [],
};

const cleanup = [];
const { app, api, state } = await startApp({ after: (fn) => cleanup.push(fn) }, { lights });
const { devices } = await state();
for (const [name, members] of Object.entries(rooms)) {
  const deviceIds = devices.filter((each) => members.includes(each.name)).map((each) => each.id);
  await api('POST', '/groups', { name, type: 'room', deviceIds });
}
await app.listen({ port: Number(process.env.PORT ?? 8788), host: '127.0.0.1' });
console.log(`Demo home on http://localhost:${app.server.address().port} (Ctrl-C to stop)`);
process.on('SIGINT', async () => {
  for (const fn of cleanup) await fn();
  process.exit(0);
});
