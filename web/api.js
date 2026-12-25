import { useEffect, useState } from 'react';

const API = '/api/v1';

// What went wrong, for the person: a few at a time, each until it is closed or its time is up.
let told = [];
const hearers = new Set();
const shout = () => hearers.forEach((hear) => hear(told));
export function tell(message) {
  const id = Date.now() + Math.random();
  told = [...told, { id, message }].slice(-3);
  shout();
  return id;
}
export function forget(id) {
  told = told.filter((each) => each.id !== id);
  shout();
}
/** The messages being shown now. */
export function useTold() {
  const [list, setList] = useState(told);
  useEffect(() => (hearers.add(setList), () => hearers.delete(setList)), []);
  return list;
}

let lost = false; // the event stream is down, which the page says itself, once
let keyboard = null; // what is to have the keyboard when the server is back: what is inert cannot keep it
let devices = []; // as last heard

/** Gives `element` the keyboard, without scrolling a page that stayed in use back to it. While the server is
 *  lost, what is under its notice cannot take it: it gets it when the server is back. */
export function refocus(element) {
  if (lost) keyboard = element;
  element?.focus({ preventScroll: true });
}

/** One request to the server. A failure is shown to the person, and the answer is then undefined. */
export async function call(method, path, body) {
  try {
    const headers = body ? { 'content-type': 'application/json' } : {};
    const res = await fetch(API + path, { method, headers, body: body && JSON.stringify(body) });
    // What is already gone is what was asked for: a second tap, or a timer that rang just then, says nothing.
    if (method === 'DELETE' && res.status === 404) return null;
    const json = res.status === 204 ? null : await res.json();
    if (!res.ok) throw new Error(json?.error?.message ?? `Request failed (${res.status})`);
    return json;
  } catch (err) {
    if (!(err instanceof TypeError)) tell(err.message);
    else if (!lost) tell("Can't reach the server.");
    return undefined;
  }
}

/** Sends one action: `{device|group, set}`. A light that already reads as not answering says so where it
 *  is; any other failure is said here. */
export async function act(action) {
  const answer = await call('POST', '/actions', { actions: [action] });
  const away = (id) => devices.find((device) => device.id === id)?.reachable === false;
  const failed = answer?.results.find(
    (result) => !result.ok && !(result.error.code === 'device_unreachable' && away(result.device)),
  );
  if (failed) tell(failed.error.message);
}

/** Sends changes to one target: to one that is off, a change switches it on too. */
export const setter = (target, on) => (change) =>
  act({ ...target, set: on || 'on' in change ? change : { on: true, ...change } });

export const isLit = (device) => device.reachable && device.state.on === true;
/** What a room's power switches: not its sensor, nor a humidifier in it. */
export const isLight = (device) => device.kind !== 'sensor' && device.kind !== 'humidifier';
export const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });

/** A room's or a group's count, in the same words everywhere: only lights that answer count. */
export function count(lights) {
  if (lights.length === 0) return 'No lights yet';
  const here = lights.filter((light) => light.reachable);
  if (here.length === 0) return 'Unreachable';
  const on = here.filter(isLit).length;
  if (on === 0) return 'Off';
  if (on < here.length) return `${on} of ${here.length} on`;
  return on === 1 ? 'On' : `All ${on} on`;
}

/** How bright lit lights are on average; one without a brightness counts as full. */
export const average = (lit) =>
  Math.round(lit.reduce((sum, light) => sum + (light.state.brightness ?? 100), 0) / lit.length);

/** What deleting a room, a scene or a scene collection, or removing a device and its parts, takes along: what the armed button
 *  says. */
export function alsoDeletes(automations, ids) {
  const names = (action) => [action.device ?? action.group ?? action.collection, action.scene, action.keep];
  const uses = automations.filter(
    ({ when, actions }) =>
      ids.includes(when.button) || actions.some((action) => names(action).some((each) => ids.includes(each))),
  ).length;
  return uses ? `Tap again: also deletes ${uses} automation${uses === 1 ? '' : 's'}` : undefined;
}

/** The light a room's tile stands for, if it is one: its one light that answers, or its one light at all. */
export function onlyLight(lights) {
  const here = lights.filter((light) => light.reachable);
  return here.length === 1 ? here[0] : lights.length === 1 ? lights[0] : null;
}

