import { ArrowLeft } from '@carbon/icons-react';
import {
  Accordion,
  AccordionItem,
  Button,
  ContentSwitcher,
  InlineNotification,
  RadioTile,
  StructuredListBody,
  StructuredListCell,
  StructuredListRow,
  StructuredListWrapper,
  Switch,
  Tab,
  TabList,
  TabPanel,
  TabPanels,
  Tabs,
  TileGroup,
  Toggle,
} from '@carbon/react';
import { useMove } from '@mantine/hooks';
import chroma from 'chroma-js';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  act,
  alsoDeletes,
  average,
  byName,
  call,
  clock,
  count,
  duration,
  isButton,
  isLight,
  isLit,
  isPresence,
  offTimers,
  setter,
  timedIds,
} from './api.js';
import { Presses } from './Automations.jsx';
import { Choice, Confirm, Level, Sheet, useHeld, useThrottledSend, useTop } from './controls.jsx';
import { HumidifierControls, MODES } from './Humidifier.jsx';
import { cx, tint } from './look.jsx';
import { SceneBody, Scenes } from './Scenes.jsx';
import { headline, Presence, SensorLive } from './Sensor.jsx';
import './sheet.scss';
import { Tiles } from './Tile.jsx';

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
/** How long "Switch off in" offers. */
const OFF_IN = [15, 30, 60, 120].map((minutes) => ({
  value: String(minutes * 60_000),
  label: duration(minutes * 60_000),
}));
const writable = (capability) => Boolean(capability) && capability.access !== 'r';
const titled = (word) => word[0].toUpperCase() + word.slice(1).replaceAll('_', ' ');
const same = (one, other) => one.toLowerCase() === other.toLowerCase();
/** A lamp's part by its own name, without the lamp's in front. */
/** What a lamp's part is called beside its lamp: its name without the words it shares with the lamp's other
 *  parts ("Floor lamp ring" is "Ring"). A part keeps the name its lamp had when it was first seen, so the
 *  name the lamp has now may not be in it. */
export function partName(lamp, part) {
  const names = lamp.parts.map((each) => each.name.split(' '));
  const sharing = (n) => names.every((words) => words.length > n + 1 && words[n] === names[0][n]);
  let shared = 0;
  while (names.length > 1 && sharing(shared)) shared += 1;
  const own = shared ? part.name.split(' ').slice(shared).join(' ') : part.name.replace(`${lamp.name} `, '');
  return titled(own);
}

/** What the panel is about: a device with its parts, or a group with what its lights can do together. */
function subject(snap, target) {
  if (target.scene) {
    // A scene, or one that is still to be made for a room: the scene builder.
    const scene = snap.scenes.find((each) => each.id === target.scene);
    const group = scene?.group ?? target.group;
    const room = group === 'all' ? 'Whole home' : snap.groups.find((each) => each.id === group)?.name;
    const made = scene ?? (target.scene === 'new' && {});
    const id = `scene-${scene?.id ?? group}`;
    return made && room && { id, name: scene?.name ?? 'New scene', about: room, scene, group };
  }
  if (target.device) {
    const device = snap.devices.find((each) => each.id === target.device);
    const { name: via, status, message } = snap.integrations.find((e) => e.id === device?.integration) ?? {};
    const parts = snap.devices.filter((part) => part.parent === device?.id);
    // `trouble`: why nothing of its connection answers, when that is so.
    const trouble = status !== 'ok' && message;
    return device && { ...device, parts, via, trouble, about: device.model ?? via };
  }
  const lights = snap.devices.filter(isLight);
  const all = {
    id: 'all',
    name: 'Whole home',
    deviceIds: lights
      .filter((device) => !device.parent && device.kind === 'light')
      .map((device) => device.id),
  };
  const group = target.group === 'all' ? all : snap.groups.find((each) => each.id === target.group);
  if (!group) return null;
  const inside = lights.filter((device) => group.deviceIds.includes(device.id));
  const mine = inside.filter((device) => device.reachable);
  const capabilities = {};
  for (const [key, capability] of mine.flatMap((device) => Object.entries(device.capabilities))) {
    const seen = capabilities[key];
    if (!writable(seen)) capabilities[key] = capability;
    // A number spans the widest range any light has: the server sends each light the nearest it can take.
    else if (capability.type === 'number' && writable(capability))
      capabilities[key] = {
        ...seen,
        min: Math.min(seen.min, capability.min),
        max: Math.max(seen.max, capability.max),
      };
  }
  const lit = mine.filter(isLit);
  const shown = lit[0] ?? mine[0];
  const running = lit.find(({ state }) => state.effect && state.effect !== 'none');
  const state = {
    ...shown?.state,
    on: lit.length > 0,
    // A room's brightness is its lit lights' average, as its tile shows it.
    brightness: lit.length > 0 ? average(lit) : shown?.state.brightness,
    effect: running?.state.effect ?? 'none',
  };
  return { ...group, capabilities, about: count(inside), state, reachable: mine.length > 0 };
}

