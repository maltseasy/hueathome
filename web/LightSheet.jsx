import {
  ContentSwitcher,
  InlineNotification,
  StructuredListBody,
  StructuredListCell,
  StructuredListRow,
  StructuredListWrapper,
  Switch,
  Toggle,
} from '@carbon/react';
import { useMove, useThrottledCallback } from '@mantine/hooks';
import chroma from 'chroma-js';
import { useEffect, useId, useState } from 'react';
import { act, call, isLight, isLit, isPresence } from './api.js';
import { Choice, Confirm, Level, NameField, Sheet, useHeld } from './controls.jsx';
import { HumidifierControls, MODES } from './Humidifier.jsx';
import { cx } from './look.jsx';
import { Presence, SensorLive } from './Sensor.jsx';
import './sheet.scss';

const SWATCHES = {
  Red: '#ff3b30',
  Orange: '#ff9500',
  Yellow: '#ffcc00',
  Green: '#34c759',
  Teal: '#00c7be',
  Blue: '#0a84ff',
  Indigo: '#5e5ce6',
  Pink: '#ff2d92',
};
const writable = (capability) => Boolean(capability) && capability.access !== 'r';
const titled = (word) => word[0].toUpperCase() + word.slice(1).replaceAll('_', ' ');
const same = (one, other) => one.toLowerCase() === other.toLowerCase();

/** What the panel is about: a device with its parts, or a group with what its lights can do together. */
function subject(snap, target) {
  if (target.device) {
    const device = snap.devices.find((each) => each.id === target.device);
    const { name: via, message } = snap.integrations.find((each) => each.id === device?.integration) ?? {};
    const parts = snap.devices.filter((part) => part.parent === device?.id);
    return device && { ...device, parts, via, trouble: message, about: device.model ?? via };
  }
  const lights = snap.devices.filter(isLight);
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
  const lit = mine.filter(isLit);
  // A room's brightness is its lit lights' average, as its tile shows it.
  const brightness =
    lit.length > 0
      ? Math.round(lit.reduce((sum, light) => sum + (light.state.brightness ?? 100), 0) / lit.length)
      : shown?.state.brightness;
  const state = { ...shown?.state, on: lit.length > 0, brightness };
  return { ...group, capabilities, about, state, reachable: mine.length > 0 };
}

/** Its power, as Carbon's toggle: it shows what the finger set until the server says so too. */
function OnOff({ on, onSend }) {
  const id = useId();
  const [shown, hold] = useHeld(on);
  const flip = (next) => {
    hold(next);
    onSend(next);
  };
  return (
    <Toggle id={id} size="md" labelText="Power" labelA="Off" labelB="On" toggled={shown} onToggle={flip} />
  );
}

/** Colour as swatches and a field to put a finger in: hue across, pale at the bottom, vivid at the top.
 *  How bright a light is has its own slider, so there are no dark colours here. */
function Colour({ value, onPick }) {
  const [hue, saturation] = chroma(value).hsv();
  const at = ({ x, y }) =>
    chroma.hsv(Math.round(x * 359), Math.round(Math.max(0.08, 1 - y) * 100) / 100, 1).hex();
  const { ref, active } = useMove((place) => onPick(at(place)));
  return (
    <>
      <div className="swatches">
        {Object.entries(SWATCHES).map(([name, hex]) => (
          <button
            key={hex}
            type="button"
            className="swatch"
            style={{ '--swatch': hex }}
            aria-label={name}
            aria-pressed={same(hex, value)}
            title={name}
            onClick={() => onPick(hex)}
          />
        ))}
      </div>
      <div ref={ref} className={cx('field', active && 'active')}>
        <div className="pin" style={{ '--x': (hue || 0) / 360, '--y': 1 - saturation, background: value }} />
      </div>
    </>
  );
}