/** Whose timers a panel is about: what it shows. A room shown as its one light and that light share theirs, as
 *  the room's tile does. */
export function timedIds(snap, { device, group }) {
  const room = snap.groups.find(({ id, deviceIds }) => (device ? deviceIds.includes(device) : id === group));
  const inside = (each) => !each.parent && isLight(each) && room?.deviceIds.includes(each.id);
  const only = room && onlyLight(snap.devices.filter(inside));
  return only && (!device || device === only.id) ? [room.id, only.id] : [device ?? group];
}

/** The timers that will switch off just one of `ids` (a light, a room or `all`), the next to ring first. */
export const offTimers = (automations, ...ids) =>
  automations
    .filter(
      ({ enabled, when, actions: [step, ...more] }) =>
        enabled &&
        when.at &&
        !more.length &&
        step?.set.on === false &&
        ids.includes(step.device ?? step.group),
    )
    .sort((a, b) => a.when.at.localeCompare(b.when.at));

/** A time of day as this device writes it, on 12 or 24 hours, from an instant or from "HH:MM". */
export function clock(at, seconds = false) {
  const date = new Date(/^\d\d:\d\d$/.test(at) ? `2000-01-01T${at}` : at);
  const second = seconds ? '2-digit' : undefined;
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second });
}

/** A wait in words: "10 s", "5 min", "1 hour", "1 h 30 min". */
export function duration(ms) {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  if (rest) return `${hours} h ${rest} min`;
  return hours === 1 ? '1 hour' : `${hours} hours`;
}

/** A presence sensor: one that sees people, where another sensor only measures (the air, say). A contact on
 *  a door is one too: while the door is open, someone is there. */
export const isPresence = (device) => Boolean(device.capabilities.occupied);

/** A door (or a window) with a contact on it: what it sees is said as a door's, "Open" and "Closed". */
export const isDoor = (device) => Boolean(device.capabilities.occupied?.door);

/** Whether doors alone watch a room: its rule is then worded for a door. */
export function byDoor(room, devices) {
  const watching = devices.filter((each) => room.deviceIds.includes(each.id) && isPresence(each));
  return watching.length > 0 && watching.every(isDoor);
}

/** A button: what is only pressed. Each of its presses runs the automations that wait for it. */
export const isButton = (device) => Boolean(device.capabilities.press);

/** What a hand does to a button or a knob, in words. Another model's own presses keep the names they come
 *  with. */
const PRESSES = {
  rotate_left: 'Turn left',
  rotate_right: 'Turn right',
  single: 'Press once',
  double: 'Press twice',
  hold: 'Press and hold',
};
/** A knob pushed in and turned says so as a step of the white. On another remote that is a key of its own. */
const PUSHED = {
  color_temperature_step_down: 'Push and turn left',
  color_temperature_step_up: 'Push and turn right',
};

/** A knob: a button that is also turned. */
export const isKnob = (device) =>
  isButton(device) && device.capabilities.press.values.some((each) => each.startsWith('rotate'));

/** A remote with several keys says which key and what was done to it, as Zigbee2MQTT names that
 *  (`single_button_1`, `2_double`). */
const DONE = {
  single: 'Press once',
  double: 'Press twice',
  triple: 'Press three times',
  long: 'Press and hold',
  hold: 'Press and hold',
};
const HOW = Object.keys(DONE).join('|');
const KEYED = new RegExp(`^(?:(${HOW})_(?:button_)?(\\d+)|(?:button_)?(\\d+)_(${HOW}))$`);
/** The key of a remote with several that a press is of, and what was done to it; null for any other press. */
function keyOf(press) {
  const [, done, key, otherKey, otherDone] = KEYED.exec(press) ?? [];
  const how = done ?? otherDone;
  return how ? { key: Number(key ?? otherKey), how } : null;
}

const wordsOf = (button) => (button && isKnob(button) ? { ...PRESSES, ...PUSHED } : PRESSES);
/** A press of `button` in two parts, as its row shows them, the first large: "Press" and "once", "Turn" and
 *  "left"; of a key of several, the key and what was done to it, "Key 1" and "Press once". */
