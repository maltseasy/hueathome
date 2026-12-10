import {
  Badge,
  Button,
  Group,
  NumberInput,
  Paper,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useState } from 'react';
import { call } from './api.js';
import { Confirm } from './controls.jsx';

const STATUS_COLORS = { ok: 'green', setup: 'yellow', unreachable: 'red' };
const time = (iso) =>
  iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '–';

/** One driver: whether it works, what to do if not, and the things it can do right now. */
function Integration({ integration }) {
  const [fields, setFields] = useState({});
  const run = (action) =>
    call('POST', `/integrations/${integration.id}/${action.name}`, action.fields ? fields : {});
  return (
    <Paper withBorder p="sm" radius="md">
      <Group justify="space-between">
        <Text fw={600}>{integration.name}</Text>
        <Badge color={STATUS_COLORS[integration.status]}>{integration.status}</Badge>
      </Group>
      {integration.message && <Text size="sm">{integration.message}</Text>}
      <Group mt="xs" align="end">
        {integration.actions.flatMap((action) => [
          ...(action.fields ?? []).map((field) => (
            <TextInput
              key={action.name + field.name}
              label={field.label}
              value={fields[field.name] ?? ''}
              onChange={(event) => setFields({ ...fields, [field.name]: event.currentTarget.value })}
            />
          )),
          action.confirm ? (
            <Confirm key={action.name} onConfirm={() => run(action)}>
              {action.label}
            </Confirm>
          ) : (
            <Button key={action.name} variant="light" onClick={() => run(action)}>
              {action.label}
            </Button>
          ),
        ])}
      </Group>
    </Paper>
  );
}

export function Settings({ snap, open }) {
  const [name, setName] = useState('');
  const [type, setType] = useState('room');
  const { home } = snap;
  const place = (key) => (event) => {
    const typed = event.currentTarget.value.trim();
    const value = key === 'timeZone' ? typed : typed === '' ? null : Number(typed);
    if (value !== home[key]) call('PATCH', '/home', { [key]: value });
  };
  const add = () => call('POST', '/groups', { name: name.trim(), type }).then(() => setName(''));
  return (
    <Stack>
      <Title order={4}>Integrations</Title>
      {snap.integrations.map((integration) => (
        <Integration key={integration.id} integration={integration} />
      ))}
      <Title order={4}>Rooms and zones</Title>
      <Group gap="xs">
        {snap.groups.map((group) => (
          <Button key={group.id} variant="default" onClick={() => open({ group: group.id })}>
            {group.name}
          </Button>
        ))}
      </Group>
      <Group align="end">
        <TextInput
          flex={1}
          placeholder="New room or zone"
          maxLength={32}
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
        />
        <SegmentedControl data={['room', 'zone']} value={type} onChange={setType} />
        <Button disabled={!name.trim()} onClick={add}>
          Add
        </Button>
      </Group>
      <Title order={4}>Where your home is</Title>
      <Text size="sm">
        Sunrise and sunset automations need this. Today: sunrise {time(home.sunriseAt)}, sunset{' '}
        {time(home.sunsetAt)}.
      </Text>
      <Group grow>
        <NumberInput
          label="Latitude"
          min={-90}
          max={90}
          decimalScale={2}
          defaultValue={home.latitude ?? ''}
          onBlur={place('latitude')}
        />
        <NumberInput
          label="Longitude"
          min={-180}
          max={180}
          decimalScale={2}
          defaultValue={home.longitude ?? ''}
          onBlur={place('longitude')}
        />
      </Group>
      <TextInput label="Time zone" defaultValue={home.timeZone} onBlur={place('timeZone')} />
      <Text size="xs" c="dimmed">
        hueathome {home.version}
      </Text>
    </Stack>
  );
}
