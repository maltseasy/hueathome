// The Zigbee driver with no broker and no stick: the test plays Zigbee2MQTT, with the real definitions of
// the devices in use.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { zigbeeDriver } from '../src/drivers/zigbee.js';

// The definitions Zigbee2MQTT itself runs on: a model is described here as it will be there.
const z2m = createRequire(import.meta.url).resolve('zigbee2mqtt/package.json');
const converters = createRequire(z2m)('zigbee-herdsman-converters');
const quiet = () => {};
converters.setLogger({ debug: quiet, info: quiet, warning: quiet, error: quiet });
const CLUSTERS = ['genBasic', 'genOnOff', 'genLevelCtrl', 'lightingColorCtrl'];
const BULB = '0x0011223344556677';
const SET = `${BULB}/set`;

/** The converters only describe a device whose endpoint's class is called Endpoint. */
class Endpoint {
  ID = 1;
  meta = {};
  supportsInputCluster = (cluster) => CLUSTERS.includes(cluster);
  getInputClusters = () => CLUSTERS.map((name) => ({ name }));
  getClusterAttributeValue() {}
}

/** A device as the converters meet one, with its one endpoint. */
function hardware(modelID, manufacturerName) {
  const device = { ieeeAddr: BULB, type: 'Router', modelID, manufacturerName, meta: {}, customClusters: {} };
  const endpoint = Object.assign(new Endpoint(), { getDevice: () => device });
  return Object.assign(device, { endpoints: [endpoint], getEndpoint: () => endpoint });
}

/** A device as Zigbee2MQTT lists one: Third Reality's ZL1 bulb unless another model or maker is named. */
async function listed(modelID = '3RCB01057Z', manufacturerName = 'Third Reality, Inc') {
  const device = hardware(modelID, manufacturerName);
  const { model, description, exposes } = await converters.findByDevice(device);
  const definition = {
    model,
    description,
    exposes: typeof exposes === 'function' ? exposes(device, {}) : exposes,
  };
  const entry = { ieee_address: BULB, friendly_name: BULB, type: 'Router', interview_state: 'SUCCESSFUL' };
  return JSON.parse(JSON.stringify({ ...entry, model_id: modelID, definition }));
}

/** The MQTT client the driver is given. It keeps what is published and answers as Zigbee2MQTT would. */
class Client extends EventEmitter {
  published = [];
  // 'answers'; 'refuses' (Zigbee2MQTT logs that the command failed); 'silent'; 'mute' (it does as told and
  // never says so); 'deaf' (it misses this command and hears the next)
  bulb = 'answers';
  shows = null; // what the bulb says of itself when asked; nothing, and it is not asked
  refuses = () => false; // a request to Zigbee2MQTT itself
  subscribe() {}
  unsubscribe() {}
  endAsync = async () => {};
  say(topic, body, packet) {
    const payload = typeof body === 'string' ? body : JSON.stringify(body);
    this.emit('message', `zigbee2mqtt/${topic}`, Buffer.from(payload), packet);
  }
  publish(topic, payload) {
    const [name, body] = [topic.replace('zigbee2mqtt/', ''), JSON.parse(payload)];
    this.published.push([name, body]);
    const taken = Object.entries(body).filter(([key, value]) => key !== 'transition' && value !== null);
    if (name === SET && this.bulb === 'deaf') {
      this.bulb = 'answers';
    } else if (name === SET && ['answers', 'mute'].includes(this.bulb)) {
      if (this.shows) Object.assign(this.shows, Object.fromEntries(taken));
      if (this.bulb === 'answers') setImmediate(() => this.say(BULB, Object.fromEntries(taken)));
    } else if (name === `${BULB}/get` && this.shows) {
      setImmediate(() => this.say(BULB, this.shows));
    } else if (name === SET && this.bulb === 'refuses') {
      const message = `Publish 'set' 'state' to '${BULB}' failed: 'Error: no answer'`;
      setImmediate(() => this.say('bridge/logging', { level: 'error', message }));
    } else if (name.startsWith('bridge/request/')) {
      const status = this.refuses(body) ? 'error' : 'ok';
      const answer = { status, error: 'no answer', data: {}, transaction: body.transaction };
      setImmediate(() => this.say(name.replace('request', 'response'), answer));
    }
  }
}

