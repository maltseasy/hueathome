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

/** One request to the server. A failure is shown to the person, and the answer is then undefined. */
export async function call(method, path, body) {
  try {
    const headers = body ? { 'content-type': 'application/json' } : {};
    const res = await fetch(API + path, { method, headers, body: body && JSON.stringify(body) });
    const json = res.status === 204 ? null : await res.json();
    if (!res.ok) throw new Error(json?.error?.message ?? `Request failed (${res.status})`);
    return json;
  } catch (err) {
    tell(err instanceof TypeError ? "Can't reach the server." : err.message);
    return undefined;
  }
}

/** Sends one action: `{device|group, set}`. A light that is not answering says so on its tile, nowhere else. */
export async function act(action) {
  const answer = await call('POST', '/actions', { actions: [action] });
  const failed = answer?.results.find((result) => !result.ok && result.error.code !== 'device_unreachable');
  if (failed) tell(failed.error.message);
}

export const isLit = (device) => device.reachable && device.state.on === true;
/** What a room's power switches: not its sensor, nor a humidifier in it. */
export const isLight = (device) => device.kind !== 'sensor' && device.kind !== 'humidifier';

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

/** A presence sensor: one that sees people, where another sensor only measures (the air, say). */
export const isPresence = (device) => Boolean(device.capabilities.occupied);

/** What a presence sensor sees, in words. */
export function sees({ reachable, state }) {
  if (!reachable) return 'Sensor not answering';
  if (typeof state.occupied !== 'boolean') return 'No reading yet';
  return state.occupied ? 'Someone there' : 'No one there';
}

/** Everything the server knows, kept current from its event stream (which resends it all on reconnect). */
export function useLive() {
  const [snap, setSnap] = useState(null);
  useEffect(() => {
    const stream = new EventSource(`${API}/events`);
    stream.addEventListener('state', (event) => setSnap(JSON.parse(event.data)));
    stream.addEventListener('change', (event) => {
      const { type, id, value } = JSON.parse(event.data);
      setSnap((old) => {
        if (!old || id === undefined) return old && { ...old, [type]: value };
        const rest = old[type].filter((doc) => doc.id !== id);
        const at = old[type].findIndex((doc) => doc.id === id);
        return { ...old, [type]: value ? rest.toSpliced(at < 0 ? rest.length : at, 0, value) : rest };
      });
    });
    return () => stream.close();
  }, []);
  return snap;
}
