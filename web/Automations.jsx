import {
  Button,
  Chip,
  Group,
  Modal,
  NumberInput,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useState } from 'react';
import { call } from './api.js';
import { Confirm, Level } from './controls.jsx';

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const KINDS = [
  { value: 'time', label: 'At a time' },
  { value: 'timer', label: 'In a while, once' },
];
const WHATS = [
  { value: 'on', label: 'Switch on' },
  { value: 'off', label: 'Switch off' },
];
const NEW = {
  name: '',
  kind: 'time',
  time: '07:00',
  days: DAYS,
  minutes: 20,
  target: 'group:all',
  what: 'on',
  brightness: 100,
  fadeMin: 0,
};

/** "07:00 on mon, tue" / "Once at …". One saved for something the server no longer does says so. */
function whenText({ time, at, days }) {
  const on = days?.length && days.length < 7 ? ` on ${days.join(', ')}` : '';
  if (at) return `Once at ${new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`;
  return time ? `${time}${on}` : 'No longer runs';
}

function Form({ snap, onDone }) {
  const [form, setForm] = useState(NEW);
  const put = (key) => (value) => {
    const next = value?.currentTarget ? value.currentTarget.value : value; // read now: the event is emptied later
    setForm((old) => ({ ...old, [key]: next }));
  };
  const targets = [
    { value: 'group:all', label: 'All lights' },
    ...snap.groups.map((group) => ({ value: `group:${group.id}`, label: group.name })),
    ...snap.devices
      .filter((device) => !device.parent)
      .map((device) => ({ value: `device:${device.id}`, label: device.name })),
  ];
  async function save() {
    const when = { time: form.time, ...(form.days.length < 7 ? { days: form.days } : {}) };
    const [type, id] = form.target.split(':');
    const fade = form.fadeMin ? { transitionMs: form.fadeMin * 60000 } : {};
    const set =
      form.what === 'off' ? { on: false, ...fade } : { on: true, brightness: form.brightness, ...fade };
    const body = {
      name: form.name.trim() || 'Automation',
      when: form.kind === 'timer' ? { inMs: form.minutes * 60000 } : when,
      actions: [{ [type]: id, set }],
    };
    if (await call('POST', '/automations', body)) onDone();
  }
  return (
    <Stack>
      <TextInput label="Name" maxLength={32} value={form.name} onChange={put('name')} />
      <Select label="When" data={KINDS} value={form.kind} allowDeselect={false} onChange={put('kind')} />
      {form.kind === 'timer' && (
        <NumberInput
          label="Minutes from now"
          min={1}
          max={1440}
          value={form.minutes}
          onChange={put('minutes')}
        />
      )}
      {form.kind === 'time' && (
        <>
          <TextInput label="Time" type="time" value={form.time} onChange={put('time')} />
          <Chip.Group multiple value={form.days} onChange={put('days')}>
            <Group gap={4}>
              {DAYS.map((day) => (
                <Chip key={day} value={day} size="xs">
                  {day}
                </Chip>
              ))}
            </Group>
          </Chip.Group>
        </>
      )}
      <Select label="Do" data={WHATS} value={form.what} allowDeselect={false} onChange={put('what')} />
      <Select
        label="To"
        data={targets}
        value={form.target}
        allowDeselect={false}
        searchable
        onChange={put('target')}
      />
      {form.what === 'on' && (
        <Level label="Brightness" min={1} max={100} value={form.brightness} onSend={put('brightness')} />
      )}
      <NumberInput
        label="Fade over minutes"
        min={0}
        max={60}
        value={form.fadeMin}
        onChange={put('fadeMin')}
      />
      <Button onClick={save}>Save</Button>
    </Stack>
  );
}

export function Automations({ snap }) {
  const [adding, setAdding] = useState(false);
  return (
    <Stack gap="sm">
      <Title order={1} mt="xs" mb={4}>
        Automations
      </Title>
      {snap.automations.map((automation) => (
        <div key={automation.id} className="card" style={{ cursor: 'default' }}>
          <Group justify="space-between" wrap="nowrap">
            <div>
              <Text fw={650} fz="lg">
                {automation.name}
              </Text>
              <Text size="sm">{whenText(automation.when)}</Text>
              <Text size="xs" c="dimmed">
                {automation.nextRunAt &&
                  `Next: ${new Date(automation.nextRunAt).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`}
              </Text>
            </div>
            <Switch
              size="lg"
              checked={automation.enabled}
              onChange={(event) =>
                call('PATCH', `/automations/${automation.id}`, { enabled: event.currentTarget.checked })
              }
              aria-label={`Run ${automation.name}`}
            />
          </Group>
          <Confirm mt="sm" size="xs" onConfirm={() => call('DELETE', `/automations/${automation.id}`)}>
            Delete
          </Confirm>
        </div>
      ))}
      {snap.automations.length === 0 && (
        <Text c="dimmed">
          Nothing runs at a set time yet. What a room does when someone walks in is set on its presence
          sensor.
        </Text>
      )}
      <Button size="md" onClick={() => setAdding(true)}>
        New automation
      </Button>
      <Modal opened={adding} onClose={() => setAdding(false)} title="New automation">
        <Form snap={snap} onDone={() => setAdding(false)} />
      </Modal>
    </Stack>
  );
}
