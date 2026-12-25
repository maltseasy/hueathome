import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import pTimeout from 'p-timeout';
import { fail, kelvinToHex, vivid } from './color.js';

/** A driver that has not answered a command by now is treated as away. */
const ANSWER_MS = 5000;
/** How far back a sensor's changes are kept, for its chart. */
const HOUR = 3_600_000;
/** What a light shows is one of these; a new one replaces the others. */
const LOOKS = ['color', 'kelvin', 'effect', 'segments'];
const newId = () => randomBytes(6).toString('hex');
const writable = (capability) => Boolean(capability) && capability.access !== 'r';
const hasValues = (change) => Object.keys(change).some((key) => key !== 'transitionMs');
/** What a device reports for a while after a command is that command settling, not a change made elsewhere. */
const SETTLE_MS = 3000;
/** A step that moves the brightness glides there for this long, unless it says how long: the clicks of a
 *  knob's turn then run into one another. */
const GLIDE_MS = 400;
/** A number a device only measures (light, air): it changes by itself all day, so it is not history. */
const reading = (capability) => capability?.type === 'number' && capability.access === 'r';
/** What a room's power switches: not its sensor, nor a humidifier in it. */
export const switchedWithRoom = (device) => device.kind !== 'sensor' && device.kind !== 'humidifier';

/**
 * Everything the server owns: devices (matched to what the drivers report) and rooms.
 * A driver is `{id, name, start(report, changed), stop(), status(), actions, set(nativeId, change), remove?}`.
 */
