import {
  ActionIcon,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { act, isLit } from './api.js';
import { Level } from './controls.jsx';

const More = ({ name, onClick }) => (
  <ActionIcon variant="subtle" color="gray" aria-label={`More for ${name}`} onClick={onClick}>
    …
  </ActionIcon>
);

/** One light: tap its name to switch it, "…" for everything else. */
function Tile({ device, open }) {
  const lit = isLit(device);
  const tint = `color-mix(in srgb, ${device.state.color ?? '#ffd9a0'} 55%, var(--mantine-color-body))`;
  const { occupied } = device.state;
  const shows = [
    device.capabilities.on && (lit ? `${device.state.brightness ?? 100}%` : 'Off'),
    typeof occupied === 'boolean' && (occupied ? 'Someone here' : 'No one here'),
  ];
  const status = device.reachable ? shows.filter(Boolean).join(' · ') : 'Not answering';
  const style = { opacity: device.reachable ? 1 : 0.5, background: lit ? tint : undefined };
  return (
    <Paper withBorder p="xs" radius="md" style={style}>
      <UnstyledButton w="100%" mih={44} onClick={() => act({ device: device.id, set: { on: !lit } })}>
        <Text fw={600} lineClamp={2} lh={1.25}>
          {device.name}
        </Text>
      </UnstyledButton>
      <Group wrap="nowrap" gap={4}>
        <Text size="xs" flex={1}>
          {status}
        </Text>
        <More name={device.name} onClick={() => open({ device: device.id })} />
      </Group>
      {lit && device.capabilities.brightness && (
        <Level
          min={1}
          max={100}
          value={device.state.brightness}
          onSend={(brightness) => act({ device: device.id, set: { brightness } })}
        />
      )}
    </Paper>
  );
}

/** A room, `all` or the lights in no room: its switch and brightness, then its lights. */
function Section({ id, name, lights, tiles = true, open }) {
  const lit = lights.filter(isLit);
  const set = (change) => act({ group: id, set: change });
  const brightness = Math.round(
    lit.reduce((sum, device) => sum + (device.state.brightness ?? 100), 0) / (lit.length || 1),
  );
  return (
    <Paper withBorder p="sm" radius="lg">
      <Group justify="space-between" mb="xs">
        <Title order={4}>{name}</Title>
        {id && (
          <Group gap="xs">
            <Switch
              size="lg"
              checked={lit.length > 0}
              onChange={(event) => set({ on: event.currentTarget.checked })}
              aria-label={name}
            />
            <More name={name} onClick={() => open({ group: id })} />
          </Group>
        )}
      </Group>
      <Stack gap="xs">
        {id && lit.length > 0 && (
          <Level min={1} max={100} value={brightness} onSend={(value) => set({ brightness: value })} />
        )}
        {tiles && (
          <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="xs">
            {lights.map((device) => (
              <Tile key={device.id} device={device} open={open} />
            ))}
          </SimpleGrid>
        )}
      </Stack>
    </Paper>
  );
}

export function Home({ snap, open }) {
  const tops = snap.devices.filter((device) => !device.parent);
  const of = (room) => tops.filter((device) => room.deviceIds.includes(device.id));
  const roomless = tops.filter((device) => !snap.groups.some((room) => room.deviceIds.includes(device.id)));
  const lights = tops.filter((device) => device.kind === 'light');
  return (
    <Stack>
      <Section id="all" name="All lights" lights={lights} tiles={false} open={open} />
      {snap.groups.map((room) => (
        <Section key={room.id} id={room.id} name={room.name} lights={of(room)} open={open} />
      ))}
      {roomless.length > 0 && <Section name="Other lights" lights={roomless} open={open} />}
    </Stack>
  );
}
