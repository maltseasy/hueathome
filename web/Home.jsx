import { ActionIcon, Group, Stack, Text, Title, UnstyledButton } from '@mantine/core';
import { IconBulb, IconBulbFilled, IconChevronLeft, IconDots, IconUser } from '@tabler/icons-react';
import { act, isLit, sees } from './api.js';
import { Level, Power, useTap } from './controls.jsx';
import { cx, glowing } from './look.jsx';

const isLight = (device) => device.kind !== 'sensor';
const level = (lit) =>
  Math.round(lit.reduce((sum, light) => sum + (light.state.brightness ?? 100), 0) / (lit.length || 1));

/** "Off", "On", "All 3 on" or "2 of 5 on". */
function count(lights) {
  const on = lights.filter(isLit).length;
  if (on === 0) return 'Off';
  if (on < lights.length) return `${on} of ${lights.length} on`;
  return on === 1 ? 'On' : `All ${on} on`;
}

/** What a room's sensor sees. A tap opens the sensor, where its room's presence rules are. */
function Presence({ sensor, open }) {
  return (
    <UnstyledButton className="chip" data-control onClick={() => open({ device: sensor.id })}>
      <IconUser size={14} />
      {sees(sensor)}
    </UnstyledButton>
  );
}

/** A room, or all lights, as one card: what is on in it, its switch and its brightness. A tap opens it. */
function RoomCard({ id, name, devices, onOpen, open, picked }) {
  const lights = devices.filter(isLight);
  const lit = lights.filter(isLit);
  const set = (change) => act({ group: id, set: change });
  const away = lights.length > 0 && lights.every((light) => !light.reachable);
  const look = glowing(lit);
  const tap = useTap(onOpen);
  return (
    <div {...look} {...tap} className={cx(look.className, 'room', picked === id && 'picked')}>
      <Group justify="space-between" wrap="nowrap" align="flex-start">
        <div>
          <Text fw={750} fz={22} lh={1.2}>
            {name}
          </Text>
          <Text fz="sm" opacity={0.75} mb={8}>
            {away ? 'Not answering' : count(lights)}
          </Text>
          {devices
            .filter((device) => !isLight(device))
            .map((sensor) => (
              <Presence key={sensor.id} sensor={sensor} open={open} />
            ))}
        </div>
        <Power size="lg" name={name} on={lit.length > 0} disabled={away} onSend={(on) => set({ on })} />
      </Group>
      {lit.length > 0 && (
        <Level mt="lg" min={1} max={100} value={level(lit)} onSend={(brightness) => set({ brightness })} />
      )}
    </div>
  );
}

/** One light as a card: what it is, its switch and its brightness. Everything else is behind a tap. */
function LightCard({ device, open, picked }) {
  const lit = isLit(device);
  const look = glowing([device]);
  const set = (change) => act({ device: device.id, set: change });
  const tap = useTap(() => open({ device: device.id }));
  return (
    <div
      {...look}
      {...tap}
      className={cx(look.className, 'small', !device.reachable && 'away', picked && 'picked')}
    >
      <Group justify="space-between" wrap="nowrap" mb={10}>
        {lit ? <IconBulbFilled size={24} /> : <IconBulb size={24} />}
        <Power name={device.name} on={lit} disabled={!device.reachable} onSend={(on) => set({ on })} />
      </Group>
      <Text fw={650} lh={1.2} lineClamp={2}>
        {device.name}
      </Text>
      <Text fz="xs" opacity={0.7} lineClamp={1}>
        {device.model}
      </Text>
      {lit && device.capabilities.brightness ? (
        <Level
          mt={10}
          min={1}
          max={100}
          value={device.state.brightness}
          onSend={(brightness) => set({ brightness })}
        />
      ) : (
        <Text fz="xs" fw={600} mt={6}>
          {!device.reachable ? 'Not answering' : lit ? 'On' : 'Off'}
        </Text>
      )}
    </div>
  );
}

/** A room's card, then each of its lights, in one grid. */
function Section({ id, name, devices, open, picked, onOpen = () => open({ group: id }) }) {
  return (
    <div className="grid">
      {id && <RoomCard id={id} name={name} devices={devices} onOpen={onOpen} open={open} picked={picked} />}
      {devices.filter(isLight).map((device) => (
        <LightCard key={device.id} device={device} open={open} picked={picked === device.id} />
      ))}
    </div>
  );
}

/** On a phone a card per room, which opens it; on a laptop every room with its lights. Then what is in no room. */
export function Home({ snap, open, go, wide, picked }) {
  const tops = snap.devices.filter((device) => !device.parent);
  const of = (room) => tops.filter((device) => room.deviceIds.includes(device.id));
  const loose = tops.filter((device) => !snap.groups.some((room) => room.deviceIds.includes(device.id)));
  const all = tops.filter((device) => device.kind === 'light');
  return (
    <Stack gap={wide ? 'xl' : 'sm'}>
      <Group justify="space-between" mt="xs">
        <Title order={1}>Home</Title>
        <Group gap="sm">
          <UnstyledButton fz="sm" fw={600} c="dimmed" onClick={() => open({ group: 'all' })}>
            {all.some(isLit) ? count(all) : 'All off'}
          </UnstyledButton>
          <Power
            size="lg"
            name="All lights"
            on={all.some(isLit)}
            onSend={(on) => act({ group: 'all', set: { on } })}
          />
        </Group>
      </Group>
      {snap.groups
        .filter((room) => of(room).length > 0)
        .map((room) =>
          wide ? (
            <Section
              key={room.id}
              id={room.id}
              name={room.name}
              devices={of(room)}
              open={open}
              picked={picked}
            />
          ) : (
            <RoomCard
              key={room.id}
              id={room.id}
              name={room.name}
              devices={of(room)}
              onOpen={() => go(`room/${room.id}`)}
              open={open}
            />
          ),
        )}
      {loose.length > 0 && (
        <Stack gap="sm">
          <Group gap="xs" mt="md">
            <Text fw={650} c="dimmed">
              Not in a room
            </Text>
            {loose
              .filter((device) => !isLight(device))
              .map((sensor) => (
                <Presence key={sensor.id} sensor={sensor} open={open} />
              ))}
          </Group>
          <Section devices={loose} open={open} picked={picked} />
        </Stack>
      )}
    </Stack>
  );
}

/** One room: its card, then each of its lights. */
export function Room({ snap, id, open, back, picked }) {
  const room = snap.groups.find((group) => group.id === id);
  const devices = snap.devices.filter((device) => room?.deviceIds.includes(device.id));
  return (
    <Stack gap="sm">
      <Group justify="space-between" mt="xs">
        <ActionIcon variant="subtle" color="gray" size="xl" radius="xl" aria-label="Back" onClick={back}>
          <IconChevronLeft />
        </ActionIcon>
        {room && (
          <ActionIcon
            variant="subtle"
            color="gray"
            size="xl"
            radius="xl"
            aria-label={`More for ${room.name}`}
            onClick={() => open({ group: id })}
          >
            <IconDots />
          </ActionIcon>
        )}
      </Group>
      {room ? (
        <Section id={id} name={room.name} devices={devices} open={open} picked={picked} />
      ) : (
        <Text c="dimmed">This room is gone.</Text>
      )}
    </Stack>
  );
}