/** The driver on a broker where Zigbee2MQTT lists one device; `seen` is that device's latest report. */
async function started(t, modelID, maker) {
  const client = new Client();
  const logged = [];
  const log = { info() {}, debug() {}, warn: (...args) => logged.push(args), error() {} };
  const driver = zigbeeDriver({ log, url: 'mqtt://broker.invalid', connect: () => client, answerMs: 50 });
  const seen = {};
  await driver.start(
    (sightings) => {
      delete seen.pressed; // of the report before
      delete seen.far;
      Object.assign(seen, sightings[0]);
    },
    () => {},
  );
  t.after(() => driver.stop());
  const list = [{ type: 'Coordinator', ieee_address: '0x00' }, await listed(modelID, maker)];
  client.emit('connect');
  client.say('bridge/state', { state: 'online' });
  client.say('bridge/devices', list);
  return { client, driver, seen, logged, list };
}

test('the ZL1 is a colour bulb with its own white range, known by its hardware address', async (t) => {
  const { client, driver, seen, list } = await started(t);
  assert.deepEqual(seen.capabilities, {
    on: { type: 'boolean' },
    brightness: { type: 'number', min: 1, max: 100, unit: '%' },
    kelvin: { type: 'number', min: 2203, max: 7042, unit: 'K' },
    color: { type: 'color' },
  });
  // The id and address the server knows its bulbs by: another form here and every bulb is a new device.
  assert.deepEqual(
    [seen.nativeId, seen.address, seen.kind, seen.reachable],
    [BULB, 'zigbee:0011223344556677', 'light', true],
  );
  assert.deepEqual(driver.status().actions, [{ name: 'join', label: 'Add a device' }]);
  // It is asked once for all it shows, not each time Zigbee2MQTT sends its list.
  client.say('bridge/devices', list);
  const asks = { state: '', brightness: '', color_temp: '', color: { x: '', y: '' } };
  assert.deepEqual(client.published, [[`${BULB}/get`, asks]]);
  client.say(BULB, { state: 'ON', brightness: 127, color_mode: 'color_temp', color_temp: 370 });
  assert.deepEqual([seen.state.on, seen.state.brightness, seen.state.kelvin], [true, 50, 2703]); // 370 mireds
});

test('each change is the message Zigbee2MQTT takes for it', async (t) => {
  const { client, driver, seen } = await started(t);
  const sent = async (change) => {
    client.published.length = 0;
    await driver.set(BULB, change);
    return client.published;
  };
  assert.deepEqual(await sent({ on: true }), [[SET, { state: 'ON' }]]);
  assert.deepEqual(await sent({ on: false }), [[SET, { state: 'OFF' }]]);
  // A brightness alone must not switch the bulb on: with `state: null` Zigbee2MQTT leaves power as it is.
  assert.deepEqual(await sent({ brightness: 50 }), [
    [SET, { transition: 0.2, state: null, brightness: 127 }],
  ]);
  assert.deepEqual(await sent({ on: true, brightness: 50, transitionMs: 1000 }), [
    [SET, { transition: 1, state: 'ON', brightness: 127 }],
  ]);
  client.say(BULB, { state: 'ON', brightness: 90 }); // a report from half way through the fade
  assert.deepEqual([seen.state.on, seen.state.brightness], [true, 50]);
  assert.deepEqual(await sent({ kelvin: 2700, transitionMs: 0 }), [[SET, { color_temp: 370 }]]);
  assert.equal(seen.state.kelvin, 2703); // 370 mireds
  const [[, { color, ...rest }]] = await sent({ color: '#ff0000' });
  assert.deepEqual(rest, { transition: 0.2 });
  assert.ok(color.x > 0.6 && color.y < 0.35, JSON.stringify(color));
  assert.deepEqual([seen.state.kelvin, seen.state.color], [null, '#ff0000']);
});

test('a brightness alone reaches a bulb that Zigbee2MQTT never switches on by its level', async () => {
  // Tuya's CK-BL702-AL-01 is told its level and its power apart, and there Zigbee2MQTT refused `state: null`
  // as no power at all: the bulb switched but never dimmed. `patches/` has it send the level.
  const device = hardware('CK-BL702-AL-01(7009_Z102LG03-1)', 'eWeLink');
  const mapped = await converters.findByDevice(device);
  const [endpoint] = device.endpoints;
  const sent = [];
  endpoint.command = async (cluster, command, payload) => sent.push([cluster, command, payload.level]);
  const message = { transition: 0.2, state: null, brightness: 127 }; // what `set` publishes for a brightness
  for (const state of ['ON', 'OFF']) {
    const meta = { message: { ...message }, mapped, device, options: {}, state: { state } };
    const converter = mapped.toZigbee.find(({ key }) => key.includes('brightness'));
    await converter.convertSet(endpoint, 'brightness', message.brightness, meta);
  }
  const level = ['genLevelCtrl', 'moveToLevel', 127];
  assert.deepEqual(sent, [level, level]); // and no `on` for the one that is off
});

