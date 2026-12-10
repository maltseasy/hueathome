import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import pTimeout from 'p-timeout';
import * as SunCalc from 'suncalc';
import { fail, kelvinToHex, loopColor, vivid } from './color.js';

/** A driver that has not answered a command by now is treated as away. */
const ANSWER_MS = 5000;
const SCENE_FADE_MS = 400;
/** A loop sends a light a new colour this often at most, so a bridge keeps room for commands sent by hand. */
const LOOP_STEP_MS = 2000;
/** What a light shows is one of these; a new one replaces the others and ends a loop. */
const LOOKS = ['color', 'kelvin', 'effect'];
const newId = () => randomBytes(6).toString('hex');
const writable = (capability) => Boolean(capability) && capability.access !== 'r';
const hasValues = (change) => Object.keys(change).some((key) => key !== 'transitionMs');

/**
 * Everything the server owns: devices (matched to what the drivers report), rooms, scenes and loops.
 * A driver is `{id, name, start(report, changed), stop(), status(), actions, set(nativeId, change), remove?}`.
 */
export function createHome({ db, drivers, log, version }) {
  const data = Object.assign(db.data, {
    devices: [],
    groups: [],
    scenes: [],
    automations: [],
    settings: {},
    ...db.data,
  });
  data.runtime = { ...data.runtime, loops: data.runtime?.loops ?? {} };
  const events = new EventEmitter().setMaxListeners(0);
  const byDriver = Object.fromEntries(drivers.map((driver) => [driver.id, driver]));
  const live = new Map(); // device id -> { state, reachable } as its driver last reported
  const said = new Map(); // what the event stream last said of each document
  const slots = new Map(); // device id -> the command on its way and the one waiting behind it
  const loops = new Map(); // device id -> the timer stepping its loop
  const save = () => db.write().catch((err) => log.error(err, 'Saving failed'));

  function find(type, id) {
    const doc = data[type].find((each) => each.id === id);
    if (!doc) throw fail(404, 'not_found', `Nothing in ${type} has the id ${id}`);
    return doc;
  }

  /** Tells the event stream a document changed (null: gone), only when it really did. */
  function emit(type, id, value) {
    const text = JSON.stringify(value);
    if (said.get(type + id) === text) return;
    said.set(type + id, text);
    events.emit('change', { type, id, value });
  }

  function drop(type, id) {
    find(type, id);
    data[type] = data[type].filter((doc) => doc.id !== id);
    emit(type, id, null);
    save();
  }

  /** A device as the API serves it: without its driver's ids, with its live state and loop. */
  function serve(device) {
    const { nativeId: _nativeId, address: _address, ...doc } = device;
    const { state = {}, reachable = false } = live.get(device.id) ?? {};
    const up = reachable && byDriver[device.integration]?.status().status === 'ok';
    if (!writable(device.capabilities.color)) return { ...doc, reachable: up, state };
    const { colors, periodMs } = data.runtime.loops[device.id] ?? {};
    const capabilities = { ...device.capabilities, loop: { type: 'loop' } };
    return {
      ...doc,
      capabilities,
      reachable: up,
      state: { ...state, loop: colors ? { colors, periodMs } : null },
    };
  }

  const integration = (driver) => ({ id: driver.id, name: driver.name, ...driver.status() });

  function statusChanged(driver) {
    emit('integrations', driver.id, integration(driver));
    for (const device of data.devices)
      if (device.integration === driver.id) emit('devices', device.id, serve(device));
  }

  /** A driver reports devices: each is matched to its stored device, or becomes a new one. */
  function report(driver, sightings) {
    const before = JSON.stringify(data.devices);
    for (const seen of sightings) {
      let device =
        data.devices.find((d) => d.integration === driver.id && d.nativeId === seen.nativeId) ??
        data.devices.find((d) => seen.address && d.address === seen.address);
      // A bulb moved from the Hue bridge to the Zigbee stick keeps its id; the bridge's stale entry is ignored.
      if (device && device.integration !== driver.id && driver.id !== 'zigbee') continue;
      if (!device) {
        device = { id: newId(), name: String(seen.name).slice(0, 32) || 'Light' };
        data.devices.push(device);
        log.info({ device: device.name, integration: driver.id }, 'New device');
      }
      const parent = data.devices.find(
        (d) => seen.parent && d.integration === driver.id && d.nativeId === seen.parent,
      );
      const { kind, nativeId, address, capabilities } = seen;
      Object.assign(device, {
        kind,
        integration: driver.id,
        nativeId,
        address,
        parent: parent?.id ?? null,
        capabilities,
      });
      live.set(device.id, { state: seen.state, reachable: seen.reachable });
      emit('devices', device.id, serve(device));
      const loop = data.runtime.loops[device.id];
      if (loop && !loops.has(device.id)) startLoop(device, loop, loop.startedAt); // carries on after a restart
    }
    if (JSON.stringify(data.devices) !== before) save();
  }

  /** One command at a time per device; changes that arrive while one is on its way merge into the next. */
  function send(device, change) {
    const slot = slots.get(device.id) ?? { busy: Promise.resolve(), next: null };
    slots.set(device.id, slot);
    if (slot.next) {
      if (LOOKS.some((key) => key in change)) for (const key of LOOKS) delete slot.next.change[key];
      Object.assign(slot.next.change, change);
      return slot.next.done;
    }
    const next = { change: { ...change } };
    next.done = slot.busy
      .catch(() => {})
      .then(() => {
        slot.next = null;
        const driver = byDriver[device.integration];
        if (!driver) throw fail(504, 'device_unreachable', `Nothing here reaches ${device.name}`);
        return pTimeout(driver.set(device.nativeId, next.change), { milliseconds: ANSWER_MS });
      });
    slot.next = next;
    slot.busy = next.done;
    return next.done;
  }

  /** The part of a Change this device can take, numbers clamped to its range. */
  function fit(device, change) {
    const fitted = {};
    for (const [key, value] of Object.entries(change)) {
      const capability =
        key === 'loop' ? writable(device.capabilities.color) && {} : device.capabilities[key];
      if (key === 'transitionMs') fitted[key] = value;
      else if (value === undefined || (value === null && key !== 'loop') || !writable(capability)) continue;
      else if (capability.type === 'number')
        fitted[key] = Math.min(capability.max, Math.max(capability.min, value));
      else if (capability.type === 'enum' && !capability.values.includes(value)) continue;
      else fitted[key] = key === 'color' ? vivid(value) : value;
    }
    return fitted;
  }

  function startLoop(device, { colors, periodMs }, startedAt) {
    clearInterval(loops.get(device.id));
    data.runtime.loops[device.id] = { colors, periodMs, startedAt };
    const stepMs = Math.max(LOOP_STEP_MS, periodMs / 20);
    const step = () => {
      const color = loopColor(colors, (Date.now() + stepMs - startedAt) / periodMs);
      send(device, { color, transitionMs: stepMs }).catch(() => {});
    };
    loops.set(device.id, setInterval(step, stepMs));
    step();
    save();
  }

  function stopLoop(device) {
    if (!data.runtime.loops[device.id]) return;
    clearInterval(loops.get(device.id));
    loops.delete(device.id);
    delete data.runtime.loops[device.id];
    save();
  }

  /** Sends one fitted Change to one device, shows it at once, and answers how it went. */
  async function apply(device, { loop, ...change }, action, turn = 0) {
    try {
      if (loop !== undefined || change.on === false || LOOKS.some((key) => key in change)) stopLoop(device);
      if (hasValues(change)) await send(device, change);
      if (loop) startLoop(device, loop, Date.now() - turn * loop.periodMs);
      const { transitionMs: _transitionMs, ...values } = change;
      const entry = live.get(device.id) ?? { state: {}, reachable: false };
      if (values.kelvin) values.color = kelvinToHex(values.kelvin);
      else if (values.color && entry.state.kelvin !== undefined) values.kelvin = null;
      Object.assign(entry.state, values);
      emit('devices', device.id, serve(device));
      return { action, device: device.id, ok: true };
    } catch (err) {
      log.warn({ device: device.name, error: err.message }, 'Command failed');
      const code = err.statusCode ? err.code : 'device_unreachable';
      const message = err.statusCode ? err.message : `${device.name} did not answer`;
      return { action, device: device.id, ok: false, error: { code, message } };
    }
  }

  const lit = (device) => live.get(device.id)?.state.on === true;
  const members = (groupId) =>
    groupId === 'all'
      ? data.devices.filter((d) => !d.parent && d.kind === 'light')
      : find('groups', groupId).deviceIds.flatMap((id) => data.devices.filter((d) => d.id === id));

  /** How the lights of a room, zone or `all` look now, the parts of a lamp included. */
  function capture(groupId) {
    const lights = members(groupId).flatMap((d) => [
      d,
      ...data.devices.filter((part) => part.parent === d.id),
    ]);
    const look = (device) => {
      const { brightness, kelvin, color, effect, speed, loop } = serve(device).state;
      const shows = loop
        ? { loop }
        : effect && effect !== 'none'
          ? { effect }
          : kelvin
            ? { kelvin }
            : { color };
      return fit(device, { on: true, brightness, speed, ...shows });
    };
    return Object.fromEntries(
      lights.map((device) => [device.id, lit(device) ? look(device) : { on: false }]),
    );
  }

  async function recall({ scene, transitionMs = SCENE_FADE_MS }, action) {
    const { states } = find('scenes', scene);
    const saved = data.devices.filter((d) => states[d.id]);
    const wave = (devices) =>
      Promise.all(devices.map((d) => apply(d, fit(d, { ...states[d.id], transitionMs }), action)));
    // A lamp before its parts, and no parts of a lamp saved as off or in an effect: a part switches its
    // lamp on and ends its effect.
    const whole = await wave(saved.filter((d) => !d.parent));
    const partOf = (d) => d.parent && states[d.parent]?.on !== false && !states[d.parent]?.effect;
    return [...whole, ...(await wave(saved.filter(partOf)))];
  }

  /** Runs actions in order, each finished before the next, and answers one entry per device. */
  async function act(actions) {
    const results = [];
    for (const [index, action] of actions.entries()) {
      if (action.scene) {
        results.push(...(await recall(action, index)));
        continue;
      }
      const one = action.device ? find('devices', action.device) : null;
      // "on" is never implied: without it, a light that is off is left alone.
      const switches = action.set.on !== undefined;
      if (one && !switches && !lit(one))
        throw fail(409, 'device_off', `${one.name} is off. Switch it on first.`);
      const targets = (one ? [one] : members(action.group))
        .filter((device) => switches || lit(device))
        .map((device) => [device, fit(device, action.set)])
        .filter(([, change]) => hasValues(change));
      // A group loop starts each member at a different place in the turn.
      const jobs = targets.map(([device, change], i) => apply(device, change, index, i / targets.length));
      results.push(...(await Promise.all(jobs)));
    }
    return results;
  }

  function saveGroup(id, patch) {
    const group = id ? find('groups', id) : { id: newId(), type: 'room', deviceIds: [] };
    Object.assign(group, patch);
    const known = (deviceId) => data.devices.some((d) => d.id === deviceId && !d.parent);
    group.deviceIds = [...new Set(group.deviceIds)].filter(known);
    if (!id) data.groups.push(group);
    // A light is in one room at most: saving a room takes its lights out of every other room.
    for (const other of data.groups) {
      if (other === group || group.type !== 'room' || other.type !== 'room') continue;
      other.deviceIds = other.deviceIds.filter((deviceId) => !group.deviceIds.includes(deviceId));
      emit('groups', other.id, other);
    }
    emit('groups', group.id, group);
    save();
    return group;
  }

  function removeGroup(id) {
    for (const scene of data.scenes.filter((each) => each.groupId === id)) drop('scenes', scene.id);
    drop('groups', id);
  }

  /** Without `states` a scene captures its lights as they are now; `states: null` captures them again. */
  function saveScene(id, { states, ...patch }) {
    const scene = Object.assign(id ? find('scenes', id) : { id: newId() }, patch);
    if (!id || states !== undefined) scene.states = states ?? capture(scene.groupId);
    if (!id) data.scenes.push(scene);
    emit('scenes', scene.id, scene);
    save();
    return scene;
  }

  function renameDevice(id, { name }) {
    const device = Object.assign(find('devices', id), { name });
    emit('devices', id, serve(device));
    save();
    return serve(device);
  }

  /** Asks the integration to let the device go (Hue deletes it on the bridge), then forgets it. */
  async function removeDevice(id) {
    const device = find('devices', id);
    if (device.parent) throw fail(409, 'conflict', 'A part of a lamp cannot be removed by itself.');
    const driver = byDriver[device.integration];
    if (driver?.status().status === 'ok') await driver.remove?.(device.nativeId);
    for (const gone of data.devices.filter((d) => d.id === id || d.parent === id)) {
      stopLoop(gone);
      live.delete(gone.id);
      for (const scene of data.scenes.filter((each) => each.states[gone.id])) {
        delete scene.states[gone.id];
        emit('scenes', scene.id, scene);
      }
      drop('devices', gone.id);
    }
    for (const group of data.groups) saveGroup(group.id, {});
  }

  function homeDoc() {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const { latitude = null, longitude = null, timeZone = zone } = data.settings;
    const sun =
      latitude === null || longitude === null ? {} : SunCalc.getTimes(new Date(), latitude, longitude);
    const at = (date) => (date && !Number.isNaN(date.getTime()) ? date.toISOString() : null);
    return { latitude, longitude, timeZone, sunriseAt: at(sun.sunrise), sunsetAt: at(sun.sunset), version };
  }

  function setHome(patch) {
    Object.assign(data.settings, patch);
    emit('home', undefined, homeDoc());
    save();
  }

  async function runAction(id, name, body) {
    const driver = byDriver[id];
    if (!driver) throw fail(404, 'not_found', `There is no integration ${id}`);
    const offered = driver.status().actions.some((action) => action.name === name);
    if (!offered) throw fail(409, 'conflict', `${driver.name} cannot do that right now.`);
    await driver.actions[name](body);
    statusChanged(driver);
  }

  const snapshot = () => ({
    home: homeDoc(),
    integrations: drivers.map(integration),
    devices: data.devices.map(serve),
    groups: data.groups,
    scenes: data.scenes,
  });

  const start = () =>
    Promise.all(
      drivers.map((driver) =>
        Promise.resolve(
          driver.start(
            (sightings) => report(driver, sightings),
            () => statusChanged(driver),
          ),
        ).catch((err) => log.error(err, `${driver.name} did not start`)),
      ),
    );

  async function stop() {
    for (const timer of loops.values()) clearInterval(timer);
    await Promise.all(drivers.map((driver) => driver.stop()));
    await db.write();
  }

  const removeScene = (id) => drop('scenes', id);
  const documents = { saveGroup, removeGroup, saveScene, removeScene, renameDevice, removeDevice };
  return {
    data,
    events,
    newId,
    find,
    emit,
    save,
    drop,
    snapshot,
    homeDoc,
    setHome,
    act,
    runAction,
    start,
    stop,
    ...documents,
  };
}
