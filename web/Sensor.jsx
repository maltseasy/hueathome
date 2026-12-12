import { Group, ScrollArea, SegmentedControl, SimpleGrid, Switch, Text, TextInput } from '@mantine/core';
import { lazy, Suspense, useEffect, useState } from 'react';
import { call, duration, isPresence, sees } from './api.js';
import { Choice, useHeld } from './controls.jsx';

// The chart library is as big as the rest of the page: it loads when a sensor's panel first opens.
const CompositeChart = lazy(() =>
  import('@mantine/charts').then((charts) => ({ default: charts.CompositeChart })),
);

const HOUR = 3_600_000;
const time = (at, seconds) =>
  new Date(at).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
    ...(seconds && { second: '2-digit' }),
  });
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
function readings({ capabilities }, state) {
  return Object.entries(capabilities)
    .filter(
      ([key, { type, access }]) => type === 'number' && access === 'r' && typeof state[key] === 'number',
    )
    .map(([key, { label, unit }]) => ({
      key,
      label: SHORT[key] ?? label,
      value: `${Math.round(state[key])}${unit ? ` ${unit}` : ''}`,
    }));
}

/** The reading a sensor is charted by, and named by when it sees no one: its light, its CO₂, or its first. */
const MAIN = ['illuminance', 'co2'];
function mainKey({ capabilities }) {
  const keys = Object.keys(capabilities).filter(
    (key) => capabilities[key].type === 'number' && capabilities[key].access === 'r',
  );
  return MAIN.find((key) => keys.includes(key)) ?? keys[0];
}

/** What a sensor says first: whether it sees someone, or else its main reading ("CO₂ 520 ppm"). */
export function headline(sensor) {
  const main = readings(sensor, sensor.state).find(({ key }) => key === mainKey(sensor));
  return isPresence(sensor) || !sensor.reachable || !main ? sees(sensor) : `${main.label} ${main.value}`;
}

/** The readings listed under what a sensor says first: all, less the one it leads with. */
const listed = (sensor) =>
  readings(sensor, sensor.state).filter(({ key }) => isPresence(sensor) || key !== mainKey(sensor));

/** What a sensor sees and, while its room counts down to switching its lights off, how long is left.
 *  `offAfterMs`: the room's wait, given only while a light in it is on. */
