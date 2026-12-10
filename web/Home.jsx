import { ActionIcon, Group, SimpleGrid, Stack, Text, Title, UnstyledButton } from '@mantine/core';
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
    <UnstyledButton className="chip" mt={8} data-control onClick={() => open({ device: sensor.id })}>
      <IconUser size={14} />
      {sees(sensor)}
    </UnstyledButton>
  );
}

/** A room, or all lights, as one card: what is on in it, its switch and its brightness. A tap opens it. */
function RoomCard({ id, name, devices, onOpen, open }) {
  const lights = devices.filter(isLight);
  const lit = lights.filter(isLit);
  const set = (change) => act({ group: id, set: change });
  const away = lights.length > 0 && lights.every((light) => !light.reachable);
  const look = glowing(lit);
  const tap = useTap(onOpen);
  return (
    <div {...look} {...tap}>
      <Group justify="space-between" wrap="nowrap" align="flex-start">
        <div>
          <Text fw={750} fz={22} lh={1.2}>
            {name}
          </Text>
          <Text fz="sm" opacity={0.75}>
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

/** One light as a card: its switch and brightness on it, everything else behind a tap. */
function LightCard({ device, open }) {
  const lit = isLit(device);
  const look = glowing([device]);
  const status = !device.reachable ? 'Not answering' : lit ? `${device.state.brightness ?? 100}%` : 'Off';
  const set = (change) => act({ device: device.id, set: change });
  const tap = useTap(() => open({ device: device.id }));
  return (
    <div {...look} {...tap} className={cx(look.className, 'small', !device.reachable && 'away')}>
      <Group justify="space-between" wrap="nowrap" mb={10}>
        {lit ? <IconBulbFilled size={24} /> : <IconBulb size={24} />}
        <Power name={device.name} on={lit} disabled={!device.reachable} onSend={(on) => set({ on })} />
      </Group>
      <Text fw={650} lh={1.2} lineClamp={2}>
        {device.name}
      </Text>
      <Text fz="xs" opacity={0.75}>
        {status}
      </Text>
      {lit && device.capabilities.brightness && (
        <Level
          mt={10}
          min={1}
          max={100}
          value={device.state.brightness}
          onSend={(brightness) => set({ brightness })}
        />
      )}
    </div>
  );
}

const Lights = ({ devices, open }) => (
  <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="sm">
    {devices.filter(isLight).map((device) => (
      <LightCard key={device.id} device={device} open={open} />
    ))}
  </SimpleGrid>
);

/** Every room that has something in it as a card, then whatever is in no room. */
export function Home({ snap, open, go }) {
  const tops = snap.devices.filter((device) => !device.parent);
  const of = (room) => tops.filter((device) => room.deviceIds.includes(device.id));
  const loose = tops.filter((device) => !snap.groups.some((room) => room.deviceIds.includes(device.id)));
  const all = tops.filter((device) => device.kind === 'light');
  return (
    <Stack gap="sm">
      <Group justify="space-between" mt="xs" mb={4}>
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
        .map((room) => (
          <RoomCard
            key={room.id}
            id={room.id}
            name={room.name}
            devices={of(room)}
            onOpen={() => go(`room/${room.id}`)}
            open={open}
          />
        ))}
      {loose.length > 0 && (
        <>
          <Text fw={650} mt="md" c="dimmed">
            Not in a room
          </Text>
          <Group gap="xs">
            {loose
              .filter((device) => !isLight(device))
              .map((sensor) => (
                <Presence key={sensor.id} sensor={sensor} open={open} />
              ))}
          </Group>
          <Lights devices={loose} open={open} />
        </>
      )}
    </Stack>
  );
}

/** One room: its card, then each of its lights. */
export function Room({ snap, id, open, back }) {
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
        <>
          <RoomCard
            id={id}
            name={room.name}
            devices={devices}
            onOpen={() => open({ group: id })}
            open={open}
          />
          <Lights devices={devices} open={open} />
        </>
      ) : (
        <Text c="dimmed">This room is gone.</Text>
      )}
    </Stack>
  );
}
