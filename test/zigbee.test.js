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

/** What Zigbee2MQTT sends a bulb as one command each: power and brightness, and a white or a colour. */
const PARTS = { state: 'power', brightness: 'power', color_temp: 'colour', color: 'colour' };

/** The MQTT client the driver is given. It keeps what is published and plays Zigbee2MQTT with one bulb, which
 *  is sent one thing at a time: the parts of a command one after another, then whatever was asked meanwhile.
 *  A part the bulb never answers is logged as it is given up on, and what the other parts made of the bulb is
 *  said once all are sent. A line of its log begins with the part of Zigbee2MQTT that wrote it (`z2m: `). */
class Client extends EventEmitter {
  published = [];
  bulb = 'answers'; // or 'refuses' (Zigbee2MQTT logs that the command failed), 'silent' (nothing comes back)
  mute = []; // the parts ('power', 'colour') the bulb does as told and never answers
  misses = []; // the parts it does not hear at all, each once
  deaf = []; // what it never answers when asked for it
  rereads = false; // Zigbee2MQTT itself asks the bulb for its power after a brightness, as for Tuya's TS0505B
  shows = null; // what the bulb itself would say when asked; nothing, and asking is not answered
  knows = {}; // what Zigbee2MQTT last heard of it: it says all of that each time
  radio = Promise.resolve();
  refuses = () => false; // a request to Zigbee2MQTT itself
  subscribe() {}
  unsubscribe() {}
  endAsync = async () => {};
  hand(topic, body, packet) {
    const payload = typeof body === 'string' ? body : JSON.stringify(body);
    this.emit('message', `zigbee2mqtt/${topic}`, Buffer.from(payload), packet);
  }
  /** What the test has Zigbee2MQTT say, at once. */
  say(topic, body, packet) {
    if (topic === BULB) Object.assign(this.knows, body);
    this.hand(topic, body, packet);
  }
  /** What Zigbee2MQTT says by itself reaches the driver a moment later, in order: of the bulb, all it knows. */
  later(topic, body) {
    const said = topic === BULB ? { ...Object.assign(this.knows, body) } : body;
    setImmediate(() => this.hand(topic, said));
  }
  /** The bulb's turn on the radio: after all that was sent before, and taking a moment. */
  air(turn) {
    const done = this.radio.then(() => new Promise(setImmediate)).then(turn);
    this.radio = done;
    return done;
  }
  /** The bulb's own word for what was asked. Without one, Zigbee2MQTT waits (ten seconds; here a tenth of
   *  one, longer than the driver waits in these tests) and logs that. */
  read(key) {
    const mode = PARTS[key] === 'power' ? {} : { color_mode: this.shows.color_mode };
    const message = `z2m: Publish 'get' '${key}' to '${BULB}' failed: 'Error: timed out after 10000ms'`;
    const given = (up) => setTimeout(up, 100);
    this.air(async () => {
      if (!this.deaf.includes(key)) return this.later(BULB, { [key]: this.shows[key], ...mode });
      await new Promise(given);
      this.later('bridge/logging', { level: 'error', message });
    });
  }
  async set(body) {
    // The order Zigbee2MQTT's `publish` takes the keys in: power and brightness first, unless the bulb goes off.
    const off = typeof body.state === 'string' && body.state.toLowerCase() === 'off' ? 1 : -1;
    const keys = Object.keys(body).sort((a) => (PARTS[a] === 'power' ? off : -off));
    const said = {};
    const used = new Set(); // one command for a part, whichever of its keys comes first
    for (const key of keys) {
      const part = PARTS[key];
      if (!part || used.has(part)) continue;
      used.add(part);
      const mine = ([name, value]) => PARTS[name] === part && value !== null;
      const taken = Object.fromEntries(Object.entries(body).filter(mine));
      if (key === 'color_temp') taken.color_mode = 'color_temp';
      if (key === 'color') taken.color_mode = body.color.hue === undefined ? 'xy' : 'hs';
      const answered = await this.air(() => {
        if (this.misses.includes(part)) return this.misses.splice(this.misses.indexOf(part), 1) && false;
        if (this.shows) Object.assign(this.shows, taken);
        return !this.mute.includes(part);
      });
      const error = `Error: ZCL command ${BULB}/1 failed ({"target":1} timed out after 1000ms)`;
      const message = `z2m: Publish 'set' '${key}' to '${BULB}' failed: '${error}'`;
      if (answered) Object.assign(said, taken);
      else this.later('bridge/logging', { level: 'error', message });
      if (answered && part === 'power' && this.rereads) setImmediate(() => this.read('state'));
    }
    if (Object.keys(said).length > 0) this.later(BULB, said);
  }
  publish(topic, payload) {
    const [name, body] = [topic.replace('zigbee2mqtt/', ''), JSON.parse(payload)];
    this.published.push([name, body]);
    if (name.startsWith('bridge/request/')) {
      const status = this.refuses(body) ? 'error' : 'ok';
      const answer = { status, error: 'no answer', data: {}, transaction: body.transaction };
      this.later(name.replace('request', 'response'), answer);
    } else if (name === SET && this.bulb === 'refuses') {
      const message = `z2m: Publish 'set' 'state' to '${BULB}' failed: 'Error: no answer'`;
      this.later('bridge/logging', { level: 'error', message });
    } else if (name === SET && this.bulb === 'answers') this.set(body);
    else if (name === `${BULB}/get` && this.bulb === 'answers' && this.shows)
      for (const key of Object.keys(body)) this.read(key);
  }
}

