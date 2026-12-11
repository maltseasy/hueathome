import {
  ColorSwatch,
  convertHsvaTo,
  Group,
  parseColor,
  SegmentedControl,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { useMove, useThrottledCallback } from '@mantine/hooks';
import { useEffect, useState } from 'react';
import { act, call, isLit, sees } from './api.js';
import { Choice, Confirm, Level, NameField, Power, Sheet, useHeld } from './controls.jsx';
import { glow } from './look.jsx';

const SWATCHES = ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#00c7be', '#0a84ff', '#5e5ce6', '#ff2d92'];
const AFTER = [null, 1, 2, 5, 10, 15, 30, 60].map((minutes) => ({
  value: String(minutes && minutes * 60000),
  label: !minutes ? 'Never' : minutes === 60 ? '1 hour' : `${minutes} min`,
}));
const writable = (capability) => Boolean(capability) && capability.access !== 'r';
const titled = (word) => word[0].toUpperCase() + word.slice(1).replaceAll('_', ' ');

/** What the panel is about: a device with its parts, or a group with what its lights can do together. */
function subject(snap, target) {
  if (target.device) {
    const device = snap.devices.find((each) => each.id === target.device);
    const { name: via, message } = snap.integrations.find((each) => each.id === device?.integration) ?? {};
    const parts = snap.devices.filter((part) => part.parent === device?.id);
    return device && { ...device, parts, via, trouble: message, about: device.model ?? via };
  }
  const lights = snap.devices.filter((device) => device.kind !== 'sensor');
  const all = {
    id: 'all',
    name: 'All lights',
    deviceIds: lights
      .filter((device) => !device.parent && device.kind === 'light')
      .map((device) => device.id),
  };
  const group = target.group === 'all' ? all : snap.groups.find((each) => each.id === target.group);
  if (!group) return null;
  const mine = lights.filter((device) => device.reachable && group.deviceIds.includes(device.id));
  const capabilities = {};
  for (const [key, capability] of mine.flatMap((device) => Object.entries(device.capabilities))) {
    if (!writable(capabilities[key])) capabilities[key] = capability;
  }
  const shown = mine.find(isLit) ?? mine[0];
  const about = mine.length ? `${mine.filter(isLit).length} of ${mine.length} on` : 'No light answers here';
  const state = { ...shown?.state, on: mine.some(isLit) };
  return { ...group, capabilities, about, state, reachable: mine.length > 0 };
}

/** Colour as swatches and a field to put a finger in: hue across, pale at the bottom, vivid at the top.
 *  How bright a light is has its own slider, so there are no dark colours here. */
function Colour({ value, onPick }) {
  const { h, s } = parseColor(value);
  const at = ({ x, y }) => ({
    h: Math.round(x * 359),
    s: Math.round(Math.max(0.08, 1 - y) * 100),
    v: 100,
    a: 1,
  });
  const { ref } = useMove((place) => onPick(convertHsvaTo('hex', at(place))));
  return (
    <>
      <Group justify="space-between" gap={6}>
        {SWATCHES.map((hex) => (
          <ColorSwatch
            key={hex}
            component="button"
            color={hex}
            size={34}
            onClick={() => onPick(hex)}
            aria-label={`Colour ${hex}`}
            style={{ cursor: 'pointer' }}
          />
        ))}
      </Group>
      <div ref={ref} className="field">
        <div className="pin" style={{ left: `${h / 3.6}%`, top: `${100 - s}%`, background: value }} />
      </div>
    </>
  );
}

/** The ring seen from above, the room below it: a dot per segment as it shows, tapped to choose it. */
function Segments({ colours, chosen, onChoose }) {
  const flip = (n) => onChoose(chosen.includes(n) ? chosen.filter((each) => each !== n) : [...chosen, n]);
  return (
    <div>
      <Group justify="space-between">
        <Text size="sm" fw={600}>
          Segments
        </Text>
        <Text size="sm" c="dimmed">
          {chosen.length ? `${chosen.length} chosen: pick a colour` : 'Tap the ones to colour'}
        </Text>
      </Group>
      <div className="segments">
        <Text size="xs" c="dimmed" ta="center">
          Seen from above, the room below
        </Text>
        {colours.map((hex, n) => (
          <ColorSwatch
            key={n}
            component="button"
            color={hex}
            size={38}
            className={chosen.includes(n) ? 'chosen' : undefined}
            aria-pressed={chosen.includes(n)}
            aria-label={`Segment ${n + 1}`}
            style={{ '--turn': `${90 + n * 45}deg` }}
            onClick={() => flip(n)}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * A control for each thing the target can do. A change to something that is off switches it on too. With
 * a `name` it is one part of something bigger: its own switch on a line, its controls only while it is on.
 */
function Controls({ target, capabilities, state, name }) {
  const set = (change) =>
    act({ ...target, set: state.on || 'on' in change ? change : { on: true, ...change } });
  const colourful = writable(capabilities.color);
  const [mode, setMode] = useState(state.kelvin || !colourful ? 'White' : 'Colour');
  const [color, holdColor] = useHeld(state.color ?? '#ffffff');
  const sendColor = useThrottledCallback((next) => set({ color: next }), 250);
  const ringed = writable(capabilities.segments);
  const [chosen, choose] = useState([]); // the segments a colour goes to; none, all of it
  const [segments, holdSegments] = useHeld(
    state.segments ?? Array(capabilities.segments?.count ?? 0).fill(state.color ?? '#ffffff'),
  );
  const sendSegments = useThrottledCallback((next) => set({ segments: next }), 250);
  const pick = (next) => {
    holdColor(next);
    if (!ringed || chosen.length === 0) return sendColor(next);
    const painted = segments.map((hex, n) => (chosen.includes(n) ? next : hex));
    holdSegments(painted);
    sendSegments(painted);
  };
  const effects = writable(capabilities.effect) ? capabilities.effect.values : [];
  return (
    <Stack>
      {name && (
        <Group justify="space-between">
          <Text fw={650}>{name}</Text>
          <Power name={name} on={state.on === true} onSend={(on) => set({ on })} />
        </Group>
      )}
      {(!name || state.on) && (
        <>
          {capabilities.brightness && (
            <Level
              label="Brightness"
              hint={(value) => `${value}%`}
              min={1}
              max={100}
              value={state.brightness}
              onSend={(brightness) => set({ brightness })}
            />
          )}
          {capabilities.kelvin && colourful && (
            <SegmentedControl fullWidth data={['White', 'Colour']} value={mode} onChange={setMode} />
          )}
          {capabilities.kelvin && mode === 'White' && (
            <Level
              className="warmth"
              label="Warmth"
              min={capabilities.kelvin.min}
              max={capabilities.kelvin.max}
              step={50}
              value={state.kelvin}
              onSend={(kelvin) => set({ kelvin })}
            />
          )}
          {colourful && mode === 'Colour' && <Colour value={color} onPick={pick} />}
          {ringed && mode === 'Colour' && <Segments colours={segments} chosen={chosen} onChoose={choose} />}
          {effects.length > 0 && (
            <Choice
              label="Effect"
              data={effects.map((value) => ({ value, label: titled(value) }))}
              value={state.effect ?? 'none'}
              onChange={(effect) => set({ effect })}
            />
          )}
          {writable(capabilities.speed) && (
            <Level label="Speed" min={0} max={100} value={state.speed} onSend={(speed) => set({ speed })} />
          )}
        </>
      )}
    </Stack>
  );
}

/** The room a light is in, or a sensor watches: every room is in view, one tap moves it. */
function Where({ snap, device }) {
  const rooms = snap.groups.map((group) => ({ value: group.id, label: group.name }));
  const now = snap.groups.find((group) => group.deviceIds.includes(device.id));
  const without = (group) => group.deviceIds.filter((id) => id !== device.id);
  const move = (id) => {
    const to = snap.groups.find((group) => group.id === id);
    if (to) return call('PATCH', `/groups/${id}`, { deviceIds: [...to.deviceIds, device.id] });
    return now && call('PATCH', `/groups/${now.id}`, { deviceIds: without(now) });
  };
  return (
    <Choice
      label={device.kind === 'sensor' ? 'Room it watches' : 'Room'}
      data={[...rooms, { value: 'none', label: 'None' }]}
      value={now?.id ?? 'none'}
      onChange={move}
    />
  );
}

/** What a room does when its sensor sees someone come, and when it has seen no one for a while. */
function Presence({ room }) {
  // Held: a second change starts from the first, also before the server has answered.
  const [rule, hold] = useHeld({ on: false, from: null, to: null, offAfterMs: null, ...room.presence });
  const save = (change) => {
    const presence = { ...rule, ...change };
    hold(presence);
    call('PATCH', `/groups/${room.id}`, { presence });
  };
  const hours = Boolean(rule.from && rule.to);
  // Saved when the field is left: a time is typed, or wheeled, one part at a time.
  const leave = (key) => (event) => {
    const typed = event.currentTarget.value;
    if (typed && typed !== rule[key]) save({ [key]: typed });
  };
  const time = (key, label) => (
    <TextInput key={key + rule[key]} type="time" label={label} defaultValue={rule[key]} onBlur={leave(key)} />
  );
  return (
    <>
      <Group justify="space-between" wrap="nowrap">
        <Text fw={650} lh={1.25}>
          Switch {room.name} on when someone comes in
        </Text>
        <Switch
          size="lg"
          checked={rule.on}
          onChange={(event) => save({ on: event.currentTarget.checked })}
          aria-label={`Switch ${room.name} on when someone comes in`}
        />
      </Group>
      {rule.on && (
        <SegmentedControl
          fullWidth
          data={['At any hour', 'Between two times']}
          value={hours ? 'Between two times' : 'At any hour'}
          onChange={(value) =>
            save(value === 'At any hour' ? { from: null, to: null } : { from: '07:00', to: '23:00' })
          }
        />
      )}
      {rule.on && hours && (
        <Group grow>
          {time('from', 'From')}
          {time('to', 'Until')}
        </Group>
      )}
      <Choice
        label={`Switch ${room.name} off after no one for`}
        data={AFTER}
        value={String(rule.offAfterMs)}
        onChange={(value) => save({ offAfterMs: value === 'null' ? null : Number(value) })}
      />
    </>
  );
}

/** Which bulb this is. Two of the same model differ only in their hardware address. */
const WHO = { page: 'from the page', 'iPhone app': 'from the iPhone app', API: 'by the API' };

/** What a step in the history set, in a few words. */
function said(set = {}) {
  const words = [];
  if (set.on !== undefined) words.push(set.on ? 'On' : 'Off');
  if (set.brightness !== undefined) words.push(`${set.brightness}%`);
  if (set.kelvin) words.push(`${set.kelvin} K`);
  else if (set.color) words.push('colour');
  if (set.effect) words.push(set.effect === 'none' ? 'no effect' : titled(set.effect));
  if (set.segments) words.push('segment colours');
  if (set.speed !== undefined) words.push(`speed ${set.speed}`);
  if (set.occupied !== undefined) words.push(set.occupied ? 'Someone here' : 'Empty');
  return words.join(', ') || 'Changed';
}

function told({ what, by, set, error }) {
  if (what === 'away') return 'Stopped answering';
  if (what === 'back') return 'Answering again';
  if (what === 'changed') return `${said(set)}, changed elsewhere`;
  return `${said(set)} ${WHO[by] ?? `by ${by}`}${error ? ': failed' : ''}`;
}

function when(at) {
  const date = new Date(at);
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5);
  if (days === 0) return time;
  if (days === 1) return `Yesterday ${time}`;
  return `${date.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${time}`;
}

/** What happened to a light lately and who did it, the latest first: the server's history. */
function History({ device }) {
  const [past, setPast] = useState([]);
  const now = JSON.stringify([device.state, device.reachable]);
  useEffect(() => {
    const ask = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/v1/history?device=${device.id}&limit=8`, { signal: ask.signal })
        .then((res) => res.json())
        .then((json) => setPast(json.history ?? []))
        .catch(() => {});
    }, 600); // after a drag has settled
    return () => (clearTimeout(timer), ask.abort());
  }, [device.id, now]);
  if (past.length === 0) return null;
  return (
    <div className="block text">
      <Text size="sm" fw={600} mb={6}>
        History
      </Text>
      {past.map((entry, n) => (
        <Group key={`${entry.at}-${n}`} justify="space-between" wrap="nowrap" gap="sm" py={3}>
          <Group gap={6} wrap="nowrap">
            {entry.set?.color && !entry.set.kelvin && <ColorSwatch color={entry.set.color} size={12} />}
            <Text size="sm">{told(entry)}</Text>
          </Group>
          <Text size="sm" c="dimmed" style={{ flexShrink: 0 }}>
            {when(entry.at)}
          </Text>
        </Group>
      ))}
    </div>
  );
}

function About({ device: { model, via, address, capabilities } }) {
  const { kelvin } = capabilities;
  const rows = {
    Model: model,
    'Connected by': via,
    Address: address?.replace(/^\w+:/, '').toUpperCase(),
    Whites: kelvin && `${kelvin.min} to ${kelvin.max} K`,
    Colour: writable(capabilities.color) && 'Yes',
  };
  return (
    <div>
      {Object.entries(rows)
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <Group key={label} justify="space-between" wrap="nowrap" py={3}>
            <Text size="sm" c="dimmed">
              {label}
            </Text>
            <Text size="sm" ta="right" style={{ overflowWrap: 'anywhere' }}>
              {value}
            </Text>
          </Group>
        ))}
    </div>
  );
}

/** A room's name and what is in it. */
function RoomSettings({ snap, room }) {
  const devices = snap.devices
    .filter((device) => !device.parent)
    .map((device) => ({ value: device.id, label: device.name }));
  const patch = (change) => call('PATCH', `/groups/${room.id}`, change);
  const [inside, hold] = useHeld(room.deviceIds);
  return (
    <>
      <NameField name={room.name} onSave={(name) => patch({ name })} />
      <Choice
        multiple
        label="In this room"
        data={devices}
        value={inside}
        onChange={(deviceIds) => {
          hold(deviceIds);
          patch({ deviceIds });
        }}
      />
    </>
  );
}

/** The one panel: everything a light, sensor, room or `all` can do beyond its switch and brightness. */
export function LightSheet({ snap, target, onClose }) {
  const it = target && subject(snap, target);
  const sensor = it?.kind === 'sensor';
  const room = it && snap.groups.find(({ id, deviceIds }) => id === it.id || deviceIds.includes(it.id));
  const watched = snap.devices.some(({ id, kind }) => kind === 'sensor' && room?.deviceIds.includes(id));
  const power = (on) => act({ ...target, set: { on } });
  const gone = Boolean(target) && !it; // removed, here or by someone else
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  const title = it && (
    <Group justify="space-between" wrap="nowrap" pr="sm" style={glow([it])}>
      <div>
        <Text fw={750} fz={22} lh={1.2}>
          {it.name}
        </Text>
        <Text size="sm" c="dimmed">
          {it.about}
        </Text>
      </div>
      {!sensor && it.reachable && (
        <Power key={it.id} big name={it.name} on={it.state.on === true} onSend={power} />
      )}
    </Group>
  );
  const controls = (part, name) => (
    <div key={part.id} className="block text" style={glow([part])}>
      <Controls
        target={part === it ? target : { device: part.id }}
        capabilities={part.capabilities}
        state={part.state}
        name={name}
      />
    </div>
  );
  return (
    <Sheet beside opened={Boolean(it)} onClose={onClose} title={title}>
      {it && (
        // Keyed: the panel can go from one light straight to the next, and nothing half-done goes along.
        <Stack key={it.id} gap="sm" pb="xl" style={glow([it])}>
          {sensor && (
            <Text className="block text" fw={650} fz="lg">
              {sees(it)}
              {it.reachable &&
                typeof it.state.illuminance === 'number' &&
                ` · ${Math.round(it.state.illuminance)} lx`}
            </Text>
          )}
          {!it.reachable && target.device && (
            <Text className="block text">{it.trouble ?? 'Not answering'}</Text>
          )}
          {it.reachable &&
            Object.keys(it.capabilities).some((key) => writable(it.capabilities[key])) &&
            controls(it, sensor ? 'Its night light' : undefined)}
          {it.reachable &&
            it.parts?.map((part) => controls(part, titled(part.name.replace(`${it.name} `, ''))))}
          {(sensor || target.group) && room && watched && (
            <Stack className="block text">
              <Presence key={room.id} room={room} />
            </Stack>
          )}
          {target.group && room && (
            <Stack className="block text">
              <RoomSettings snap={snap} room={room} />
            </Stack>
          )}
          {target.device && (
            <>
              <Stack className="block text">
                <NameField name={it.name} onSave={(name) => call('PATCH', `/devices/${it.id}`, { name })} />
                <Where snap={snap} device={it} />
              </Stack>
              <History device={it} />
              <div className="block text">
                <About device={it} />
              </div>
            </>
          )}
          {target.device && (
            <Confirm onConfirm={() => call('DELETE', `/devices/${it.id}`)}>
              Remove this {sensor ? 'sensor' : 'light'}
            </Confirm>
          )}
          {target.group && room && (
            <Confirm onConfirm={() => call('DELETE', `/groups/${room.id}`)}>Delete this room</Confirm>
          )}
        </Stack>
      )}
    </Sheet>
  );
}
