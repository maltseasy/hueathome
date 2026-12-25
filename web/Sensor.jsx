import {
  ContentSwitcher,
  StructuredListBody,
  StructuredListCell,
  StructuredListRow,
  StructuredListWrapper,
  Switch,
  TextInput,
  Toggle,
} from '@carbon/react';
import { lazy, Suspense, useEffect, useId, useState } from 'react';
import { byDoor, call, clock, duration, isButton, isDoor, isKnob, isPresence, sees } from './api.js';
import { Choice, useHeld } from './controls.jsx';
import './sheet.scss';

// The chart library is as big as the rest of the page: it and its styles load when a sensor's panel first opens.
const ComboChart = lazy(() =>
  Promise.all([import('@carbon/charts-react'), import('@carbon/charts-react/styles.css')]).then(
    ([charts]) => ({ default: charts.ComboChart }),
  ),
);

const HOUR = 3_600_000;
const minutes = (ms) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

/** The time now, again every `ms` while `on`. */
export function useNow(on, ms = 1000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [on, ms]);
  return now;
}

/** Short names for the readings a sensor here has; any other keeps the name its driver gives it. */
const SHORT = { illuminance: 'Light', total_volatile_organic_compounds: 'Air (VOCs)' };
/** A reading's name with its unit, for a chart: "Light (lx)". */
const named = (key, label, unit) => [SHORT[key] ?? label, unit && `(${unit})`].filter(Boolean).join(' ');

/** What a sensor measures besides presence, in words: its light level and whatever else it reports. */
export function readings({ capabilities }, state) {
  return Object.entries(capabilities)
    .filter(
      ([key, { type, access }]) => type === 'number' && access === 'r' && typeof state[key] === 'number',
    )
    .map(([key, { label, unit }]) => ({
      key,
      label: SHORT[key] ?? label,
      value: `${Math.round(state[key]).toLocaleString()}${unit === '%' ? '%' : unit ? ` ${unit}` : ''}`,
    }));
}

/**
 * The reading a sensor is charted by, and named by when it sees no one: its light, its CO₂, how warm or how
 * damp it is, or its first (a thermometer may list its battery first).
 */
const MAIN = ['illuminance', 'co2', 'temperature', 'humidity'];
export function mainKey({ capabilities }) {
  const keys = Object.keys(capabilities).filter(
    (key) => capabilities[key].type === 'number' && capabilities[key].access === 'r',
  );
  return MAIN.find((key) => keys.includes(key)) ?? keys[0];
}

/** What a sensor says first: whether it sees someone, or else its main reading ("CO₂ 520 ppm"). A button
 *  says its battery, and until it has told that, what it is. */
export function headline(sensor) {
  const main = readings(sensor, sensor.state).find(({ key }) => key === mainKey(sensor));
  if (isButton(sensor) && sensor.reachable && !main) return isKnob(sensor) ? 'Knob' : 'Button';
  return isPresence(sensor) || !sensor.reachable || !main ? sees(sensor) : `${main.label} ${main.value}`;
}

/** Whether the time of day is between two "HH:MM" times, also across midnight. Without both it always is. */
const within = (from, to, at = new Date().toTimeString().slice(0, 5)) =>
  !from || !to || (from <= to ? from <= at && at < to : at >= from || at < to);

/**
 * What a sensor says, and where someone coming switched nothing on because it is light enough, that too:
 * "Someone there · too light to switch on (80 lx)". The server's own conditions (`sensed` in
 * src/automations.js). `off`: its room's rule, given only while a light in it answers and none is on.
 */
export function says(sensor, off) {
  const { occupied, illuminance } = sensor.state;
  const bright =
    sensor.reachable &&
    occupied === true &&
    off?.on &&
    within(off.from, off.to) &&
    typeof illuminance === 'number' &&
    illuminance >= off.darkBelowLx;
  if (!bright) return headline(sensor);
  return `${headline(sensor)} · too light to switch on (${Math.round(illuminance).toLocaleString()} lx)`;
}

