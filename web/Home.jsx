import {
  ActionIcon,
  Button,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import { act, call, isLit } from './api.js';
import { Level } from './controls.jsx';

/** One light: tap its name to switch it, drag the grip to another room, "…" for everything else. */
function Tile({ device, open }) {
  const { attributes, listeners, setNodeRef, transform } = useDraggable({ id: device.id });
  const lit = isLit(device);
  const style = {
    transform: transform ? `translate(${transform.x}px, ${transform.y}px)` : undefined,
    zIndex: transform ? 10 : undefined,
    opacity: device.reachable ? 1 : 0.5,
    background: lit
      ? `color-mix(in srgb, ${device.state.color ?? '#ffd9a0'} 55%, var(--mantine-color-body))`
      : undefined,
  };
  const { occupied } = device.state;
  const shows = [
    device.capabilities.on && (lit ? `${device.state.brightness ?? 100}%` : 'Off'),
    typeof occupied === 'boolean' && (occupied ? 'Someone here' : 'No one here'),
  ];
  const status = device.reachable ? shows.filter(Boolean).join(' · ') : 'Not answering';
  return (
    <Paper ref={setNodeRef} withBorder p="xs" radius="md" style={style}>
      <UnstyledButton w="100%" mih={44} onClick={() => act({ device: device.id, set: { on: !lit } })}>
        <Text fw={600} lineClamp={2} lh={1.25}>
          {device.name}
        </Text>
      </UnstyledButton>
      <Group wrap="nowrap" gap={4}>
        <Text size="xs" flex={1}>
          {status}
        </Text>
        <ActionIcon
          variant="subtle"
          color="gray"
          style={{ touchAction: 'none' }}
          aria-label={`Move ${device.name}`}
          {...listeners}
          {...attributes}
        >
          ⠿
        </ActionIcon>
        <ActionIcon
          variant="subtle"
          color="gray"
          aria-label={`More for ${device.name}`}
          onClick={() => open({ device: device.id })}
        >
          …
        </ActionIcon>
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

/** A room, a zone, `all` or the lights in no room: its switch, brightness and scenes, then its lights. */
function Section({ snap, id, name, lights, tiles = true, open }) {
  const { setNodeRef, isOver } = useDroppable({ id: id ?? 'none', disabled: !tiles });
  const lit = lights.filter(isLit);
  const set = (change) => act({ group: id, set: change });
  const brightness = Math.round(
    lit.reduce((sum, device) => sum + (device.state.brightness ?? 100), 0) / (lit.length || 1),
  );
  return (
    <Paper
      ref={setNodeRef}
      withBorder
      p="sm"
      radius="lg"
      style={{ outline: isOver ? '2px solid var(--mantine-primary-color-filled)' : undefined }}
    >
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
            <ActionIcon
              variant="subtle"
              color="gray"
              aria-label={`More for ${name}`}
              onClick={() => open({ group: id })}
            >
              …
            </ActionIcon>
          </Group>
        )}
      </Group>
      <Stack gap="xs">
        {id && lit.length > 0 && (
          <Level min={1} max={100} value={brightness} onSend={(value) => set({ brightness: value })} />
        )}
        <Group gap="xs">
          {snap.scenes
            .filter((scene) => scene.groupId === id)
            .map((scene) => (
              <Button
                key={scene.id}
                size="compact-sm"
                variant="light"
                onClick={() => act({ scene: scene.id })}
              >
                {scene.name}
              </Button>
            ))}
        </Group>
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
  // A drag starts only after a little movement, so a tap on the grip does nothing.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));
  const tops = snap.devices.filter((device) => !device.parent);
  const rooms = snap.groups.filter((group) => group.type === 'room');
  const of = (group) => tops.filter((device) => group.deviceIds.includes(device.id));
  const roomless = tops.filter((device) => !rooms.some((room) => room.deviceIds.includes(device.id)));

  /** Saving a room takes the light out of its old room; "Other lights" only takes it out. */
  function move({ active, over }) {
    const from = rooms.find((room) => room.deviceIds.includes(active.id));
    const to = rooms.find((room) => room.id === over?.id);
    if (!over || from === to) return;
    if (to) call('PATCH', `/groups/${to.id}`, { deviceIds: [...to.deviceIds, active.id] });
    else call('PATCH', `/groups/${from.id}`, { deviceIds: from.deviceIds.filter((id) => id !== active.id) });
  }

  return (
    <DndContext sensors={sensors} onDragEnd={move}>
      <Stack>
        <Section
          snap={snap}
          id="all"
          name="All lights"
          lights={tops.filter((d) => d.kind === 'light')}
          tiles={false}
          open={open}
        />
        {rooms.map((room) => (
          <Section key={room.id} snap={snap} id={room.id} name={room.name} lights={of(room)} open={open} />
        ))}
        {roomless.length > 0 && <Section snap={snap} name="Other lights" lights={roomless} open={open} />}
        {snap.groups
          .filter((group) => group.type !== 'room')
          .map((zone) => (
            <Section
              key={zone.id}
              snap={snap}
              id={zone.id}
              name={zone.name}
              lights={of(zone)}
              tiles={false}
              open={open}
            />
          ))}
      </Stack>
    </DndContext>
  );
}
