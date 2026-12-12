import { Button, Group, Stack, Text, TextInput, Title, UnstyledButton } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { useState } from 'react';
import { call, isLight, isLit, isPresence } from './api.js';
import { Confirm } from './controls.jsx';
import { doing as humidifierDoing } from './Humidifier.jsx';
import { glow } from './look.jsx';
import { headline, presenceText } from './Sensor.jsx';

const STATUS = {
  ok: ['#34c759', 'Working'],
  setup: ['#ffb01c', 'Needs setting up'],
  unreachable: ['#ff453a', 'Not answering'],
};
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const top = (device) => !device.parent;

/** What a device is doing now, and a colour for it. */
function now(device) {
  if (!device.reachable) return ['Not answering', '#ff453a'];
  if (device.kind === 'sensor') return [headline(device), device.state.occupied ? '#34c759' : null];
  if (device.kind === 'humidifier') return [humidifierDoing(device), glow([device])['--solid']];
  if (!isLit(device)) return ['Off', null];
  const { brightness } = device.state;
  return [
    typeof brightness === 'number' ? `On · ${Math.round(brightness)} %` : 'On',
    glow([device])['--solid'],
  ];
}

/** A device on one line: its name, room and model, and what it is doing. A tap opens it. */
function DeviceRow({ snap, device, open }) {
  const room = snap.groups.find((group) => group.deviceIds.includes(device.id));
  const [doing, colour] = now(device);
  return (
    <UnstyledButton className="row" onClick={() => open({ device: device.id })}>
      <div className="grow">
        <Text fw={600} truncate>
          {device.name}
        </Text>
        <Text size="sm" className="quiet" truncate>
          {[room?.name ?? 'In no room', device.model].filter(Boolean).join(' · ')}
        </Text>
      </div>
      <span className="state">
        <span className="dot" style={{ background: colour ?? 'var(--strong)' }} />
        {doing}
      </span>
      <IconChevronRight size={18} className="quiet" />
    </UnstyledButton>
  );
}

/** One connection: whether it works and what it has, each device with its state, and what it can do. */
function Integration({ snap, integration, open }) {
  const [fields, setFields] = useState({});
  const run = async (action) => {
    const done = await call(
      'POST',
      `/integrations/${integration.id}/${action.name}`,
      action.fields ? fields : {},
    );
    if (done && action.fields) setFields({});
  };
  const devices = snap.devices.filter((device) => device.integration === integration.id && top(device));
  const lights = devices.filter(isLight);
  const sensors = devices.filter((device) => device.kind === 'sensor').length;
  const humidifiers = devices.filter((device) => device.kind === 'humidifier').length;
  const answering = devices.filter((device) => device.reachable).length;
  const [colour, word] = STATUS[integration.status];
  const counts = [
    lights.length > 0 && plural(lights.length, 'light'),
    sensors > 0 && plural(sensors, 'sensor'),
    humidifiers > 0 && plural(humidifiers, 'humidifier'),
    devices.length > 0 && (answering === devices.length ? 'all answering' : `${answering} answering`),
    lights.length > 0 && `${lights.filter(isLit).length} on`,
  ].filter(Boolean);
  return (
    <section className="list">
      <div className="row head">
        <div className="grow">
          <Text fw={700} fz="lg">
            {integration.name}
          </Text>
          <Text size="sm" className="quiet">
            {counts.join(' · ') || 'Nothing yet'}
          </Text>
        </div>
        <span className="state">
          <span className="dot" style={{ background: colour }} />
          {word}
        </span>
      </div>
      {integration.message && <Text className="row note">{integration.message}</Text>}
      {devices.map((device) => (
        <DeviceRow key={device.id} snap={snap} device={device} open={open} />
      ))}
      {integration.actions.length > 0 && (
        <Group className="row" gap="xs" align="end">
          {integration.actions.flatMap((action) => [
            ...(action.fields ?? []).map((field) => (
              <TextInput
                key={action.name + field.name}
                flex={1}
                miw={180}
                placeholder={field.label}
                aria-label={field.label}
                type={field.secret ? 'password' : 'text'}
                value={fields[field.name] ?? ''}
                onChange={(event) => setFields({ ...fields, [field.name]: event.currentTarget.value })}
              />
            )),
            action.confirm ? (
              <Confirm key={action.name} onConfirm={() => run(action)}>
                {action.label}
              </Confirm>
            ) : (
              <Button key={action.name} variant="default" onClick={() => run(action)}>
                {action.label}
              </Button>
            ),
          ])}
        </Group>
      )}
    </section>
  );
}

/** A room on one line: its lights and how many are on, its presence rule; open it, or remove it. */
function RoomRow({ snap, room, open }) {
  const inside = snap.devices.filter((device) => room.deviceIds.includes(device.id));
  const lights = inside.filter(isLight);
  const watched = inside.some(isPresence);
  const on = lights.filter(isLit).length;
  return (
    <div className="row">
      <UnstyledButton className="grow" onClick={() => open({ group: room.id })}>
        <Text fw={600} truncate>
          {room.name}
        </Text>
        <Text size="sm" className="quiet" lineClamp={2}>
          {lights.map((light) => light.name).join(', ') || 'Empty'}
        </Text>
        {watched && (
          <Text size="sm" className="quiet" lineClamp={2}>
            Sensor: {presenceText(room.presence)}
          </Text>
        )}
      </UnstyledButton>
      <span className="state">{lights.length ? (on ? `${on} of ${lights.length} on` : 'Off') : ''}</span>
      <Confirm size="xs" onConfirm={() => call('DELETE', `/groups/${room.id}`)}>
        Remove
      </Confirm>
    </div>
  );
}

/** The connections with what each has and its state, the rooms, and what this server is. */
export function Settings({ snap, open }) {
  const [name, setName] = useState('');
  const add = () => call('POST', '/groups', { name: name.trim() }).then((room) => room && setName(''));
  const devices = snap.devices.filter(top);
  return (
    <Stack gap={0}>
      <Title order={1} mt="xs" mb="md">
        Settings
      </Title>
      <h2 className="heading">Connections</h2>
      <Stack gap="sm">
        {snap.integrations.map((integration) => (
          <Integration key={integration.id} snap={snap} integration={integration} open={open} />
        ))}
      </Stack>
      <h2 className="heading">Rooms</h2>
      <section className="list">
        {snap.groups.map((room) => (
          <RoomRow key={room.id} snap={snap} room={room} open={open} />
        ))}
        <form
          className="row"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) add();
          }}
        >
          <TextInput
            flex={1}
            placeholder="New room"
            aria-label="New room"
            maxLength={32}
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
          />
          <Button type="submit" variant="default" disabled={!name.trim()}>
            Add room
          </Button>
        </form>
      </section>
      <h2 className="heading">This server</h2>
      <section className="list">
        <Text className="row note">
          hueathome {snap.home.version} · {plural(devices.length, 'device')},{' '}
          {plural(snap.groups.length, 'room')}, {plural(snap.automations.length, 'automation')} ·{' '}
          {devices.filter((device) => !device.reachable).length || 'none'} not answering
        </Text>
      </section>
    </Stack>
  );
}