export function createHome({ db, drivers, log, version, history }) {
  const data = Object.assign(db.data, {
    devices: [],
    groups: [],
    automations: [],
    scenes: [],
    collections: [],
    location: null,
    ...db.data,
  });
  const events = new EventEmitter().setMaxListeners(0);
  const byDriver = Object.fromEntries(drivers.map((driver) => [driver.id, driver]));
  const live = new Map(); // device id -> { state, reachable } as its driver last reported, and `heard` once told
  const said = new Map(); // what the event stream last said of each document
  const slots = new Map(); // device id -> the command on its way (`going`) and the one waiting behind it (`next`)
  const commanded = new Map(); // device id -> when a command to it last ended
  const asked = new Map(); // device id -> {brightness, at}: the brightness last sent to it, and when
  const answered = new Set(); // devices that have answered since the server started
  const since = new Map(); // sensor id -> when it last began or stopped seeing someone (not kept over a restart)
  const offAt = new Map(); // sensor id -> when its room will be switched off, while that counts down
  const hours = new Map(); // sensor id -> [{at, reachable, state}], its changes over the last hour, in memory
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
    if (type === 'devices' && value?.kind === 'sensor') {
      const kept = hours.get(id) ?? [];
      const now = { reachable: value.reachable, state: { ...value.state } };
      const { reachable, state } = kept.at(-1) ?? {};
      // Only what it says is kept: a countdown that starts or ends is no change of it.
      if (JSON.stringify(now) !== JSON.stringify({ reachable, state }))
        kept.push({ at: new Date().toISOString(), ...now });
      // The last change before the hour stays: it is what the sensor said when the hour began.
      while (kept.length > 1 && Date.parse(kept[1].at) < Date.now() - HOUR) kept.shift();
      hours.set(id, kept.slice(-2000));
    } else if (value === null) hours.delete(id);
    events.emit('change', { type, id, value });
  }

  function drop(type, id) {
    find(type, id);
    data[type] = data[type].filter((doc) => doc.id !== id);
    emit(type, id, null);
    save();
  }

  /** A device as the API serves it: without its driver's id, with its live state. */
  function serve(device) {
    const { nativeId: _nativeId, ...doc } = device;
    const { state = {}, reachable = false } = live.get(device.id) ?? {};
    const sensor = device.kind === 'sensor' && {
      since: since.get(device.id) ?? null,
      offAt: offAt.get(device.id) ?? null,
    };
    return {
      ...doc,
      reachable: reachable && byDriver[device.integration]?.status().status === 'ok',
      state,
      ...sensor,
    };
  }

  /** When a sensor's room will be switched off (null: nothing counts down), as the automations have it. */
  function countsDown(id, at) {
    const device = data.devices.find((each) => each.id === id);
    const next = at ? new Date(at).toISOString() : null;
    if (!device || (offAt.get(id) ?? null) === next) return;
    offAt.set(id, next);
    emit('devices', id, serve(device));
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
      // What the device is, in its maker's words: shown so a person can tell which bulb this is.
      const stored = { kind, integration: driver.id, nativeId, address, parent: parent?.id ?? null };
      stored.model = seen.model || null;
      // What its capabilities cannot say, for the scene writer: a lamp that lights only some parts at once.
      if (seen.note) stored.note = seen.note;
      Object.assign(device, stored, { capabilities });
      remember(device, live.get(device.id), seen);
      const was = live.get(device.id)?.state?.occupied;
      if (
        typeof was === 'boolean' &&
        typeof seen.state?.occupied === 'boolean' &&
        was !== seen.state.occupied
      )
        since.set(device.id, new Date().toISOString());
      live.set(device.id, { state: seen.state, reachable: seen.reachable });
      emit('devices', device.id, serve(device));
      // A button was pressed: an event, kept nowhere, for the automations that wait for it.
      if (seen.pressed) {
        const { pressed: press, far } = seen; // `far`: how far a turn went, where it says, in percent
        log.info({ device: device.name, press, ...(far && { far: Math.round(far) }) }, 'Button pressed');
        events.emit('press', { device: device.id, press, far });
      }
    }
    if (JSON.stringify(data.devices) !== before) save();
  }

  /** One command at a time per device; changes that arrive while one is on its way merge into the next. */
  function send(device, change) {
    const slot = slots.get(device.id) ?? { busy: Promise.resolve(), next: null, going: null };
    slots.set(device.id, slot);
    if (slot.next) {
      if (LOOKS.some((key) => key in change)) for (const key of LOOKS) delete slot.next.change[key];
      delete slot.next.change.transitionMs; // a fade is of the command that asked for it
      Object.assign(slot.next.change, change);
      return slot.next.done;
    }
    const next = { change: { ...change } };
    next.done = slot.busy
      .catch(() => {})
      .then(() => {
        [slot.next, slot.going] = [null, next.change];
        const driver = byDriver[device.integration];
        if (!driver) throw fail(504, 'device_unreachable', `Nothing here reaches ${device.name}`);
        return pTimeout(driver.set(device.nativeId, next.change), { milliseconds: ANSWER_MS });
      })
      .finally(() => {
        if (slot.going === next.change) slot.going = null;
        settle(device);
      });
    slot.next = next;
    slot.busy = next.done;
    return next.done;
  }

  /** The part of a Change this device can take, numbers clamped to its range. */
  function fit(device, change) {
    const fitted = {};
    for (const [key, value] of Object.entries(change)) {
      const capability = device.capabilities[key];
      if (key === 'transitionMs') fitted[key] = value;
      else if (value === undefined || value === null || !writable(capability)) continue;
      else if (capability.type === 'number')
        fitted[key] = Math.min(capability.max, Math.max(capability.min, value));
      else if (capability.type === 'enum' && !capability.values.includes(value)) continue;
      else if (capability.type === 'colors' && value.length !== capability.count) continue;
      else fitted[key] = key === 'color' ? vivid(value) : value;
    }
    return fitted;
  }

  /** A lamp and its parts: a command to one changes what all of them show. */
  function family(device) {
    const whole = device.parent ?? device.id;
    return data.devices.filter((each) => each.id === whole || each.parent === whole);
  }
  const settle = (device) => family(device).forEach((each) => commanded.set(each.id, Date.now()));
  /** What a device reports while a command to it or its lamp is on its way, and for a while after, is that command. */
  const settling = (device) =>
    Date.now() - (commanded.get(device.id) ?? 0) < SETTLE_MS ||
    family(device).some((each) => slots.get(each.id)?.going || slots.get(each.id)?.next);

  /** Keeps in the history what a device reports that changed by itself: no command from here made it. */
  function remember(device, before, seen) {
    const known = answered.has(device.id);
    if (seen.reachable) answered.add(device.id);
    if (!history || !before || !known) return; // what a device first says after a start is no news
    if (before.reachable !== seen.reachable)
      history.record(device.id, seen.reachable ? 'back' : 'away', null);
    if (settling(device)) return;
    const told = (key) => before.state[key] !== undefined; // a value it gives for the first time is no change
    // Nor is one it said already: a white it was sent as 6500 K and took as 6494 K, shown as sent.
    const heard = before.heard ?? before.state;
    const differs = (key, value) =>
      JSON.stringify(before.state[key]) !== JSON.stringify(value) &&
      JSON.stringify(heard[key]) !== JSON.stringify(value);
    const set = Object.fromEntries(
      Object.entries(seen.state ?? {}).filter(
        ([key, value]) => !reading(device.capabilities[key]) && told(key) && differs(key, value),
      ),
    );
    if (!Object.keys(set).length) return;
    history.record(device.id, 'changed', null, { set });
    events.emit('command', { device: device.id, set, by: null }); // a hand elsewhere: a scene that moves it ends
  }

  /** Sends one fitted Change to one device, shows it at once, keeps it in the history, and answers how it went.
   *  `quiet`: a step of a scene that moves, which is neither history nor news, however often it fails. */
  async function apply(device, change, action, by, quiet) {
    const { transitionMs: _transitionMs, ...set } = change;
    // A bridge takes a command for a light that is not answering as if it had worked: the history must not.
    const away = serve(device).reachable ? undefined : `${device.name} was not answering`;
    // Said before it is sent: a scene that moves stops here, so no step of it can follow this command.
    if (!quiet) events.emit('command', { device: device.id, set, by });
    try {
      await send(device, change);
      if (set.brightness !== undefined) asked.set(device.id, { brightness: set.brightness, at: Date.now() });
      if (!quiet) history?.record(device.id, 'command', by, { set, error: away });
      const values = { ...set };
      const entry = live.get(device.id) ?? { state: {}, reachable: false };
      if (values.kelvin) values.color = kelvinToHex(values.kelvin);
      else if (values.color && entry.state.kelvin !== undefined) values.kelvin = null;
      // Shown at once, over what the device itself last said, which is kept: a report of that is no news.
      entry.heard ??= entry.state;
      entry.state = { ...entry.state, ...values };
      emit('devices', device.id, serve(device));
      return { action, device: device.id, ok: true };
    } catch (err) {
      const code = err.statusCode ? err.code : 'device_unreachable';
      const message = err.statusCode ? err.message : `${device.name} did not answer`;
      if (!quiet) log.warn({ device: device.name, error: err.message }, 'Command failed');
      if (!quiet) history?.record(device.id, 'command', by, { set, error: message });
      return { action, device: device.id, ok: false, error: { code, message } };
    }
  }

  /** Whether a light is on or on its way there: the last on or off sent to it, else what it last reported. */
  function lit(device) {
    const slot = slots.get(device.id);
    return slot?.next?.change.on ?? slot?.going?.on ?? live.get(device.id)?.state.on === true;
  }
  /** How bright a light is or is on its way to being: the last brightness sent to it, else what it last
   *  reported. A brightness sent a moment ago still counts once it has gone: a bridge tells of each command some
   *  time after it, and during a knob's turn that word is of a step already left behind. */
  function level(device) {
    const slot = slots.get(device.id);
    const last = asked.get(device.id);
    const fresh = last && Date.now() - last.at < SETTLE_MS ? last.brightness : undefined;
    return (
      slot?.next?.change.brightness ??
      slot?.going?.brightness ??
      fresh ??
      live.get(device.id)?.state.brightness
    );
  }
  const members = (groupId) =>
    groupId === 'all'
      ? data.devices.filter((d) => !d.parent && d.kind === 'light')
      : find('groups', groupId).deviceIds.flatMap((id) =>
          data.devices.filter((d) => d.id === id && switchedWithRoom(d)),
        );

  /** What a step reaches: its device, or the lights of its room or of all; a scene collection's step names
   *  its lights one by one (`devices`), which are then reached as a room's are. */
  const reached = (step) =>
    step.device
      ? [find('devices', step.device)]
      : (step.devices?.map((id) => find('devices', id)) ?? members(step.group));

  /** A step as it runs now. With `toggle`, where any of what it reaches answers and is on, it switches that off
   *  instead: a button's "on and off". */
  function settled({ toggle, ...step }) {
    const { transitionMs } = step.set;
    const on = toggle && reached(step).some((each) => serve(each).reachable && lit(each));
    return on ? { ...step, set: { on: false, ...(transitionMs && { transitionMs }) } } : step;
  }

  /** A step with `dim` as it runs now: what each light is to be set to. Each one that is on moves by that many
   *  percent of full from what it was last asked for, gliding there, and one already at its end is left alone:
   *  a knob's turn. Where it brightens and nothing it reaches is on (of a room, on and answering: a lamp without
   *  power, last heard on, lights nothing), all of that comes on, that bright. Only what has a brightness is
   *  its to move or to switch on: no humidifier, and no light that is on or off and nothing between. */
  function moved({ dim, ...step }) {
    if (!dim) return { ...step, change: () => step.set };
    const on = (each) => lit(each) && (Boolean(step.device) || serve(each).reachable);
    const dark = dim > 0 && !reached(step).some(on);
    const set = { transitionMs: GLIDE_MS, ...step.set, ...(dark && { on: true }) };
    const change = (device) => {
      if (!writable(device.capabilities.brightness)) return {};
      const from = dark ? 0 : level(device);
      const to = Math.round(Math.min(100, Math.max(1, from + dim)));
      return typeof from === 'number' && to !== from ? { ...set, brightness: to } : {};
    };
    return { ...step, set, change, quietly: true };
  }

  /** Runs actions in order, each finished before the next, and answers one entry per device. `by` says who asked. */
  async function act(actions, by = 'API', { quiet = false } = {}) {
    const results = [];
    for (const [index, step] of actions.entries()) {
      const action = moved(settled(step));
      const one = action.device ? find('devices', action.device) : null;
      // "on" is never implied: without it, a light that is off is left alone.
      const switches = action.set.on !== undefined;
      if (one && !switches && !lit(one)) {
        if (action.quietly) continue; // a knob turned down on a light that is off asks for nothing
        throw fail(409, 'device_off', `${one.name} is off. Switch it on first.`);
      }
      // A room's other changes go to its lights that are on and answering: one that is away would hold up the rest.
      const takes = (device) => switches || (lit(device) && (one !== null || serve(device).reachable));
      const jobs = reached(action)
        .filter(takes)
        .map((device) => [device, fit(device, action.change(device))])
        .filter(([, change]) => hasValues(change))
        .map(([device, change]) => apply(device, change, index, by, quiet));
      results.push(...(await Promise.all(jobs)));
    }
    return results;
  }

  function saveGroup(id, patch) {
    const group = id ? find('groups', id) : { id: newId(), type: 'room', deviceIds: [] };
    // Two rooms of one name cannot be told apart. Only a name being set or changed is looked at.
    const name = patch.name !== group.name && patch.name?.toLowerCase();
    const twin = name && data.groups.find((each) => each !== group && each.name.toLowerCase() === name);
    if (twin) throw fail(409, 'conflict', `There is already a room called ${twin.name}.`);
    // A presence rule is written whole. `darkBelowLx` came after the rest of it: a client that does not know
    // of it leaves it as it is, and `null` takes it away.
    const { darkBelowLx = group.presence?.darkBelowLx, ...rule } = patch.presence ?? {};
    Object.assign(group, patch);
    if (patch.presence) group.presence = darkBelowLx ? { ...rule, darkBelowLx } : rule;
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

  function renameDevice(id, patch) {
    const device = Object.assign(find('devices', id), patch);
    emit('devices', id, serve(device));
    save();
    return serve(device);
  }

  /** Asks the integration to let the device go (Hue deletes it on the bridge), then forgets it. */
  async function removeDevice(id) {
    const device = find('devices', id);
    if (device.parent) throw fail(409, 'conflict', 'A part of a lamp cannot be removed by itself.');
    await byDriver[device.integration]?.remove?.(device.nativeId);
    for (const gone of data.devices.filter((d) => d.id === id || d.parent === id)) {
      live.delete(gone.id);
      drop('devices', gone.id);
    }
    for (const group of data.groups) saveGroup(group.id, {});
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
    home: { version, location: data.location },
    integrations: drivers.map(integration),
    devices: data.devices.map(serve),
    groups: data.groups,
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
    await Promise.all(drivers.map((driver) => driver.stop()));
    await db.write();
  }

  const removeGroup = (id) => drop('groups', id);
  const documents = { saveGroup, removeGroup, renameDevice, removeDevice };
  /** The history of one device (a lamp: with its parts), or of all of them. */
  function past({ device, limit }) {
    const parts = data.devices.filter((each) => each.parent === device).map((each) => each.id);
    return history?.list({ device, parts, limit }) ?? [];
  }
  /** What a sensor said over the last hour, oldest first. */
  const hour = (id) => (find('devices', id), hours.get(id) ?? []);
  return {
    data,
    events,
    newId,
    find,
    members,
    fit,
    emit,
    save,
    drop,
    snapshot,
    countsDown,
    reached,
    settled,
    act,
    past,
    hour,
    runAction,
    start,
    stop,
    ...documents,
  };
}