/** Its power, as Carbon's toggle: it shows what the finger set until the server says so too. */
function OnOff({ on, onSend }) {
  const id = useId();
  const [shown, hold, sent] = useHeld(on);
  const flip = (next) => {
    hold(next);
    sent(onSend(next));
  };
  return (
    <Toggle id={id} size="md" labelText="Power" labelA="Off" labelB="On" toggled={shown} onToggle={flip} />
  );
}

/** Colour as swatches and a field to put a finger in: hue across, pale at the bottom, vivid at the top.
 *  How bright a light is has its own slider, so there are no dark colours here. */
export function Colour({ value, onPick }) {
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

/** The effects a light can run: rarely used, so put away under a heading that says which one runs. */
function Effect({ capabilities, state, set }) {
  const [effect, hold, sent] = useHeld(state.effect ?? 'none');
  if (!writable(capabilities.effect)) return null;
  return (
    <Accordion className="effects">
      <AccordionItem title={`Effect · ${titled(effect)}`}>
        <Choice
          wide
          aria-label="Effect"
          data={capabilities.effect.values.map((value) => ({ value, label: titled(value) }))}
          value={effect}
          onChange={(next) => {
            hold(next);
            sent(set({ effect: next }));
          }}
        />
      </AccordionItem>
    </Accordion>
  );
}

/**
 * A control for each thing the target can do. A change to something that is off switches it on too. With
 * a `name` it is one part of something bigger: its own section, its controls only while it is on. `noEffect`
 * leaves the effects out, where the panel has them further down. Given a `set` of its own it sends nothing
 * itself: the scene builder sets a light's look with it, and puts its own switch (`lead`) where power is.
 */
/** Whites for a purpose, one tap each, by the names Hue gives them: a white and how bright. */
const PRESETS = [
  ['Daylight', 6500, 100],
  ['Cool bright', 4000, 100],
  ['Bright', 2700, 100],
  ['Concentrate', 4300, 100],
  ['Read', 2900, 100],
  ['Relax', 2200, 56],
  ['Dimmed', 2700, 30],
  ['Nightlight', 2000, 1],
];

/** The presets in one row, each in the colour of the light it sets, with the one the light shows now marked:
 *  its brightness, and the white nearest it can show. */
function Presets({ capabilities, state, set, onSet }) {
  const group = useId();
  const { min, max } = capabilities.kelvin;
  const shows = ([, kelvin, brightness]) =>
    state.brightness === brightness && Math.abs(state.kelvin - Math.min(max, Math.max(min, kelvin))) <= 60;
  const [shown, hold, sent] = useHeld(PRESETS.find(shows)?.[0]);
  const choose = (name) => {
    const [, kelvin, brightness] = PRESETS.find(([each]) => each === name);
    hold(name);
    onSet();
    sent(set({ kelvin, brightness }));
  };
  return (
    <div className="choice presets">
      {/* Never undefined: Carbon would keep the last one marked, and a second tap on it would send nothing. */}
      <TileGroup legend="Preset" name={group} valueSelected={shown ?? ''} onChange={choose}>
        {PRESETS.map(([each, kelvin, brightness]) => (
          <div key={each} className="preset" style={tint(kelvin, brightness)}>
            <RadioTile id={`${group}-${each}`} value={each}>
              {each}
            </RadioTile>
          </div>
        ))}
      </TileGroup>
    </div>
  );
}

export function Controls({ target, capabilities, state, name, noEffect, children, set: given, lead }) {
  const set = given ?? setter(target, state.on);
  const colourful = writable(capabilities.color);
  const [mode, setMode] = useState(state.kelvin || !colourful ? 'White' : 'Colour');
  const [color, holdColor, sentColor] = useHeld(state.color ?? '#ffffff');
  const sendColor = useThrottledSend((next) => sentColor(set({ color: next })), 250);
  const ringed = writable(capabilities.segments);
  const [chosen, choose] = useState([]); // the segments a colour goes to; none, all of it
  const [segments, holdSegments, sentSegments] = useHeld(
    state.segments ?? Array(capabilities.segments?.count ?? 0).fill(state.color ?? '#ffffff'),
  );
  const sendSegments = useThrottledSend((next) => {
    const request = set({ segments: next });
    sentSegments(request);
    sentColor(request);
  }, 250);
  const pick = (next) => {
    holdColor(next);
    if (!ringed || chosen.length === 0) return sendColor(next);
    const painted = segments.map((hex, n) => (chosen.includes(n) ? next : hex));
    holdSegments(painted);
    sendSegments(painted);
  };
  return (
    <section>
      {name && <h3 className="label">{name}</h3>}
      {lead ?? <OnOff on={state.on === true} onSend={(on) => set({ on })} />}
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
          {children}
          {writable(capabilities.kelvin) && (
            <Presets capabilities={capabilities} state={state} set={set} onSet={() => setMode('White')} />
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
          {!noEffect && <Effect capabilities={capabilities} state={state} set={set} />}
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

/** Switches what the panel is about off after a while: a timer of the server's, which Automations lists too.
 *  A new choice replaces the timer there is. */
function SwitchOff({ snap, target, name }) {
  const [asked, hold, sent] = useHeld(''); // the choice whose timer is on its way
  const timers = offTimers(snap.automations, ...timedIds(snap, target));
  const [next, ...more] = timers;
  const cancel = (timer) => call('DELETE', `/automations/${timer.id}`);
  const section = useRef(null);
  const heading = useRef(null);
  // The section goes when what it switches off does (its timer rang, say): the keyboard, if it was in here,
  // goes to the panel's first control, its power, not nowhere.
  useLayoutEffect(() => {
    const node = section.current;
    return () => {
      if (node.contains(document.activeElement)) node.parentElement.querySelector('button, input')?.focus();
    };
  }, []);
  const start = (inMs) => {
    if (asked) return;
    hold(inMs);
    const timer = {
      name: `${name} off`.slice(0, 32),
      when: { inMs: Number(inMs) },
      actions: [{ ...target, set: { on: false } }],
    };
    const made = next ? call('PATCH', `/automations/${next.id}`, timer) : call('POST', '/automations', timer);
    sent(Promise.all([made, ...more.map(cancel)]));
  };
  return (
    <section ref={section}>
      <h3 className="label" aria-live="polite" ref={heading} tabIndex={-1}>
        {next ? `Switches off at ${clock(next.when.at)}` : 'Switch off in'}
      </h3>
      <Choice wide data={OFF_IN} value={asked} onChange={start} aria-label="Switch off in" />
      {/* Under the choices, which then stay where the finger is. */}
      {next && (
        <div>
          <Button
            kind="tertiary"
            size="md"
            onClick={() => {
              heading.current.focus({ preventScroll: true }); // the button is about to go
              timers.forEach(cancel);
            }}
          >
            Cancel timer
          </Button>
        </div>
      )}
    </section>
  );
}

/** The room a light is in, or a sensor watches: every room is in view, one tap moves it. */
function Where({ snap, device }) {
  const rooms = snap.groups.map((group) => ({ value: group.id, label: group.name }));
  const now = snap.groups.find((group) => group.deviceIds.includes(device.id));
  const without = (group) => group.deviceIds.filter((id) => id !== device.id);
  const [chosen, hold, sent] = useHeld(now?.id ?? 'none');
  const move = (id) => {
    hold(id);
    const to = snap.groups.find((group) => group.id === id);
    if (to) return sent(call('PATCH', `/groups/${id}`, { deviceIds: [...to.deviceIds, device.id] }));
    sent(now && call('PATCH', `/groups/${now.id}`, { deviceIds: without(now) }));
  };
  return (
    <Choice
      label={isPresence(device) ? 'Room it watches' : 'Room'}
      data={[...rooms, { value: 'none', label: 'None' }]}
      value={chosen}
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

/** A step's words may begin with any of what it set ("colour", "mist 2"): a line starts with a capital. */
const sentence = (words) => words[0].toUpperCase() + words.slice(1);

/** What happened in one entry of the history, and who did it. */
export function told({ what, by, set, error }, capabilities) {
  if (what === 'away') return 'Stopped answering';
  if (what === 'back') return 'Answering again';
  if (what !== 'changed') return sentence(`${said(set)} ${WHO[by] ?? `by ${by}`}${error ? ': failed' : ''}`);
  // What only the device itself can say (someone there, an empty tank) nobody changed elsewhere.
  const own = Object.keys(set ?? {}).every((key) => capabilities[key]?.access === 'r');
  return sentence(own ? said(set) : `${said(set)}, changed elsewhere`);
}

/** When that was: the time, after "Yesterday" or the date for an earlier day. */
export function when(at, yesterday = 'Yesterday') {
  const date = new Date(at);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5);
  if (days === 0) return clock(date);
  if (days === 1) return `${yesterday} ${clock(date)}`;
  return `${date.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${clock(date)}`;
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

/** What happened to a device lately, a lamp's parts included, the latest first: the server's history. */
function usePast(device) {
  const [past, setPast] = useState([]);
  const id = device?.id;
  const now = JSON.stringify([device?.state, device?.reachable, device?.parts.map((part) => part.state)]);
  useEffect(() => {
    if (!id) return undefined;
    const ask = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/v1/history?device=${id}`, { signal: ask.signal })
        .then((res) => res.json())
        .then((json) => setPast(json.history ?? []))
        .catch(() => {});
    }, 600); // after a drag has settled
    return () => (clearTimeout(timer), ask.abort());
  }, [id, now]);
  return past;
}

/** That a device does not answer: since when, as its history has it, and the one thing to look at. */
function Silent({ device, past }) {
  const last = past.find(
    (entry) => entry.device === device.id && (entry.what === 'away' || entry.what === 'back'),
  );
  const wired = device.integration === 'hue' || device.integration === 'zigbee';
  const check = wired ? 'Check its wall switch is on.' : 'Check it has power and is on the Wi-Fi.';
  const words = [
    last?.what === 'away' && `Since ${when(last.at, 'yesterday')}.`,
    device.trouble || (device.kind !== 'sensor' && check),
  ];
  return (
    <InlineNotification
      kind="warning"
      lowContrast
      hideCloseButton
      title="Unreachable"
      subtitle={words.filter(Boolean).join(' ')}
    />
  );
}

/** The latest of that history, and who did each thing. */
function History({ device, past }) {
  if (past.length === 0) return null;
  const rows = past.slice(0, 8).map((entry, n) => {
    const part = device.parts.find((each) => each.id === entry.device);
    return [
      `${entry.at}-${n}`,
      <>
        {entry.set?.color && !entry.set.kelvin && (
          <span className="dot" style={{ '--swatch': entry.set.color }} />
        )}
        {part && `${partName(device, part)}: `}
        {told(entry, (part ?? device).capabilities)}
      </>,
      when(entry.at),
      'num quiet when',
    ];
  });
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
  const roomOf = (groups, id) => groups.find((group) => group.deviceIds.includes(id));
  // In this room, then in none, then elsewhere: as it was on opening, so that nothing moves under a finger.
  const [before] = useState(snap.groups);
  const rank = ({ id }) => {
    const home = roomOf(before, id);
    if (!home) return 1;
    return home.id === room.id ? 0 : 2;
  };
  const devices = snap.devices
    .filter((device) => !device.parent)
    .sort((a, b) => rank(a) - rank(b) || byName(a, b))
    .map((device) => {
      const other = roomOf(snap.groups, device.id);
      const elsewhere = other && other.id !== room.id;
      return { value: device.id, label: elsewhere ? `${device.name} · ${other.name}` : device.name };
    });
  const patch = (change) => call('PATCH', `/groups/${room.id}`, change);
  const [inside, hold, sent] = useHeld(room.deviceIds);
  return (
    <section>
      <Choice
        multiple
        wide
        label="In this room"
        data={devices}
        value={inside}
        onChange={(deviceIds) => {
          hold(deviceIds);
          sent(patch({ deviceIds }));
        }}
      />
    </section>
  );
}

/** Everything about what the panel shows, section by section. */
function Body({ snap, target, it, open }) {
  const past = usePast(target.device ? it : null);
  const sensor = it.kind === 'sensor';
  const button = sensor && isButton(it);
  const humidifier = it.kind === 'humidifier';
  const room = snap.groups.find(({ id, deviceIds }) => id === it.id || deviceIds.includes(it.id));
  const inside = snap.devices.filter((device) => room?.deviceIds.includes(device.id));
  const tops = inside.filter((device) => !device.parent);
  const here = inside.filter((device) => isLight(device) && device.reachable);
  const lit = here.some(isLit);
  const lamp = it.reachable && it.parts?.length > 0;
  const controls = (part, name, noEffect) => (
    <Controls
      key={part.id}
      target={part === it ? target : { device: part.id }}
      capabilities={part.capabilities}
      state={part.state}
      name={name}
      noEffect={noEffect}
    >
      {/* A room's scenes, and the whole home's: one tap each, before the whites and colours set by hand. */}
      {part === it && target.group && (
        <fieldset className="choice">
          <legend>Scenes</legend>
          <Scenes snap={snap} group={target.group} open={open} add />
        </fieldset>
      )}
    </Controls>
  );
  const own =
    it.reachable &&
    !humidifier &&
    Object.values(it.capabilities).some(writable) &&
    controls(it, sensor ? 'Night light' : undefined, !sensor);
  const presence = (isPresence(it) || target.group) && inside.some(isPresence) && (
    <section>
      <h3 className="label">When someone comes in</h3>
      <Presence key={room.id} room={room} devices={inside} />
    </section>
  );
  const top = useTop();
  // What is only looked up or set once is behind a tab of its own: where it is, what happened to it, what it
  // is, and taking it away. The whole home has none of that.
  const details = target.device ? (
    <>
      <section>
        <Where snap={snap} device={it} />
      </section>
      <History device={it} past={past} />
      <About device={it} />
      {/* A humidifier comes back with the next word from Dreo: it leaves by leaving the Dreo account. */}
      {!humidifier && (
        <section>
          <Confirm
            armedLabel={alsoDeletes(snap.automations, [it.id, ...it.parts.map((part) => part.id)])}
            onConfirm={() => call('DELETE', `/devices/${it.id}`)}
          >
            Remove this {button ? 'button' : sensor ? 'sensor' : 'light'}
          </Confirm>
        </section>
      )}
    </>
  ) : (
    target.group &&
    room && (
      <>
        <RoomSettings snap={snap} room={room} />
        <section>
          <Confirm
            armedLabel={alsoDeletes(snap.automations, [room.id])}
            onConfirm={() => call('DELETE', `/groups/${room.id}`)}
          >
            Delete room
          </Confirm>
        </section>
      </>
    )
  );
  // From a light back to its room, where the others are: over the tabs, whichever is shown.
  const back = target.device && tops.length > 1 && (
    <Button kind="ghost" size="sm" className="sheet-back" onClick={() => open({ group: room.id })}>
      <ArrowLeft size={16} />
      {room.name}
    </Button>
  );
  const main = (
    <>
      {!it.reachable && target.device && <Silent device={it} past={past} />}
      {button ? (
        // A button measures nothing to chart: it says its battery, and what each press of it runs.
        <>
          <section className="now">
            <p className="seen">{headline(it)}</p>
          </section>
          <section>
            <h3 className="label">When it is pressed</h3>
            <Presses snap={snap} button={it} />
          </section>
        </>
      ) : sensor ? (
        <SensorLive
          sensor={it}
          offAfterMs={lit && room.presence?.offAfterMs}
          off={here.length > 0 && !lit ? room.presence : undefined}
        >
          {presence}
          {own}
        </SensorLive>
      ) : (
        <>
          {it.reachable && humidifier && (
            <>
              <section>
                <OnOff on={it.state.on === true} onSend={(on) => act({ ...target, set: { on } })} />
              </section>
              <HumidifierControls target={target} state={it.state} />
            </>
          )}
          {own}
          {/* Under brightness and colour, not below a lamp's parts or the long list of effects. */}
          {it.reachable && it.state.on === true && !humidifier && (
            <SwitchOff snap={snap} target={target} name={it.name} />
          )}
          {lamp && it.parts.map((part) => controls(part, partName(it, part)))}
          {own && writable(it.capabilities.effect) && (
            <Effect capabilities={it.capabilities} state={it.state} set={setter(target, it.state.on)} />
          )}
          {target.group && room && (
            <section>
              <h3 className="label">In this room</h3>
              <Tiles devices={tops} presence={room.presence} automations={snap.automations} open={open} />
            </section>
          )}
          {presence}
        </>
      )}
    </>
  );
  if (!details)
    return (
      <div className="panel-body sheet" ref={top}>
        {back}
        {main}
      </div>
    );
  return (
    <div className="sheet-tabs" ref={top}>
      {back}
      {/* A room with nothing in it yet opens on Details, where it is filled: there is nothing to control. */}
      <Tabs defaultSelectedIndex={target.group && tops.length === 0 ? 1 : 0}>
        <TabList aria-label={it.name}>
          <Tab>{button ? 'Presses' : sensor ? 'Readings' : 'Controls'}</Tab>
          <Tab>Details</Tab>
        </TabList>
        <TabPanels>
          <TabPanel className="panel-body sheet">{main}</TabPanel>
          <TabPanel className="panel-body sheet">{details}</TabPanel>
        </TabPanels>
      </Tabs>
    </div>
  );
}

/** The one panel: everything a light, sensor, room or `all` can do beyond its switch and brightness. */
export function LightSheet({ snap, target, onClose, from, open }) {
  const it = target && subject(snap, target);
  // It closes when what it is about is removed, here or by someone else; a new room may still be on its way.
  const found = useRef(null);
  useEffect(() => {
    if (it) found.current = target;
    else if (target && found.current === target) onClose();
  }, [it, target, onClose]);
  // A light, a sensor, a humidifier and a room are renamed at the panel's title, at once. A scene's name is kept
  // here while it is in the builder, and saved with the rest of it; a new one has none yet.
  const [typed, type] = useState(null);
  useEffect(() => type(null), [it?.id]);
  const drafted = target?.scene ? (typed ?? it?.scene?.name ?? '') : null;
  const renamed = target?.device
    ? `/devices/${it?.id}`
    : target?.group && target.group !== 'all' && `/groups/${it?.id}`;
  const rename = it && !target.scene && renamed ? (name) => call('PATCH', renamed, { name }) : undefined;
  return (
    <Sheet
      beside
      from={from}
      opened={Boolean(it)}
      onClose={onClose}
      title={drafted || it?.name}
      unnamed={drafted === ''}
      subtitle={it?.about}
      onRename={target?.scene ? (name) => (type(name), true) : rename}
    >
      {/* Keyed: the panel can go from one light straight to the next, and nothing half-done goes along. */}
      {it && target.scene && (
        <SceneBody key={it.id} snap={snap} it={it} name={drafted} open={(next) => open(next, from.current)} />
      )}
      {it && !target.scene && (
        <Body key={it.id} snap={snap} target={target} it={it} open={(next) => open(next, from.current)} />
      )}
    </Sheet>
  );
}