/** The ring seen from above, the room below it: a square per segment as it shows, tapped to choose it. */
function Segments({ colours, chosen, onChoose }) {
  const flip = (n) => onChoose(chosen.includes(n) ? chosen.filter((each) => each !== n) : [...chosen, n]);
  return (
    <div className="ring">
      <p className="caption">Segments</p>
      <p className="helper">
        {chosen.length ? `${chosen.length} chosen: pick a colour` : 'Tap the ones to colour'}
      </p>
      <div className="segments">
        <span className="helper">Seen from above, the room below</span>
        {colours.map((hex, n) => (
          <button
            key={n}
            type="button"
            className="swatch"
            style={{ '--swatch': hex, '--turn': `${90 + n * 45}deg` }}
            aria-pressed={chosen.includes(n)}
            aria-label={`Segment ${n + 1}`}
            onClick={() => flip(n)}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * A control for each thing the target can do. A change to something that is off switches it on too. With
 * a `name` it is one part of something bigger: its own section, its controls only while it is on.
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
    <section>
      {name && <h3 className="label">{name}</h3>}
      <OnOff on={state.on === true} onSend={(on) => set({ on })} />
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
            <ContentSwitcher
              size="lg"
              aria-label="White or colour"
              selectedIndex={mode === 'White' ? 0 : 1}
              onChange={({ name: chosenMode }) => setMode(chosenMode)}
            >
              <Switch name="White" text="White" />
              <Switch name="Colour" text="Colour" />
            </ContentSwitcher>
          )}
          {capabilities.kelvin && mode === 'White' && (
            <Level
              className="warmth"
              label="Warmth"
              hint={(value) => `${value.toLocaleString()} K`}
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
              wide
              label="Effect"
              data={effects.map((value) => ({ value, label: titled(value) }))}
              value={state.effect ?? 'none'}
              onChange={(effect) => set({ effect })}
            />
          )}
          {writable(capabilities.speed) && (
            <Level
              label="Speed"
              hint={(value) => `${value}%`}
              min={0}
              max={100}
              value={state.speed}
              onSend={(speed) => set({ speed })}
            />
          )}
        </>
      )}
    </section>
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
      label={isPresence(device) ? 'Room it watches' : 'Room'}
      data={[...rooms, { value: 'none', label: 'None' }]}
      value={now?.id ?? 'none'}
      onChange={move}
    />
  );
}

/** Which bulb this is. Two of the same model differ only in their hardware address. */
const WHO = { page: 'from the page', 'iPhone app': 'from the iPhone app', API: 'by the API' };

/** What a step in the history set, in a few words. */
function said(set = {}) {
  const words = [];
  if (set.on !== undefined) words.push(set.on ? 'On' : 'Off');
  if (set.brightness !== undefined) words.push(`${set.brightness}%`);
  if (set.kelvin) words.push(`${set.kelvin.toLocaleString()} K`);
  else if (set.color) words.push('colour');
  if (set.effect) words.push(set.effect === 'none' ? 'no effect' : titled(set.effect));
  if (set.segments) words.push('segment colours');
  if (set.speed !== undefined) words.push(`speed ${set.speed}`);
  if (set.occupied !== undefined) words.push(set.occupied ? 'Someone there' : 'No one there');
  if (set.mode) words.push(MODES.find((mode) => mode.value === set.mode)?.label ?? set.mode);
  if (set.targetHumidity !== undefined) words.push(`to ${set.targetHumidity}%`);
  if (set.mist !== undefined) words.push(`mist ${set.mist}`);
  if (set.tankEmpty !== undefined) words.push(set.tankEmpty ? 'Tank empty' : 'Tank filled');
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
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5);
  if (days === 0) return time;
  if (days === 1) return `Yesterday ${time}`;
  return `${date.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${time}`;
}

/** Rows of two cells, as Carbon's structured list: condensed, and flush with the panel's edge. */
function Rows({ label, rows }) {
  return (
    <StructuredListWrapper isCondensed isFlush aria-label={label}>
      <StructuredListBody>
        {rows.map(([key, first, second, secondClass]) => (
          <StructuredListRow key={key}>
            <StructuredListCell>{first}</StructuredListCell>
            <StructuredListCell className={secondClass}>{second}</StructuredListCell>
          </StructuredListRow>
        ))}
      </StructuredListBody>
    </StructuredListWrapper>
  );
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
  const rows = past.map((entry, n) => [
    `${entry.at}-${n}`,
    <>
      {entry.set?.color && !entry.set.kelvin && (
        <span className="dot" style={{ '--swatch': entry.set.color }} />
      )}
      {told(entry)}
    </>,
    when(entry.at),
    'num quiet when',
  ]);
  return (
    <section>
      <h3 className="label">History</h3>
      <Rows label="History" rows={rows} />
    </section>
  );
}

