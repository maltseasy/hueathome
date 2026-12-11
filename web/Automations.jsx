import {
  Button,
  Group,
  SegmentedControl,
  Stack,
  Switch,
  Text,
  TextInput,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { useState } from 'react';
import { call } from './api.js';
import { Choice, Confirm, Level, Sheet } from './controls.jsx';

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const span = (minutes) =>
  minutes < 60 ? `${minutes} min` : minutes === 60 ? '1 hour' : `${minutes / 60} hours`;
const spans = (list, none) =>
  list.map((minutes) => ({ value: String(minutes), label: minutes ? span(minutes) : none }));
const NEW = {
  name: '',
  kind: 'At a time',
  time: '07:00',
  days: DAYS,
  minutes: '30',
  target: 'group:all',
  what: 'Switch on',
  brightness: 100,
  fadeMin: '0',
};

/** "07:00 on mon, tue" / "Once at …". One saved for something the server no longer does says so. */
function whenText({ time, at, days }) {
  const on = days?.length && days.length < 7 ? ` on ${days.join(', ')}` : '';
  if (at) return `Once at ${new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`;
  return time ? `${time}${on}` : 'No longer runs';
}

/** What a room does when its sensor sees someone come, or no one for a while. */
function presenceText({ presence }) {
  const { on, from, to, offAfterMs } = presence ?? {};
  const hours = from && to ? ` between ${from} and ${to}` : '';
  const does = [
    on && `On when someone comes in${hours}`,
    offAfterMs && `off after no one for ${span(offAfterMs / 60000)}`,
  ].filter(Boolean);
  return does.join(', ') || 'Nothing happens when someone comes or goes';
}

/** A new automation, every choice in view: when, on or off, which lights, how bright, how slowly. */
function Form({ snap, onDone }) {
  const [form, setForm] = useState(NEW);
  const put = (key) => (value) => {
    const next = value?.currentTarget ? value.currentTarget.value : value; // read now: the event is emptied later
    setForm((old) => ({ ...old, [key]: next }));
  };
  const tops = snap.devices.filter((device) => !device.parent && device.kind !== 'sensor');
  const rooms = snap.groups.filter((group) => group.deviceIds.length > 0);
  const places = [{ id: 'all', name: 'All lights' }, ...rooms].map(({ id, name }) => ({
    value: `group:${id}`,
    label: name,
  }));
  const lights = tops.map((device) => ({ value: `device:${device.id}`, label: device.name }));
  const timer = form.kind !== 'At a time';
  const on = form.what === 'Switch on';
  // Named after what it does, unless a name is typed: "Bedroom on at 07:00".
  const target = [...places, ...lights].find((each) => each.value === form.target)?.label; // none: it was removed meanwhile
  const named = `${target} ${on ? 'on' : 'off'} ${timer ? `in ${span(Number(form.minutes))}` : `at ${form.time}`}`;
  async function save() {
    const when = { time: form.time, ...(form.days.length < 7 ? { days: form.days } : {}) };
    const [type, id] = form.target.split(':');
    const fade = Number(form.fadeMin) ? { transitionMs: form.fadeMin * 60000 } : {};
    const set = on ? { on: true, brightness: form.brightness, ...fade } : { on: false, ...fade };
    const body = {
      name: (form.name.trim() || named).slice(0, 32),
      when: timer ? { inMs: form.minutes * 60000 } : when,
      actions: [{ [type]: id, set }],
    };
    if (await call('POST', '/automations', body)) onDone();
  }
  return (
    <Stack pb="xl">
      <SegmentedControl fullWidth data={['At a time', 'Timer']} value={form.kind} onChange={put('kind')} />
      {timer ? (
        <Choice data={spans([5, 10, 15, 30, 60, 120])} value={form.minutes} onChange={put('minutes')} />
      ) : (
        <>
          <TextInput type="time" size="md" aria-label="Time" value={form.time} onChange={put('time')} />
          <Choice
            multiple
            data={DAYS.map((day) => ({ value: day, label: day[0].toUpperCase() + day.slice(1) }))}
            value={form.days}
            onChange={put('days')}
          />
        </>
      )}
      <SegmentedControl
        fullWidth
        data={['Switch on', 'Switch off']}
        value={form.what}
        onChange={put('what')}
      />
      <Choice label="Which lights" data={places} value={form.target} onChange={put('target')} />
      <Choice label="Or one light" data={lights} value={form.target} onChange={put('target')} />
      {on && (
        <Level
          label="Brightness"
          hint={(value) => `${value}%`}
          min={1}
          max={100}
          value={form.brightness}
          onSend={put('brightness')}
        />
      )}
      <Choice
        label="Fade"
        data={spans([0, 1, 5, 15, 30], 'Instant')}
        value={form.fadeMin}
        onChange={put('fadeMin')}
      />
      <TextInput label="Name" placeholder={named} maxLength={32} value={form.name} onChange={put('name')} />
      <Button size="md" disabled={!target || (!timer && form.days.length === 0)} onClick={save}>
        Save
      </Button>
    </Stack>
  );
}

/** Everything that runs by itself: rooms that follow their sensor, then what runs at a time. */
export function Automations({ snap, open }) {
  const [adding, setAdding] = useState(false);
  const sensors = snap.devices.filter((device) => device.kind === 'sensor');
  const watched = snap.groups.filter((room) => sensors.some(({ id }) => room.deviceIds.includes(id)));
  return (
    <Stack gap="sm">
      <Title order={1} mt="xs" mb={4}>
        Automations
      </Title>
      {watched.map((room) => (
        <UnstyledButton key={room.id} className="block text" onClick={() => open({ group: room.id })}>
          <Group justify="space-between" wrap="nowrap">
            <div>
              <Text fw={650} fz="lg">
                {room.name}
              </Text>
              <Text size="sm" c="dimmed">
                {presenceText(room)}
              </Text>
            </div>
            <IconChevronRight size={20} />
          </Group>
        </UnstyledButton>
      ))}
      {snap.automations.map((automation) => (
        <div key={automation.id} className="block text">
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
        <Text c="dimmed" px={6}>
          Nothing runs at a set time yet.
        </Text>
      )}
      <Button size="md" onClick={() => setAdding(true)}>
        New automation
      </Button>
      <Sheet
        opened={adding}
        onClose={() => setAdding(false)}
        title={
          <Text fw={750} fz={22}>
            New automation
          </Text>
        }
      >
        <Form snap={snap} onDone={() => setAdding(false)} />
      </Sheet>
    </Stack>
  );
}