/** The readings listed under what a sensor says first: all, less the one it leads with. */
export const listed = (sensor) =>
  readings(sensor, sensor.state).filter(({ key }) => isPresence(sensor) || key !== mainKey(sensor));

/** What a sensor sees and, while its room counts down to switching its lights off, how long is left: to the
 *  server's own time, `offAt`. `offAfterMs`: the room's wait, given only while a light in it is on;
 *  `off`: its rule, given only while the room is off (`says`). */
export function Seen({ sensor, offAfterMs, off }) {
  const { reachable, state, offAt } = sensor;
  // A wait of none is a wait too: one changed to it while the room counts down lets that count run out.
  const counts = typeof offAfterMs === 'number' && reachable && state.occupied === false && offAt;
  const at = counts ? Date.parse(offAt) : null;
  const left = at - useNow(at !== null);
  return (
    <>
      {says(sensor, off)}
      {at !== null && left > 0 && ` · off in ${minutes(left)}`}
    </>
  );
}

/** What the sensor said over the last hour, from the server, then as it changes here. */
function useHistory({ id, reachable, state }) {
  const [list, setList] = useState([]);
  const now = JSON.stringify({ reachable, state });
  useEffect(() => {
    call('GET', `/devices/${id}/hour`).then((answer) => answer && setList(answer.hour));
  }, [id]);
  useEffect(() => {
    setList((old) => {
      const last = old.at(-1);
      if (last && JSON.stringify({ reachable: last.reachable, state: last.state }) === now) return old;
      return [...old, { at: new Date().toISOString(), ...JSON.parse(now) }];
    });
  }, [now]);
  return list;
}

/** The last hour: who was there (or when a door stood open) as a band, and the sensor's main reading as a
 *  line on its own axis. */
function Hour({ sensor, list, now }) {
  const start = now - HOUR;
  const key = mainKey(sensor);
  const { label, unit } = sensor.capabilities[key] ?? {};
  const reading = key && named(key, label, unit);
  const presence = isPresence(sensor);
  const SOMEONE = isDoor(sensor) ? 'Open' : 'Someone there';
  const points = list.map(({ at, reachable, state }) => ({
    t: Math.max(Date.parse(at), start),
    someone: reachable && state.occupied ? 1 : 0,
    value: reachable ? (state[key] ?? null) : null,
  }));
  if (points.length > 0) points.push({ ...points.at(-1), t: now });
  const data = points.flatMap(({ t, someone, value }) => [
    ...(presence ? [{ group: SOMEONE, date: new Date(t), someone }] : []),
    ...(key && value !== null ? [{ group: reading, date: new Date(t), reading: value }] : []),
  ]);
  // Who was there is the main axis (Carbon's area takes its values from it), from none to someone, not drawn;
  // the reading has the axis at the right.
  const band = { mapsTo: 'someone', main: true, domain: [0, 1], visible: false };
  const line = { mapsTo: 'reading', ticks: { number: 3 } };
  const options = {
    theme: 'g100',
    height: '160px',
    animations: false,
    toolbar: { enabled: false },
    tooltip: { enabled: false },
    legend: { clickable: false },
    points: { enabled: false },
    curve: 'curveStepAfter',
    grid: { x: { enabled: false } },
    timeScale: { addSpaceOnEdges: 0 },
    axes: {
      bottom: {
        mapsTo: 'date',
        scaleType: 'time',
        domain: [new Date(start), new Date(now)],
        ticks: {
          values: [3, 2, 1, 0].map((quarters) => new Date(now - (quarters * HOUR) / 4)),
          formatter: (tick) => clock(tick),
          rotation: 'never',
        },
      },
      ...(presence
        ? { left: band, ...(key && { right: { ...line, correspondingDatasets: [reading] } }) }
        : { left: { ...line, main: true } }),
    },
    comboChartTypes: [
      ...(presence ? [{ type: 'area', correspondingDatasets: [SOMEONE] }] : []),
      ...(key ? [{ type: 'line', correspondingDatasets: [reading] }] : []),
    ],
  };
  return <ComboChart data={data} options={options} />;
}