test('a long fade holds back only what it changes: a bulb switched off meanwhile is off', async (t) => {
  const { client, driver, seen } = await started(t);
  client.say(BULB, { state: 'ON', brightness: 200, color_mode: 'xy', color: { x: 0.6, y: 0.3 } });
  // A step of a scene that moves: a colour with a fade as long as the step.
  await driver.set(BULB, { color: '#0000ff', transitionMs: 31_500 });
  client.say(BULB, { color_mode: 'xy', color: { x: 0.4, y: 0.2 } }); // half way through the fade
  assert.equal(seen.state.color, '#0000ff');
  client.say(BULB, { state: 'OFF' }); // a remote, or Zigbee2MQTT's page
  assert.equal(seen.state.on, false);
});

test('a bulb that takes colour as hue and saturation is sent it that way, and shows what it reports', async (t) => {
  const { client, driver, seen } = await started(t, 'TS0505B', '_TZ3210_ffuna0nr');
  assert.deepEqual(seen.capabilities.color, { type: 'color' });
  assert.deepEqual(client.published[0][1].color, { hue: '', saturation: '' });
  client.say(BULB, { state: 'ON', color_mode: 'hs', color: { hue: 0, saturation: 100 } });
  assert.equal(seen.state.color, '#ff0000');
  client.published.length = 0;
  await driver.set(BULB, { color: '#0000ff', transitionMs: 0 });
  assert.deepEqual(client.published, [[SET, { color: { hue: 240, saturation: 100 } }]]);
  assert.equal(seen.state.color, '#0000ff');
});

test('a bulb that does not take a command fails the change and shows what it was', async (t) => {
  const { client, driver, seen } = await started(t);
  client.say(BULB, { state: 'OFF' });
  client.bulb = 'refuses';
  const away = { code: 'device_unreachable', message: /did not answer/ };
  await assert.rejects(driver.set(BULB, { on: true }), away);
  client.bulb = 'silent'; // Zigbee2MQTT says the same error only once: the second time nothing comes
  await assert.rejects(driver.set(BULB, { on: true }), away);
  assert.equal(seen.state.on, false);
  client.bulb = 'answers';
  await driver.set(BULB, { on: true });
  assert.equal(seen.state.on, true);
});

test('a bulb that does as told and never says so is asked what it shows, and one that did not hear is told again', async (t) => {
  const { client, driver, seen } = await started(t);
  const sent = async (change) => {
    client.published.length = 0;
    await driver.set(BULB, change);
    return client.published;
  };
  client.shows = { state: 'OFF', brightness: 254 };
  client.say(BULB, client.shows);
  // Tuya's TS0505B: the light changes, and Zigbee2MQTT waits ten seconds for a word that never comes.
  client.bulb = 'mute';
  assert.deepEqual(await sent({ on: true }), [
    [SET, { state: 'ON' }],
    [`${BULB}/get`, { state: '' }],
  ]);
  assert.equal(seen.state.on, true);
  // It is asked for what the command changes: already on, only its brightness says this one was heard. The
  // rest is asked after, for Zigbee2MQTT to know it too.
  const [, asked, rest] = await sent({ on: true, brightness: 50 });
  assert.deepEqual(
    [asked, rest],
    [
      [`${BULB}/get`, { brightness: '' }],
      [`${BULB}/get`, { state: '' }],
    ],
  );
  assert.equal(seen.state.brightness, 50);
  // One that answers and shows something else did not hear: it is told once more.
  client.bulb = 'deaf';
  assert.deepEqual(
    (await sent({ on: false })).map(([name]) => name),
    [SET, `${BULB}/get`, SET],
  );
  assert.equal(seen.state.on, false);
  // And no more than that: one that goes on showing something else has not taken the change.
  client.bulb = 'silent';
  client.published.length = 0;
  const stuck = { code: 'device_unreachable', message: /answers, but did not take this change/ };
  await assert.rejects(driver.set(BULB, { on: true }), stuck);
  assert.equal(client.published.filter(([name]) => name === SET).length, 2);
  assert.equal(seen.state.on, false);
});

