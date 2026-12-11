import { Group, ScrollArea, SimpleGrid, Text } from '@mantine/core';
import { lazy, Suspense, useEffect, useState } from 'react';
import { call, sees } from './api.js';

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
function useNow(on, ms = 1000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [on, ms]);
  return now;
}

/** Short names for the readings a sensor here has; any other keeps the name Zigbee2MQTT gives it. */
const SHORT = { illuminance: 'Light', total_volatile_organic_compounds: 'Air (VOCs)' };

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

/** What a sensor sees and, while its room counts down to switching its lights off, how long is left.
 *  `offAfterMs`: the room's wait, given only while a light in it is on. */
export function Seen({ sensor: { reachable, state, since }, offAfterMs }) {
  const at =
    reachable && state.occupied === false && since && offAfterMs ? Date.parse(since) + offAfterMs : null;
  const left = at - useNow(at !== null);
  return (
    <>
      {sees({ reachable, state })}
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

/** Who was there over the last hour as bands, with the light level as a line. */
function Hour({ list, now }) {
  const start = now - HOUR;
  const points = list.map(({ at, reachable, state }) => ({
    t: Math.max(Date.parse(at), start),
    someone: reachable && state.occupied ? 1 : 0,
    light: reachable ? (state.illuminance ?? null) : null,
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
        { name: 'someone', label: 'Someone here', color: 'amber.4', type: 'area' },
        { name: 'light', label: 'Light (lx)', color: 'gray.6', type: 'line', yAxisId: 'right' },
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
            {readings(sensor, sensor.state).map(({ key, label, value }) => (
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
          <Hour list={list} now={now} />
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