function About({ device: { model, via, address, capabilities } }) {
  const { kelvin } = capabilities;
  const rows = {
    Model: model,
    'Connected by': via,
    Address: address?.replace(/^\w+:/, '').toUpperCase(),
    Whites: kelvin && `${kelvin.min.toLocaleString()} to ${kelvin.max.toLocaleString()} K`,
    Colour: writable(capabilities.color) && 'Yes',
  };
  return (
    <section>
      <h3 className="label">About</h3>
      <Rows
        label="About"
        rows={Object.entries(rows)
          .filter(([, value]) => value)
          .map(([label, value]) => [label, <span className="quiet">{label}</span>, value, 'value'])}
      />
    </section>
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
    <section>
      <h3 className="label">Details</h3>
      <NameField name={room.name} onSave={(name) => patch({ name })} />
      <Choice
        multiple
        wide
        label="In this room"
        data={devices}
        value={inside}
        onChange={(deviceIds) => {
          hold(deviceIds);
          patch({ deviceIds });
        }}
      />
    </section>
  );
}

/** The one panel: everything a light, sensor, room or `all` can do beyond its switch and brightness. */
export function LightSheet({ snap, target, onClose }) {
  const it = target && subject(snap, target);
  const sensor = it?.kind === 'sensor';
  const humidifier = it?.kind === 'humidifier';
  const room = it && snap.groups.find(({ id, deviceIds }) => id === it.id || deviceIds.includes(it.id));
  const watched = snap.devices.some((device) => isPresence(device) && room?.deviceIds.includes(device.id));
  const lit = snap.devices.some(
    (device) => room?.deviceIds.includes(device.id) && isLight(device) && isLit(device),
  );
  const gone = Boolean(target) && !it; // removed, here or by someone else
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  const controls = (part, name) => (
    <Controls
      key={part.id}
      target={part === it ? target : { device: part.id }}
      capabilities={part.capabilities}
      state={part.state}
      name={name}
    />
  );
  return (
    <Sheet beside opened={Boolean(it)} onClose={onClose} title={it?.name} subtitle={it?.about}>
      {it && (
        // Keyed: the panel can go from one light straight to the next, and nothing half-done goes along.
        <div key={it.id} className="panel-body sheet">
          {!it.reachable && target.device && (
            <InlineNotification
              kind="warning"
              lowContrast
              hideCloseButton
              title="Not answering"
              subtitle={it.trouble ?? undefined}
            />
          )}
          {sensor && <SensorLive sensor={it} offAfterMs={lit && room.presence?.offAfterMs} />}
          {it.reachable && humidifier && (
            <>
              <section>
                <OnOff on={it.state.on === true} onSend={(on) => act({ ...target, set: { on } })} />
              </section>
              <HumidifierControls target={target} state={it.state} />
            </>
          )}
          {it.reachable &&
            !humidifier &&
            Object.keys(it.capabilities).some((key) => writable(it.capabilities[key])) &&
            controls(it, sensor ? 'Night light' : undefined)}
          {it.reachable &&
            it.parts?.map((part) => controls(part, titled(part.name.replace(`${it.name} `, ''))))}
          {(isPresence(it) || target.group) && room && watched && (
            <section>
              <h3 className="label">When someone comes in</h3>
              <Presence key={room.id} room={room} />
            </section>
          )}
          {target.group && room && <RoomSettings snap={snap} room={room} />}
          {target.device && (
            <>
              <section>
                <h3 className="label">Details</h3>
                <NameField name={it.name} onSave={(name) => call('PATCH', `/devices/${it.id}`, { name })} />
                <Where snap={snap} device={it} />
              </section>
              <History device={it} />
              <About device={it} />
              {/* A humidifier comes back with the next word from Dreo: it leaves by leaving the Dreo account. */}
              {!humidifier && (
                <section>
                  <Confirm onConfirm={() => call('DELETE', `/devices/${it.id}`)}>
                    Remove this {sensor ? 'sensor' : 'light'}
                  </Confirm>
                </section>
              )}
            </>
          )}
          {target.group && room && (
            <section>
              <Confirm onConfirm={() => call('DELETE', `/groups/${room.id}`)}>Delete this room</Confirm>
            </section>
          )}
        </div>
      )}
    </Sheet>
  );
}