/** Sends a change once the bulb has had all that was sent before. What was published for it: each command's
 *  message, and each thing the bulb was asked for. */
const told = (client, driver) => async (change) => {
  await client.radio;
  await new Promise(setImmediate);
  client.published.length = 0;
  await driver.set(BULB, change);
  return client.published.map(([name, body]) => (name === SET ? body : `${Object.keys(body)}?`));
};

/** The driver on a broker where Zigbee2MQTT lists one device; `seen` is that device's latest report. */
async function started(t, modelID, maker) {
  const client = new Client();
  const logged = [];
  const log = { info() {}, debug() {}, warn: (...args) => logged.push(args), error() {} };
  const wait = { answerMs: 50, settleMs: 10 };
  const driver = zigbeeDriver({ log, url: 'mqtt://broker.invalid', connect: () => client, ...wait });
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
  // Switched on with a brightness, Zigbee2MQTT said only the brightness: `patches/` has it say the power too,
  // which is what proves here that the bulb took the command.
  const meta = {
    message: { state: 'ON', brightness: 254 },
    mapped,
    device,
    options: {},
    state: { state: 'OFF' },
  };
  const converter = mapped.toZigbee.find(({ key }) => key.includes('state'));
  const says = await converter.convertSet(endpoint, 'state', 'ON', meta);
  assert.deepEqual(says.state, { brightness: 254, state: 'ON' });
});

test('Zigbee2MQTT waits a second, not ten, for the bulbs that often never answer', async () => {
  // It sends a bulb one thing at a time: while it waits for an answer that will not come, the bulb can be
  // told and asked nothing else. `patches/` cuts that wait for Tuya's TS0505B bulbs.
  for (const maker of ['_TZ3210_dkul5xix', '_TZ3210_ffuna0nr']) {
    const { meta } = await converters.findByDevice(hardware('TS0505B', maker));
    assert.equal(meta.timeout, 1000, maker);
  }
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
  const sent = told(client, driver);
  client.shows = { state: 'OFF', brightness: 254, color_mode: 'color_temp', color_temp: 250 };
  client.say(BULB, client.shows);
  // Tuya's TS0505B: the light changes and no word of it comes. Once Zigbee2MQTT has given up waiting, the
  // bulb is asked for what the command changes.
  client.mute = ['power', 'colour'];
  assert.deepEqual(await sent({ on: true }), [{ state: 'ON' }, 'state?']);
  assert.equal(seen.state.on, true);
  assert.deepEqual(await sent({ on: true }), [{ state: 'ON' }, 'state?']); // and when it changes nothing
  // A thing at a time, and only once all of the command is sent: Zigbee2MQTT sends a bulb one thing at a
  // time. Already on, its power is not asked for.
  const preset = { on: true, brightness: 50, kelvin: 2700 };
  assert.deepEqual((await sent(preset)).slice(1), ['brightness?', 'color_temp?']);
  assert.deepEqual([seen.state.on, seen.state.brightness, seen.state.kelvin], [true, 50, 2703]);
  // One that shows something else did not hear the command: it is told once more.
  [client.mute, client.misses] = [[], ['power']];
  assert.deepEqual(await sent({ on: false }), [{ state: 'OFF' }, 'state?', { state: 'OFF' }]);
  assert.equal(seen.state.on, false);
  // And no more than that: one that goes on showing something else has not taken the change.
  client.misses = ['power', 'power', 'power'];
  const unsure = { code: 'device_unreachable', message: /answers, but did not confirm this change/ };
  await assert.rejects(sent({ on: true }), unsure);
  assert.equal(client.published.filter(([name]) => name === SET).length, 2);
  assert.equal(seen.state.on, false);
  // A long fade is never told again: it would begin anew.
  await assert.rejects(sent({ on: true, transitionMs: 3000 }), unsure);
  assert.equal(client.published.filter(([name]) => name === SET).length, 1);
});

