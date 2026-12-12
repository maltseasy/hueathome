import { Group, Stack, Text, Title, UnstyledButton } from '@mantine/core';
import { IconGauge, IconUser } from '@tabler/icons-react';
import { act, isLight, isLit, isPresence } from './api.js';
import { Power } from './controls.jsx';
import { doing } from './Humidifier.jsx';
import { cx } from './look.jsx';
import { Seen } from './Sensor.jsx';
import { Tile } from './Tile.jsx';

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });

/** "Off", "On", "All 3 on" or "2 of 5 on". */
function count(lights) {
  const on = lights.filter(isLit).length;
  if (on === 0) return 'Off';
  if (on < lights.length) return `${on} of ${lights.length} on`;
  return on === 1 ? 'On' : `All ${on} on`;
}

/** A small button that opens a device: what a sensor sees, or a light that is not answering. */
function Chip({ device, open, picked, children }) {
  const tap = (event) => {
    event.stopPropagation(); // not also a tap on the tile it sits on
    open({ device: device.id });
  };
  return (
    <UnstyledButton className={cx('chip', picked === device.id && 'picked')} onClick={tap}>
      {children}
    </UnstyledButton>
  );
}

/**
 * A room in one block: the room itself as a tile, its lights and humidifiers as theirs, and on a line at the
 * end the ones that are not answering. A room with one light is that light. Without an id, the devices in no
 * room.
 */
function Room({ id, name, devices, presence, open, picked }) {
  const lights = devices.filter(isLight).sort(byName);
  const humidifiers = devices.filter((device) => device.kind === 'humidifier').sort(byName);
  const here = lights.filter((light) => light.reachable);
  const only = id && lights.length === 1 ? lights[0] : null;
  const tiles = [...(only ? [] : here), ...humidifiers.filter((each) => each.reachable)];
  const away = [...lights, ...humidifiers].filter((each) => !each.reachable && each !== only);
  const say = here.length === 0 && lights.length > 0 ? 'Not answering' : count(here);
  const sensors = devices
    .filter((device) => device.kind === 'sensor')
    .map((sensor) => (
      <Chip key={sensor.id} device={sensor} open={open} picked={picked}>
        {isPresence(sensor) ? <IconUser size={14} /> : <IconGauge size={14} />}
        <Seen sensor={sensor} offAfterMs={here.some(isLit) && presence?.offAfterMs} />
      </Chip>
    ));
  return (
    <section className={cx('block', id && tiles.length > 3 && 'wide')}>
      {id && lights.length > 0 ? (
        <Tile
          big
          name={name}
          about={only ? `${only.name} · ${say}` : say}
          lights={here}
          dims={here.some((light) => light.capabilities.brightness)}
          set={(set) => act({ group: id, set })}
          onOpen={() => open(only ? { device: only.id } : { group: id })}
          picked={picked === (only?.id ?? id)}
        >
          {sensors}
        </Tile>
      ) : (
        <Group gap="xs" p={6}>
          <Text fw={650}>{name}</Text>
          {sensors}
        </Group>
      )}
      {tiles.length > 0 && (
        <div className="tiles">
          {tiles.map((device) => (
            <Tile
              key={device.id}
              name={device.name}
              about={device.kind === 'humidifier' ? doing(device) : device.model}
              lights={[device]}
              dims={Boolean(device.capabilities.brightness)}
              set={(set) => act({ device: device.id, set })}
              onOpen={() => open({ device: device.id })}
              picked={picked === device.id}
            />
          ))}
        </div>
      )}
      {away.length > 0 && (
        <div className="away">
          <Text fz="xs" c="dimmed">
            Not answering
          </Text>
          {away.map((light) => (
            <Chip key={light.id} device={light} open={open} picked={picked}>
              {light.name}
            </Chip>
          ))}
        </div>
      )}
    </section>
  );
}

/** Every room with its lights, then what is in no room. */
export function Home({ snap, open, picked }) {
  const tops = snap.devices.filter((device) => !device.parent);
  const of = (room) => tops.filter((device) => room.deviceIds.includes(device.id));
  const loose = tops.filter((device) => !snap.groups.some((room) => room.deviceIds.includes(device.id)));
  const all = tops.filter((device) => device.kind === 'light' && device.reachable);
  const rooms = snap.groups.map((room) => ({ ...room, devices: of(room) }));
  return (
    <Stack gap="md">
      <Group justify="space-between" mt="xs">
        <Title order={1}>Home</Title>
        <Group gap="sm">
          <UnstyledButton fz="sm" fw={600} c="dimmed" onClick={() => open({ group: 'all' })}>
            {all.some(isLit) ? count(all) : 'All off'}
          </UnstyledButton>
          <Power
            big
            name="All lights"
            on={all.some(isLit)}
            onSend={(on) => act({ group: 'all', set: { on } })}
          />
        </Group>
      </Group>
      <div className="blocks">
        {rooms
          .filter((room) => room.devices.length > 0)
          .map(({ id, name, devices, presence }) => (
            <Room key={id} {...{ id, name, devices, presence, open, picked }} />
          ))}
        {loose.length > 0 && <Room name="Not in a room" devices={loose} open={open} picked={picked} />}
      </div>
    </Stack>
  );
}
