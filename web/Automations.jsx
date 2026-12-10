import {
  Button,
  Chip,
  Group,
  Modal,
  NumberInput,
  Paper,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { useState } from 'react';
import { call } from './api.js';
import { Confirm, Level } from './controls.jsx';

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const KINDS = [
  { value: 'time', label: 'At a time' },
  { value: 'sunrise', label: 'At sunrise' },
  { value: 'sunset', label: 'At sunset' },
  { value: 'timer', label: 'In a while, once' },
];
const SENSING = [
  { value: 'someone', label: 'When someone is there' },
  { value: 'noone', label: 'When no one is there' },
];
const NEW = {
  name: '',
  kind: 'time',
  time: '07:00',
  days: DAYS,
  offsetMin: 0,
  minutes: 20,
  sensor: null,
  holdMin: 0,
  target: 'group:all',
  what: 'on',
  brightness: 100,
  fadeMin: 0,
};

/** "07:00 on mon, tue" / "30 min before sunset" / "Once at …" / "When Hall sees no one for 5 min". */
function whenText({ time, sun, offsetMs = 0, at, days, sensor, occupied, forMs }, devices) {
  if (sensor) {
    const name = devices.find((device) => device.id === sensor)?.name ?? 'a removed sensor';
    return `When ${name} sees ${occupied ? 'someone' : 'no one'}${forMs ? ` for ${forMs / 60000} min` : ''}`;
  }
  const on = days?.length && days.length < 7 ? ` on ${days.join(', ')}` : '';
  if (at) return `Once at ${new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`;
  if (time) return `${time}${on}`;
  const minutes = Math.abs(offsetMs) / 60000;
  return `${minutes ? `${minutes} min ${offsetMs < 0 ? 'before' : 'after'} ` : 'At '}${sun}${on}`;
}

function Form({ snap, onDone }) {
  const [form, setForm] = useState(NEW);
  const put = (key) => (value) =>
    setForm((old) => ({ ...old, [key]: value?.currentTarget ? value.currentTarget.value : value }));
  const targets = [
    { value: 'group:all', label: 'All lights' },
    ...snap.groups.map((group) => ({ value: `group:${group.id}`, label: group.name })),
    ...snap.devices
      .filter((device) => !device.parent)
      .map((device) => ({ value: `device:${device.id}`, label: device.name })),
  ];
  const whats = [
    { value: 'on', label: 'Switch on' },
    { value: 'off', label: 'Switch off' },
    ...snap.scenes.map((scene) => ({ value: `scene:${scene.id}`, label: `Scene: ${scene.name}` })),
  ];
  const sun = form.kind === 'sunrise' || form.kind === 'sunset';
  const sensors = snap.devices
    .filter((device) => device.capabilities.occupied)
    .map((device) => ({ value: device.id, label: device.name }));
  const sensing = form.kind === 'someone' || form.kind === 'noone';
  const sensed = {
    sensor: form.sensor ?? sensors[0]?.value,
    occupied: form.kind === 'someone',
    forMs: form.holdMin * 60000,
  };
  async function save() {
    const days = form.days.length < 7 ? { days: form.days } : {};
    const when = sun
      ? { sun: form.kind, offsetMs: form.offsetMin * 60000, ...days }
      : { time: form.time, ...days };
    const [type, id] = form.target.split(':');
    const fade = form.fadeMin ? { transitionMs: form.fadeMin * 60000 } : {};
    const set =
      form.what === 'off' ? { on: false, ...fade } : { on: true, brightness: form.brightness, ...fade };
    const action = form.what.startsWith('scene:') ? { scene: form.what.slice(6) } : { [type]: id, set };
    const body = {
      name: form.name.trim() || 'Automation',
      when: sensing ? sensed : form.kind === 'timer' ? { inMs: form.minutes * 60000 } : when,
      actions: [action],
    };
    if (await call('POST', '/automations', body)) onDone();
  }
  return (
    <Stack>
      <TextInput label="Name" maxLength={32} value={form.name} onChange={put('name')} />
      <Select
        label="When"
        data={sensors.length ? [...KINDS, ...SENSING] : KINDS}
        value={form.kind}
        allowDeselect={false}
        onChange={put('kind')}
      />
      {sensing && (
        <>
          <Select
            label="Sensor"
            data={sensors}
            value={sensed.sensor}
            allowDeselect={false}
            onChange={put('sensor')}
          />
          <NumberInput label="For minutes" min={0} max={60} value={form.holdMin} onChange={put('holdMin')} />
        </>
      )}
      {form.kind === 'time' && (
        <TextInput label="Time" type="time" value={form.time} onChange={put('time')} />
      )}
      {sun && (
        <NumberInput
          label="Minutes after (negative: before)"
          min={-180}
          max={180}
          value={form.offsetMin}
          onChange={put('offsetMin')}
        />
      )}
      {form.kind === 'timer' && (
        <NumberInput
          label="Minutes from now"
          min={1}
          max={1440}
          value={form.minutes}
          onChange={put('minutes')}
        />
      )}
      {(form.kind === 'time' || sun) && (
        <Chip.Group multiple value={form.days} onChange={put('days')}>
          <Group gap={4}>
            {DAYS.map((day) => (
              <Chip key={day} value={day} size="xs">
                {day}
              </Chip>
            ))}
          </Group>
        </Chip.Group>
      )}
      <Select label="Do" data={whats} value={form.what} allowDeselect={false} onChange={put('what')} />
      {!form.what.startsWith('scene:') && (
        <Select
          label="To"
          data={targets}
          value={form.target}
          allowDeselect={false}
          searchable
          onChange={put('target')}
        />
      )}
      {form.what === 'on' && (
        <Level label="Brightness" min={1} max={100} value={form.brightness} onSend={put('brightness')} />
      )}
      {!form.what.startsWith('scene:') && (
        <NumberInput
          label="Fade over minutes"
          min={0}
          max={60}
          value={form.fadeMin}
          onChange={put('fadeMin')}
        />
      )}
      <Button onClick={save}>Save</Button>
    </Stack>
  );
}

export function Automations({ snap }) {
  const [adding, setAdding] = useState(false);
  const sunless = snap.home.latitude === null;
  return (
    <Stack>
      {snap.automations.map((automation) => (
        <Paper key={automation.id} withBorder p="sm" radius="md">
          <Group justify="space-between" wrap="nowrap">
            <div>
              <Text fw={600}>{automation.name}</Text>
              <Text size="sm">{whenText(automation.when, snap.devices)}</Text>
              <Text size="xs" c="dimmed">
                {automation.when.sensor
                  ? ''
                  : automation.nextRunAt
                    ? `Next: ${new Date(automation.nextRunAt).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`
                    : automation.when.sun && sunless
                      ? 'Set where your home is in Settings first'
                      : 'Not scheduled'}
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
          <Confirm onConfirm={() => call('DELETE', `/automations/${automation.id}`)}>Delete</Confirm>
        </Paper>
      ))}
      {snap.automations.length === 0 && <Text c="dimmed">Nothing runs by itself yet.</Text>}
      <Button onClick={() => setAdding(true)}>New automation</Button>
      <Modal opened={adding} onClose={() => setAdding(false)} title="New automation">
        <Form snap={snap} onDone={() => setAdding(false)} />
      </Modal>
    </Stack>
  );
}
