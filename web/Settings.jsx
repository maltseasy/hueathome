import { Badge, Button, Group, Paper, Stack, Text, TextInput, Title } from '@mantine/core';
import { useState } from 'react';
import { call } from './api.js';
import { Confirm } from './controls.jsx';

const STATUS_COLORS = { ok: 'green', setup: 'yellow', unreachable: 'red' };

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
  const add = () => call('POST', '/groups', { name: name.trim() }).then(() => setName(''));
  return (
    <Stack>
      <Title order={4}>Integrations</Title>
      {snap.integrations.map((integration) => (
        <Integration key={integration.id} integration={integration} />
      ))}
      <Title order={4}>Rooms</Title>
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
          placeholder="New room"
          maxLength={32}
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
        />
        <Button disabled={!name.trim()} onClick={add}>
          Add
        </Button>
      </Group>
      <Text size="xs" c="dimmed">
        hueathome {snap.home.version}
      </Text>
    </Stack>
  );
}