export function Seen({ sensor, offAfterMs }) {
  const { reachable, state, since } = sensor;
  const at =
    reachable && state.occupied === false && since && offAfterMs ? Date.parse(since) + offAfterMs : null;
  const left = at - useNow(at !== null);
  return (
    <>
      {headline(sensor)}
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

/** The last hour: who was there as bands, and the sensor's main reading as a line. */
function Hour({ sensor, list, now }) {
  const start = now - HOUR;
  const key = mainKey(sensor);
  const { label, unit } = sensor.capabilities[key] ?? {};
  const points = list.map(({ at, reachable, state }) => ({
    t: Math.max(Date.parse(at), start),
    someone: reachable && state.occupied ? 1 : 0,
    value: reachable ? (state[key] ?? null) : null,
  }));
  if (points.length > 0) points.push({ ...points.at(-1), t: now });
  const ticks = [3, 2, 1, 0].map((quarters) => now - (quarters * HOUR) / 4);
  return (
    <CompositeChart
      h={150}
      data={points}
      dataKey="t"
      curveType="stepAfter"
      withDots={false}
      withTooltip={false}
      withLegend
      withRightYAxis
      gridAxis="none"
      tickLine="none"
      xAxisProps={{ type: 'number', domain: [start, now], ticks, tickFormatter: (t) => time(t) }}
      yAxisProps={{ domain: [0, 1], hide: true }}
      rightYAxisProps={{ width: 40 }}
      series={[
        ...(isPresence(sensor)
          ? [{ name: 'someone', label: 'Someone here', color: 'amber.4', type: 'area' }]
          : []),
        ...(key
          ? [
              {
                name: 'value',
                label: named(key, label, unit),
                color: 'gray.6',
                type: 'line',
                yAxisId: 'right',
              },
            ]
          : []),
      ]}
    />
  );
}

/** Each change it reported, newest first, saying only what changed. */
function Feed({ sensor, list }) {
  // Someone coming or going, or the sensor going quiet, stands out from its readings.
  const said = (before, { at, reachable, state }) => {
    if (!reachable) return before?.reachable !== false && { at, words: 'Not answering', big: true };
    const was = before?.reachable ? before.state : {};
    const big = was.occupied !== state.occupied;
    const words = big ? [sees({ reachable, state })] : [];
    for (const { key, label, value } of readings(sensor, state))
      if (was[key] !== state[key]) words.push(`${label} ${value}`);
    return words.length > 0 && { at, words: words.join(' · '), big };
  };
  const rows = list.map((entry, i) => said(list[i - 1], entry)).filter(Boolean);
  return (
    <ScrollArea.Autosize mah={220} scrollbars="y">
      {rows.reverse().map(({ at, words, big }, i) => (
        <Group key={i} gap="sm" wrap="nowrap" align="baseline">
          <Text size="sm" c="dimmed" miw={88} style={{ fontVariantNumeric: 'tabular-nums' }}>
            {time(at, true)}
          </Text>
          <Text size="sm" fw={big ? 650 : undefined}>
            {words}
          </Text>
        </Group>
      ))}
    </ScrollArea.Autosize>
  );
}

/** A sensor's panel: what it sees now and since when, what it measures, its last hour, and its reports. */
export function SensorLive({ sensor, offAfterMs }) {
  const list = useHistory(sensor);
  const now = useNow(true, 10_000);
  return (
    <>
      <div className="block text">
        <Text fw={650} fz="lg">
          <Seen sensor={sensor} offAfterMs={offAfterMs} />
        </Text>
        {sensor.reachable && sensor.since && (
          <Text size="sm" c="dimmed">
            Since {time(sensor.since)}
          </Text>
        )}
        {sensor.reachable && (
          <SimpleGrid cols={2} mt="sm" spacing="sm">
            {listed(sensor).map(({ key, label, value }) => (
              <div key={key}>
                <Text size="xs" c="dimmed">
                  {label}
                </Text>
                <Text fw={650}>{value}</Text>
              </div>
            ))}
          </SimpleGrid>
        )}
      </div>
      <div className="block text">
        <Text fw={650} mb="xs">
          Last hour
        </Text>
        <Suspense fallback={<div style={{ height: 150 }} />}>
          <Hour sensor={sensor} list={list} now={now} />
        </Suspense>
      </div>
      <div className="block text">
        <Text fw={650} mb="xs">
          What it reported
        </Text>
        <Feed sensor={sensor} list={list} />
      </div>
    </>
  );
}

const AFTER = [null, 10, 30, 60, 120, 300, 600, 900, 1800, 3600].map((seconds) => ({
  value: String(seconds && seconds * 1000),
  label: seconds ? duration(seconds * 1000) : 'Never',
}));

/** What a room does when its sensor sees someone come, and no one for a while, in a line. */
export function presenceText({ on, from, to, offAfterMs } = {}) {
  const does = [
    on && `On when someone comes in${from && to ? ` between ${from} and ${to}` : ''}`,
    offAfterMs && `${on ? 'off' : 'Off'} after ${duration(offAfterMs)} with no one`,
  ].filter(Boolean);
  return does.join(', ') || 'Does nothing when someone comes or goes';
}

/** A room's presence rule, every choice in view: on when someone comes (at any hour or between two times),
 *  and off after no one for a while. */
export function Presence({ room }) {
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
      <Switch
        size="md"
        labelPosition="left"
        label="Switch on when someone comes in"
        checked={rule.on}
        onChange={(event) => save({ on: event.currentTarget.checked })}
        styles={{ body: { justifyContent: 'space-between' }, label: { fontWeight: 600, paddingLeft: 0 } }}
      />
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
        label="Switch off after no one for"
        data={AFTER}
        value={String(rule.offAfterMs)}
        onChange={(value) => save({ offAfterMs: value === 'null' ? null : Number(value) })}
      />
    </>
  );
}