test('a bulb that took a command and then stops answering shows what it last said', async (t) => {
  const { client, driver, seen } = await started(t);
  client.shows = { state: 'OFF', brightness: 254, color_mode: 'color_temp', color_temp: 250 };
  client.say(BULB, client.shows);
  // It came on, as it says when asked, and is not heard of again: the command failed, and the bulb is on.
  // How bright is not known: what was held back while the command was on its way is all there is.
  [client.mute, client.deaf] = [['power'], ['brightness']];
  const unsure = { code: 'device_unreachable', message: /answers, but did not confirm this change/ };
  await assert.rejects(told(client, driver)({ on: true, brightness: 20, kelvin: 4000 }), unsure);
  assert.deepEqual([seen.state.on, seen.state.brightness], [true, 100]);
  // Zigbee2MQTT's word of the white came before the bulb's answer for its power: that answer ended the
  // wait for it, and the bulb, silent since, was told nothing again.
  assert.equal(client.published.filter(([name]) => name === SET).length, 1);
});

test('a bulb that answers one part of a command is asked for the other alone, and told only that again', async (t) => {
  const { client, driver, seen } = await started(t);
  const sent = told(client, driver);
  client.shows = { state: 'OFF', brightness: 254, color_mode: 'color_temp', color_temp: 250 };
  client.say(BULB, client.shows);
  // Its power and brightness answered, its white not: Zigbee2MQTT says the first two once it has given up
  // on the white. That is no answer of the bulb's, and nothing to ask it for.
  client.mute = ['colour'];
  const preset = { state: 'ON', brightness: 127, color_temp: 370 };
  assert.deepEqual(await sent({ on: true, brightness: 50, kelvin: 2700 }), [preset, 'color_temp?']);
  // Zigbee2MQTT itself asks a TS0505B for its power after a brightness. That answer comes first, with the
  // white as it was: the bulb's own is still on its way, and nothing is told again.
  client.rereads = true;
  const dimmed = { transition: 0.2, state: null, brightness: 51, color_temp: 250 };
  assert.deepEqual(await sent({ brightness: 20, kelvin: 4000 }), [dimmed, 'color_temp?']);
  // The other way round, with a white it already had: Zigbee2MQTT's word of that white comes before the
  // bulb's answer and says nothing of the brightness. No reason to tell the bulb again either.
  [client.rereads, client.mute] = [false, ['power']];
  assert.deepEqual((await sent({ on: true, brightness: 80, kelvin: 4000 })).slice(1), ['brightness?']);
  // Told the same again, nothing is left to show but that it answers at all, and Zigbee2MQTT's word of the
  // white does: the bulb is not asked. Its answer would come after, and pass for one to the next command.
  assert.deepEqual((await sent({ on: true, brightness: 80, kelvin: 4000 })).slice(1), []);
  // What it did not hear is told again a part at a time: the whole command once more could still be on
  // its way when the next one is sent, and end up after it.
  [client.mute, client.misses] = [
    ['power', 'colour'],
    ['power', 'colour'],
  ];
  const level = { transition: 0.2, state: null, brightness: 102 };
  const white = { transition: 0.2, color_temp: 370 };
  const again = ['brightness?', level, 'brightness?', 'color_temp?', white, 'color_temp?'];
  assert.deepEqual((await sent({ brightness: 40, kelvin: 2700 })).slice(1), again);
  assert.deepEqual([seen.state.on, seen.state.brightness, seen.state.kelvin], [true, 40, 2703]);
});