test('a failure Zigbee2MQTT tells ten seconds late is of an earlier command, not of the one on its way', async (t) => {
  const { client, driver, seen } = await started(t);
  client.bulb = 'silent';
  const going = driver.set(BULB, { on: true });
  const late = `Publish 'set' 'state' to '${BULB}' failed: 'Error: ZCL command ${BULB}/1 genOnOff.off({}, {"timeout":10000}) failed ({"target":1} timed out after 10000ms)'`;
  client.say('bridge/logging', { level: 'error', message: late });
  client.say(BULB, { state: 'ON' });
  await going;
  assert.equal(seen.state.on, true);
});

test('a bulb reads unreachable while Zigbee2MQTT says it is offline, and all do without Zigbee2MQTT or the broker', async (t) => {
  const { client, driver, seen, logged } = await started(t);
  client.say(`${BULB}/availability`, { state: 'offline' });
  assert.equal(seen.reachable, false);
  client.say(`${BULB}/availability`, { state: 'online' });
  assert.equal(seen.reachable, true);
  client.say('bridge/state', { state: 'offline' });
  assert.deepEqual([driver.status().status, driver.status().actions], ['unreachable', []]);
  await assert.rejects(driver.set(BULB, { on: true }), { code: 'device_unreachable' });
  client.say('bridge/state', { state: 'online' });
  assert.equal(driver.status().status, 'ok');
  client.say('bridge/devices', []); // taken out in Zigbee2MQTT's own page, or gone to be paired again
  assert.equal(seen.reachable, false);
  // The client tries a broker that is away every second: that is logged once, and ends nothing.
  for (let attempt = 0; attempt < 3; attempt++) {
    client.emit('error', new Error('connect ECONNREFUSED'));
    client.emit('close');
  }
  assert.match(driver.status().message, /MQTT broker/);
  assert.equal(logged.length, 2);
});

test('the presence sensor reports whether someone is there, beside its night light', async (t) => {
  const { client, driver, seen } = await started(t, '3RPL01084Z');
  assert.deepEqual(seen.capabilities.occupied, { type: 'boolean', access: 'r' });
  assert.deepEqual([seen.kind, seen.capabilities.on], ['sensor', { type: 'boolean' }]);
  // Asked at the start: after a restart the first change is then known to be a change.
  assert.equal(client.published[0][1].occupancy, '');
  client.say(BULB, { occupancy: true });
  assert.equal(seen.state.occupied, true);
  client.say(BULB, { occupancy: false });
  assert.equal(seen.state.occupied, false);
  await driver.set(BULB, { on: true }); // a command to its night light does not hide what it senses next
  client.say(BULB, { state: 'ON', occupancy: true });
  assert.equal(seen.state.occupied, true);
  // What it only measures is a reading, never something a command could be sent to.
  const air = { type: 'number', unit: 'ppb', label: 'Total volatile organic compounds', access: 'r' };
  assert.deepEqual(seen.capabilities.total_volatile_organic_compounds, air);
  client.say(BULB, { total_volatile_organic_compounds: 158 });
  assert.equal(seen.state.total_volatile_organic_compounds, 158);
  assert.equal(seen.capabilities.linkquality, undefined);
});

test('what only measures is a sensor too: a thermometer is no light, and a room never switches it', async (t) => {
  const { client, seen } = await started(t, '3RTHS24BZ');
  assert.deepEqual([seen.kind, seen.capabilities.on], ['sensor', undefined]);
  const warmth = { type: 'number', unit: '°C', label: 'Temperature', access: 'r' };
  assert.deepEqual(seen.capabilities.temperature, warmth);
  client.say(BULB, { temperature: 21.4, humidity: 48, battery: 100 });
  assert.deepEqual([seen.state.temperature, seen.state.humidity], [21.4, 48]);
});

