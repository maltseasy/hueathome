import { notifications } from '@mantine/notifications';
import { useEffect, useState } from 'react';

const API = '/api/v1';
const tell = (message) => notifications.show({ color: 'red', message });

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

/** Sends one action: `{device|group, set}`. In a room, a light that is not answering already says so on its tile. */
export async function act(action) {
  const answer = await call('POST', '/actions', { actions: [action] });
  const quiet = (result) => action.group && result.error.code === 'device_unreachable';
  const failed = answer?.results.find((result) => !result.ok && !quiet(result));
  if (failed) tell(failed.error.message);
}

export const isLit = (device) => device.reachable && device.state.on === true;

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