test('a command is done when all it changes shows as told, not at the next word of the bulb', async (t) => {
  const { client, driver, seen } = await started(t, 'TS0505B', '_TZ3210_ffuna0nr');
  client.bulb = 'silent';
  const pending = async (change) => {
    const going = { done: false };
    going.promise = driver.set(BULB, change).then(() => (going.done = true));
    await new Promise(setImmediate);
    return going;
  };
  const said = async (going, body) => {
    client.say(BULB, body);
    await new Promise(setImmediate);
    return going.done;
  };
  client.say(BULB, { state: 'OFF', brightness: 254 });
  const dim = await pending({ on: true, brightness: 20 });
  // A failure Zigbee2MQTT tells ten seconds late is of an earlier command and does not end this one: the
  // bulb is asked, and not again while that is on its way.
  const late = `z2m: Publish 'set' 'state' to '${BULB}' failed: 'Error: ZCL command ${BULB}/1 genOnOff.off({}, {"timeout":10000}) failed ({"target":1} timed out after 10000ms)'`;
  for (let times = 0; times < 2; times++) client.say('bridge/logging', { level: 'error', message: late });
  const [[first], [, second]] = client.published.slice(-2);
  assert.deepEqual([first, second], [SET, { state: '' }]);
  // Zigbee2MQTT's word of the brightness is not the bulb's answer for its power: nothing is done yet, and
  // nothing more is asked or told.
  const { length } = client.published;
  assert.equal(await said(dim, { state: 'OFF', brightness: 51 }), false);
  assert.equal(client.published.length, length);
  assert.equal(await said(dim, { state: 'ON', brightness: 51 }), true);
  // Zigbee2MQTT says the brightness the bulb answered and logs the white it never answered at the same
  // moment: the bulb is asked for the white whichever of the two comes first.
  const both = await pending({ brightness: 80, kelvin: 2700 });
  assert.equal(await said(both, { state: 'ON', brightness: 203 }), false);
  assert.equal(client.published.at(-1)[0], SET);
  client.say('bridge/logging', { level: 'error', message: late.replace("'state'", "'color_temp'") });
  assert.deepEqual(client.published.at(-1)[1], { color_temp: '' });
  assert.equal(await said(both, { color_mode: 'color_temp', color_temp: 370 }), true);
  // Zigbee2MQTT works a white out of a colour and says both: the same white, while the bulb is still red.
  client.say(BULB, { color_mode: 'hs', color: { hue: 0, saturation: 100 }, color_temp: 160 });
  const white = await pending({ kelvin: 6250 });
  assert.equal(await said(white, { color_mode: 'hs', color_temp: 160 }), false);
  assert.equal(client.published.at(-1)[0], SET); // and a bulb that has left nothing unanswered is not asked
  assert.equal(await said(white, { color_mode: 'color_temp', color_temp: 160 }), true);
  assert.equal(seen.state.kelvin, 6250);
  // A red whose hue is 360 comes back from Zigbee2MQTT as 0.
  const red = await pending({ color: '#ff0002', transitionMs: 0 });
  assert.equal(client.published.at(-1)[1].color.hue, 360);
  assert.equal(await said(red, { color_mode: 'hs', color: { hue: 0, saturation: 100 } }), true);
  // A failure told when nothing waits for it any more (ten seconds on, the command long failed): the bulb
  // may have done it all the same, and is asked what it shows.
  client.say('bridge/logging', { level: 'error', message: late });
  assert.deepEqual(client.published.at(-1), [`${BULB}/get`, { state: '', brightness: '' }]);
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

test("a door's contact says someone is there while the door is open, and is never asked for", async (t) => {
  const { client, seen } = await started(t, 'TS0203');
  const door = { type: 'boolean', access: 'r', door: true };
  assert.deepEqual([seen.kind, seen.capabilities.occupied, seen.state], ['sensor', door, {}]);
  assert.deepEqual(client.published, [], 'a contact cannot be read, only heard');
  client.say(BULB, { contact: false, battery: 100, tamper: false });
  assert.equal(seen.state.occupied, true);
  client.say(BULB, { contact: true, battery: 100, tamper: false });
  assert.equal(seen.state.occupied, false);
  client.say(BULB, { battery: 90 }); // says its battery alone: the door is as it was
  assert.deepEqual([seen.state.occupied, seen.state.battery], [false, 90]);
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