/** Each change it reported, newest first, saying only what changed. A sensor that sees people lists their
 *  comings and goings and its own silences, with what it read then: its readings change every half minute,
 *  and would bury those. One that only measures lists a reading when what is written of it changes. */
function Feed({ sensor, list }) {
  const written = (state) =>
    new Map(readings(sensor, state).map(({ key, label, value }) => [key, `${label} ${value}`]));
  const said = (before, { at, reachable, state }) => {
    if (!reachable) return before?.reachable !== false && { at, words: 'Unreachable', big: true };
    const was = before?.reachable ? before.state : {};
    const big = was.occupied !== state.occupied;
    if (isPresence(sensor) && !big) return false;
    const old = written(was);
    const words = big ? [sees({ reachable, state, capabilities: sensor.capabilities })] : [];
    for (const [key, now] of written(state)) if (old.get(key) !== now) words.push(now);
    return words.length > 0 && { at, words: words.join(' · '), big };
  };
  const rows = list.map((entry, i) => said(list[i - 1], entry)).filter(Boolean);
  return (
    // A box of its own that scrolls, and so takes a keyboard's focus.
    <div className="reported" tabIndex={0} role="region" aria-label="What it reported">
      <StructuredListWrapper isCondensed isFlush aria-label="What it reported">
        <StructuredListBody>
          {rows.reverse().map(({ at, words, big }, i) => (
            <StructuredListRow key={i}>
              <StructuredListCell noWrap className="num quiet">
                {clock(at, true)}
              </StructuredListCell>
              <StructuredListCell className={big ? 'big' : undefined}>{words}</StructuredListCell>
            </StructuredListRow>
          ))}
        </StructuredListBody>
      </StructuredListWrapper>
    </div>
  );
}

/** A sensor's panel: what it sees now and since when, what it measures and its last hour; then `children`,
 *  what can be set here; then its reports. */
