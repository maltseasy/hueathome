import { Button, Group, Stack, Text, TextInput, Title } from '@mantine/core';
import { useState } from 'react';
import { call } from './api.js';
import { Confirm } from './controls.jsx';

const STATUS = {
  ok: ['#34c759', 'Working'],
  setup: ['#ffb01c', 'Needs setting up'],
  unreachable: ['#ff453a', 'Not answering'],
};

/** One driver: whether it works, what to do if not, and the things it can do right now. */
function Integration({ integration }) {
  const [fields, setFields] = useState({});
  const run = (action) =>
    call('POST', `/integrations/${integration.id}/${action.name}`, action.fields ? fields : {});
  return (
    <div className="block text">
      <Group justify="space-between">
        <Text fw={650} fz="lg">
          {integration.name}
        </Text>
        <Text className="chip">
          <span className="dot" style={{ background: STATUS[integration.status][0] }} />
          {STATUS[integration.status][1]}
        </Text>
      </Group>
      {integration.message && (
        <Text size="sm" mt={4}>
          {integration.message}
        </Text>
      )}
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
            <Button key={action.name} variant="default" onClick={() => run(action)}>
              {action.label}
            </Button>
          ),
        ])}
      </Group>
    </div>
  );
}

export function Settings({ snap, open }) {
  const [name, setName] = useState('');
  const add = () => call('POST', '/groups', { name: name.trim() }).then(() => setName(''));
  return (
    <Stack gap="sm">
      <Title order={1} mt="xs" mb={4}>
        Settings
      </Title>
      {snap.integrations.map((integration) => (
        <Integration key={integration.id} integration={integration} />
      ))}
      <Stack className="block text">
        <Text fw={650} fz="lg">
          Rooms
        </Text>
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
      </Stack>
      <Text size="xs" c="dimmed">
        hueathome {snap.home.version}
      </Text>
    </Stack>
  );
}