export function pressedParts(press, button) {
  const keyed = keyOf(press);
  if (keyed) return [`Key ${keyed.key}`, DONE[keyed.how]];
  const [verb, ...how] = (wordsOf(button)[press] ?? `Press ${press.replaceAll('_', ' ')}`).split(' ');
  return [verb, how.join(' ')];
}
/** A press of `button` in words: "Press once", "Key 1, press once". */
export function pressed(press, button) {
  const [first, rest] = pressedParts(press, button);
  return keyOf(press) ? `${first}, ${rest.toLowerCase()}` : `${first} ${rest}`.trim();
}

/** The presses a button's rows are for: those there are words for, in that order (a knob lists more, which
 *  nothing it does ever says), or every one where it has none of those, a remote's keys one after another. */
export function presses(button) {
  const { values } = button.capabilities.press;
  const known = Object.keys(wordsOf(button)).filter((each) => values.includes(each));
  if (known.length > 0) return known;
  const rank = (press) => {
    const keyed = keyOf(press);
    return keyed ? keyed.key * 10 + Object.keys(DONE).indexOf(keyed.how) : Infinity;
  };
  return values.toSorted((one, other) => rank(one) - rank(other));
}

/** Whites for a purpose, one tap each, by the names Hue gives them: a white and how bright. */
export const PRESETS = [
  ['Daylight', 6500, 100],
  ['Cool bright', 4000, 100],
  ['Bright', 2700, 100],
  ['Concentrate', 4300, 100],
  ['Read', 2900, 100],
  ['Relax', 2200, 56],
  ['Dimmed', 2700, 30],
  ['Nightlight', 2000, 1],
];

/** What a presence sensor sees, in words; a door, whether it is open (on Home its line has no name beside it). */
export function sees({ reachable, state, capabilities }) {
  if (!reachable) return 'Sensor unreachable';
  if (typeof state.occupied !== 'boolean') return 'No reading yet';
  if (capabilities?.occupied?.door) return state.occupied ? 'Door open' : 'Door closed';
  return state.occupied ? 'Someone there' : 'No one there';
}

/** A page left open through an install is an older build than the one the server now serves: it says old
 *  words, and what it loads late (a sensor's chart) is no longer there for it. It takes the new one, once. */
async function renew() {
  const served = await fetch('/', { cache: 'no-store' }).then((answer) => answer.text());
  const [, script] = /<script[^>]+src="([^"]+)"/.exec(served) ?? [];
  if (!script?.startsWith('/assets/') || import.meta.url.endsWith(script)) return;
  if (sessionStorage.getItem('renewed') === script) return;
  sessionStorage.setItem('renewed', script);
  location.reload();
}

/**
 * Everything the server knows, kept current from its event stream, and whether that stream is lost. The
 * server sends it all anew on each connection, so what is shown after a loss is fresh.
 */
export function useLive() {
  const [snap, setSnap] = useState(null);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let stream;
    let again;
    const mark = (now) => {
      if (now && !lost) keyboard = document.activeElement; // before the page turns inert under it
      lost = now;
      setOffline(now);
    };
    const listen = () => {
      stream = new EventSource(`${API}/events`);
      stream.addEventListener('state', (event) => {
        mark(false);
        setSnap(JSON.parse(event.data));
        renew().catch(() => {}); // the server may be going away again: the next connection asks anew
      });
      stream.addEventListener('change', (event) => {
        const { type, id, value } = JSON.parse(event.data);
        setSnap((old) => {
          if (!old || id === undefined) return old && { ...old, [type]: value };
          const rest = old[type].filter((doc) => doc.id !== id);
          const at = old[type].findIndex((doc) => doc.id === id);
          return { ...old, [type]: value ? rest.toSpliced(at < 0 ? rest.length : at, 0, value) : rest };
        });
      });
      stream.addEventListener('error', () => {
        mark(true);
        // A cut stream is tried again by the browser, but not one answered with an error, as by a proxy.
        if (stream.readyState === EventSource.CLOSED) again = setTimeout(listen, 3000);
      });
    };
    listen();
    return () => {
      clearTimeout(again);
      stream.close();
    };
  }, []);
  useEffect(() => {
    devices = snap?.devices ?? [];
  }, [snap]);
  // Back: the keyboard returns to where it was, unless it has been put somewhere else meanwhile.
  useEffect(() => {
    if (!offline && document.activeElement === document.body) keyboard?.focus({ preventScroll: true });
  }, [offline]);
  return { snap, offline };
}