export function SensorLive({ sensor, offAfterMs, off, children }) {
  const list = useHistory(sensor);
  const now = useNow(true, 10_000);
  const measured = sensor.reachable ? listed(sensor) : [];
  return (
    <>
      <section className="now">
        <div>
          <p className="seen">
            <Seen sensor={sensor} offAfterMs={offAfterMs} off={off} />
          </p>
          {sensor.reachable && sensor.since && <p className="helper">Since {clock(sensor.since)}</p>}
        </div>
        {measured.length > 0 && (
          <dl className="readings">
            {measured.map(({ key, label, value }) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd className="num">{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>
      <section>
        <h3 className="label">Last hour</h3>
        <div className="hour">
          <Suspense fallback={null}>
            <Hour sensor={sensor} list={list} now={now} />
          </Suspense>
        </div>
      </section>
      {children}
      <section>
        <h3 className="label">What it reported</h3>
        <Feed sensor={sensor} list={list} />
      </section>
    </>
  );
}

const AFTER = [null, 0, 10, 30, 60, 120, 300, 600, 900, 1800, 3600].map((seconds) => ({
  value: String(seconds && seconds * 1000),
  label: seconds ? duration(seconds * 1000) : seconds === 0 ? 'At once' : 'Never',
}));

/** How dark the room must be to switch it on: the sensor's light under so many lux, or whatever it is. */
const DARK = [
  { value: 'any', label: 'Any brightness' },
  { value: '50', label: 'Dim (under 50 lx)' },
  { value: '10', label: 'Dark (under 10 lx)' },
];

/** What a room does when its sensor sees someone come, and no one for a while, in a line; with `door`, one
 *  that only doors watch, when its door opens and closes. */
export function presenceText({ on, from, to, offAfterMs, darkBelowLx } = {}, door) {
  const hours = from && to ? ` between ${clock(from)} and ${clock(to)}` : '';
  const dark = darkBelowLx ? ` and it is under ${darkBelowLx} lx` : '';
  const wait = offAfterMs ? duration(offAfterMs) : null;
  const it = on ? 'it' : 'the door';
  const after = door
    ? wait
      ? `${wait} after ${it} closes`
      : `as ${it} closes`
    : wait
      ? `after ${wait} with no one`
      : 'once no one is there';
  const does = [
    on && `On when ${door ? 'the door opens' : 'someone comes in'}${hours}${dark}`,
    typeof offAfterMs === 'number' && `${on ? 'off' : 'Off'} ${after}`,
  ].filter(Boolean);
  if (does.length > 0) return does.join(', ');
  return door ? 'Does nothing when the door opens or closes' : 'Does nothing when someone comes or goes';
}

/** A room's presence rule, every choice in view: on when someone comes (at any hour or between two times,
 *  and, where its sensor in `devices` says how light it is, only in the dark), and off after no one for a
 *  while. Where only doors watch the room, the same in a door's words. */
export function Presence({ room, devices }) {
  const id = useId();
  const door = byDoor(room, devices);
  const lux = devices.some(
    (each) => room.deviceIds.includes(each.id) && isPresence(each) && each.capabilities.illuminance,
  );
  // Held: a second change starts from the first, also before the server has answered.
  const [rule, hold, sent] = useHeld({
    on: false,
    from: null,
    to: null,
    offAfterMs: null,
    ...room.presence,
  });
  const save = (change) => {
    const presence = { ...rule, ...change };
    hold(presence);
    sent(call('PATCH', `/groups/${room.id}`, { presence }));
  };
  const hours = Boolean(rule.from && rule.to);
  // Saved when the field is left: a time is typed, or wheeled, one part at a time.
  const leave = (key) => (event) => {
    const typed = event.currentTarget.value;
    if (typed && typed !== rule[key]) save({ [key]: typed });
  };
  const time = (key, label) => (
    <TextInput
      key={key + rule[key]}
      id={`${id}-${key}`}
      type="time"
      labelText={label}
      defaultValue={rule[key]}
      onBlur={leave(key)}
    />
  );
  return (
    <div className="presence">
      <Toggle
        id={id}
        size="md"
        labelText={door ? 'Switch on when the door opens' : 'Switch on when someone comes in'}
        labelA="Off"
        labelB="On"
        toggled={rule.on}
        onToggle={(on) => save({ on })}
      />
      {rule.on && (
        <ContentSwitcher
          size="lg"
          aria-label="When it switches on"
          selectedIndex={hours ? 1 : 0}
          onChange={({ index }) =>
            save(index === 0 ? { from: null, to: null } : { from: '07:00', to: '23:00' })
          }
        >
          <Switch name="any" text="At any hour" />
          <Switch name="between" text="Between two times" />
        </ContentSwitcher>
      )}
      {rule.on && hours && (
        <div className="times">
          {time('from', 'From')}
          {time('to', 'Until')}
        </div>
      )}
      {rule.on && lux && (
        <Choice
          wide
          label="When the room is"
          data={DARK}
          value={String(rule.darkBelowLx ?? 'any')}
          // Any brightness is `null`, which takes the limit away: a rule sent without the key keeps it.
          onChange={(value) => save({ darkBelowLx: value === 'any' ? null : Number(value) })}
        />
      )}
      <Choice
        label={door ? 'Switch off after the door closes' : 'Switch off after no one for'}
        data={AFTER}
        value={String(rule.offAfterMs)}
        onChange={(value) => save({ offAfterMs: value === 'null' ? null : Number(value) })}
      />
    </div>
  );
}