test('a knob is a button whose turns are presses, and what comes with a press is no reading', async (t) => {
  const { client, seen } = await started(t, 'TS004F', '_TZ3000_abrsvsou');
  assert.deepEqual([seen.kind, Object.keys(seen.capabilities).sort()], ['sensor', ['battery', 'press']]);
  const { values } = seen.capabilities.press;
  assert.ok(
    ['single', 'double', 'hold', 'rotate_left', 'rotate_right'].every((each) => values.includes(each)),
  );
  client.say(BULB, { action: 'rotate_right', action_step_size: null, battery: 100, operation_mode: 'event' });
  assert.deepEqual([seen.pressed, seen.far, seen.state], ['rotate_right', undefined, { battery: 100 }]);
  // A triple press puts it in its other way of working, where the same turn, press and hold come as Zigbee
  // commands: they are the same presses, and a turn then says how far it went, here a fifth of the way.
  assert.ok(
    !['brightness_step_up', 'brightness_step_down', 'toggle', 'hue_move'].some((each) =>
      values.includes(each),
    ),
  );
  client.say(BULB, {
    action: 'brightness_step_down',
    action_step_size: 51,
    battery: 100,
    operation_mode: 'command',
  });
  assert.deepEqual([seen.pressed, Math.round(seen.far), seen.state], ['rotate_left', 20, { battery: 100 }]);
  client.say(BULB, { action: 'toggle', battery: 100, operation_mode: 'command' });
  assert.deepEqual([seen.pressed, seen.far], ['single', undefined]);
  // Pushed in and turned, it is another press, whose size is no share of the brightness.
  client.say(BULB, { action: 'color_temperature_step_up', action_step_size: 18, battery: 100 });
  assert.deepEqual([seen.pressed, seen.far], ['color_temperature_step_up', undefined]);
  // A remote whose key steps the brightness has no turn to fold it into: the key is a press like any other,
  // and moves the lights by what its automation says, not by the size its step happens to have.
  const remote = await started(t, 'SYMFONISK Sound Controller');
  assert.ok(remote.seen.capabilities.press.values.includes('brightness_step_up'));
  remote.client.say(BULB, { action: 'brightness_step_up', action_step_size: 51, battery: 100 });
  assert.deepEqual([remote.seen.pressed, remote.seen.far], ['brightness_step_up', undefined]);
});

test('a button says each press as it happens, and never the one the broker kept from before', async (t) => {
  const { client, seen } = await started(t, '3RSB22BZ');
  const press = { type: 'event', values: ['single', 'double', 'hold'], access: 'r' };
  assert.deepEqual([seen.kind, seen.capabilities.press, seen.capabilities.on], ['sensor', press, undefined]);
  // What the broker sends whoever starts listening: the button's last message, with a press made before.
  client.say(BULB, { action: 'single', battery: 100 }, { retain: true });
  assert.deepEqual([seen.pressed, seen.state], [undefined, { battery: 100 }]);
  client.say(BULB, { action: 'double', battery: 100 }, { retain: false });
  assert.equal(seen.pressed, 'double');
  client.say(BULB, { action: 'release', battery: 99 }); // letting go after a hold is no press
  assert.deepEqual([seen.pressed, seen.state], [undefined, { battery: 99 }]);
  // A thermometer with a button of its own is a thermometer: nothing here waits for its presses.
  const other = await started(t, '3RTHS0324Z');
  assert.deepEqual(
    [other.seen.capabilities.press, typeof other.seen.capabilities.temperature],
    [undefined, 'object'],
  );
});

test('joining and removing are requests to Zigbee2MQTT, and what it says that cannot be read ends nothing', async (t) => {
  const { client, driver, seen } = await started(t);
  await driver.actions.join();
  assert.deepEqual(client.published.at(-1), [
    'bridge/request/permit_join',
    { time: 120, transaction: 'hueathome-1' },
  ]);
  assert.deepEqual(driver.status().actions, [{ name: 'stopJoin', label: 'Stop adding' }]);
  client.say('bridge/info', { permit_join: false }); // the two minutes are over
  assert.deepEqual(driver.status().actions, [{ name: 'join', label: 'Add a device' }]);
  for (const topic of [BULB, 'bridge/devices', 'bridge/logging', 'bridge/response/x']) client.say(topic, '');
  for (const body of [null, 5, { type: 'device_interview' }]) client.say('bridge/event', body);
  // A device that does not answer when asked to leave is only forgotten; one already lost needs nothing.
  client.refuses = (body) => !body.force;
  await driver.remove(BULB);
  assert.deepEqual(
    client.published.slice(-2).map(([name, body]) => [name, body.id, body.force]),
    [
      ['bridge/request/device/remove', BULB, undefined],
      ['bridge/request/device/remove', BULB, true],
    ],
  );
  const requests = client.published.length;
  await driver.remove('0x0000000000000000');
  assert.equal(client.published.length, requests);
  client.say('bridge/devices', []); // Zigbee2MQTT lists it no longer
  assert.equal(seen.reachable, true, 'nothing more is said of it: the server would make it a new device');
  await assert.rejects(driver.set(BULB, { on: true }), /not on the Zigbee network/);
});
