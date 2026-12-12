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
import { IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import { call, duration, isLight, isLit, isPresence } from './api.js';
import { Choice, Confirm, Level, Sheet } from './controls.jsx';
import { MODES, ModeLevel } from './Humidifier.jsx';
import { cx } from './look.jsx';
import { Presence, Seen, useNow } from './Sensor.jsx';

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const titled = (day) => day[0].toUpperCase() + day.slice(1);
const choices = (minutes, none) =>
  minutes.map((each) => ({ value: String(each), label: each ? duration(each * 60000) : none }));
const SIMPLE = ['on', 'brightness', 'transitionMs', 'mode', 'targetHumidity', 'mist']; // what the form can show of a step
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
  mode: 'sleep', // a humidifier's
  targetHumidity: 50,
  mist: 3,
};

/** "Every day", "Weekdays", "Weekends" or "Mon, Thu". */
function daysText(days = DAYS) {
  const set = DAYS.filter((day) => days.includes(day)).join();
  if (set === DAYS.join()) return 'Every day';
  if (set === 'mon,tue,wed,thu,fri') return 'Weekdays';
  if (set === 'sat,sun') return 'Weekends';
  return set.split(',').map(titled).join(', ');
}

/** "today 23:30", "tomorrow 07:00", "Mon 07:00". */
function whenNext(iso) {
  const at = new Date(iso);
  const days = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
  const time = at.toTimeString().slice(0, 5);
  if (days === 0) return `today ${time}`;
  if (days === 1) return `tomorrow ${time}`;
  return `${at.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}

/** What one step does: "Office on · 60 % · fades in 15 min". */
function doesText(snap, { group, device, set }) {
  const it =
    group === 'all'
      ? { name: 'All lights' }
      : snap[group ? 'groups' : 'devices'].find((each) => each.id === (group ?? device));
  const words = [`${it?.name ?? 'A removed light'} ${set.on === false ? 'off' : 'on'}`];
  if (set.on !== false && set.brightness) words.push(`${set.brightness} %`);
  const mode = MODES.find((each) => each.value === set.mode)?.label;
  if (mode) words.push(set.mist ? `${mode} · mist ${set.mist}` : `${mode} to ${set.targetHumidity}%`);
  if (set.transitionMs) words.push(`fades over ${duration(set.transitionMs)}`);
  if (Object.keys(set).some((key) => !SIMPLE.includes(key))) words.push('and more');
  return words.join(' · ');
}

/** An automation as the form holds it. A timer keeps its time unless a new one is picked. */
function formOf(automation) {
  if (!automation) return NEW;
  const { name, when, actions } = automation;
  const [{ group, device, set }] = actions;
  return {
    name,
    kind: when.at ? 'Timer' : 'At a time',
    time: when.time ?? '07:00',
    days: when.days ?? DAYS,
    minutes: when.at ? '' : '30',
    target: group ? `group:${group}` : `device:${device}`,
    what: set.on === false ? 'Switch off' : 'Switch on',
    brightness: set.brightness ?? 100,
    fadeMin: String((set.transitionMs ?? 0) / 60000),
    mode: set.mode ?? NEW.mode,
    targetHumidity: set.targetHumidity ?? NEW.targetHumidity,
    mist: set.mist ?? NEW.mist,
  };
}

/** Whether the form can show an automation whole: one step that switches, dims and fades. */
const simple = ({ when, actions }) =>
  Boolean(when.time || when.at) &&
  actions.length === 1 &&
  Object.keys(actions[0].set).every((key) => SIMPLE.includes(key));

/** A new automation or a saved one, every choice in view, and Save (and Delete) always at hand. */
function Editor({ snap, automation, onDone }) {
  const [form, setForm] = useState(() => formOf(automation));
  const put = (key) => (value) => {
    const next = value?.currentTarget ? value.currentTarget.value : value; // read now: the event is emptied later
    setForm((old) => ({ ...old, [key]: next }));
  };
  const rooms = snap.groups.filter((group) => group.deviceIds.length > 0);
  const places = [{ id: 'all', name: 'All lights' }, ...rooms].map(({ id, name }) => ({
    value: `group:${id}`,
    label: name,
  }));
  const tops = snap.devices.filter((device) => !device.parent);
  const pick = (list) => list.map((device) => ({ value: `device:${device.id}`, label: device.name }));
  const lights = pick(tops.filter(isLight));
  const humidifiers = pick(tops.filter((device) => device.kind === 'humidifier'));
  const humid = humidifiers.some((each) => each.value === form.target);
  const timer = form.kind === 'Timer';
  const on = form.what === 'Switch on';
  const target = [...places, ...lights, ...humidifiers].find((each) => each.value === form.target)?.label; // none: removed meanwhile
  const kept = timer && !form.minutes && automation?.when.at; // a timer whose time stays
  const named = `${target} ${on ? 'on' : 'off'} ${timer ? (kept ? 'later' : `in ${duration(form.minutes * 60000)}`) : `at ${form.time}`}`;
  const ready = target && (timer ? form.minutes || kept : form.days.length > 0);
  async function save() {
    const [type, id] = form.target.split(':');
    const fade = Number(form.fadeMin) ? { transitionMs: form.fadeMin * 60000 } : {};
    const level = form.mode === 'manual' ? { mist: form.mist } : { targetHumidity: form.targetHumidity };
    const set = humid
      ? { on, ...(on && { mode: form.mode, ...level }) }
      : on
        ? { on: true, brightness: form.brightness, ...fade }
        : { on: false, ...fade };
    const days = DAYS.filter((day) => form.days.includes(day));
    const when = timer
      ? form.minutes && { inMs: form.minutes * 60000 }
      : { time: form.time, ...(days.length < 7 && { days }) };
    const body = { name: (form.name.trim() || named).slice(0, 32), actions: [{ [type]: id, set }] };
    if (when) body.when = when;
    const saved = automation
      ? await call('PATCH', `/automations/${automation.id}`, body)
      : await call('POST', '/automations', body);
    if (saved) onDone();
  }
  return (
    <Stack gap="lg">
      <SegmentedControl fullWidth data={['At a time', 'Timer']} value={form.kind} onChange={put('kind')} />
      {timer ? (
        <Choice
          label={kept ? `Rings at ${whenNext(automation.when.at)}, or in` : 'In'}
          data={choices([5, 10, 15, 30, 60, 120])}
          value={form.minutes}
          onChange={put('minutes')}
        />
      ) : (
        <>
          <TextInput type="time" size="md" label="Time" value={form.time} onChange={put('time')} />
          <div>
            <Text size="sm" fw={600} mb={8}>
              Days <span className="quiet">· {form.days.length ? daysText(form.days) : 'none'}</span>
            </Text>
            <Choice
              multiple
              data={DAYS.map((day) => ({ value: day, label: titled(day) }))}
              value={form.days}
              onChange={put('days')}
            />
          </div>
        </>
      )}
      <SegmentedControl
        fullWidth
        data={['Switch on', 'Switch off']}
        value={form.what}
        onChange={put('what')}
      />
      <Choice label="Rooms" data={places} value={form.target} onChange={put('target')} />
      <Choice label="Or one light" data={lights} value={form.target} onChange={put('target')} />
      {humidifiers.length > 0 && (
        <Choice label="Or a humidifier" data={humidifiers} value={form.target} onChange={put('target')} />
      )}
      {on && humid && (
        <>
          <Choice label="Mode" data={MODES} value={form.mode} onChange={put('mode')} />
          <ModeLevel
            mode={form.mode}
            mist={form.mist}
            targetHumidity={form.targetHumidity}
            onMist={put('mist')}
            onTarget={put('targetHumidity')}
          />
        </>
      )}
      {on && !humid && (
        <Level
          label="Brightness"
          hint={(value) => `${value} %`}
          min={1}
          max={100}
          value={form.brightness}
          onSend={put('brightness')}
        />
      )}
      {!humid && (
        <Choice
          label="Fade"
          data={choices([0, 1, 5, 15, 30], 'At once')}
          value={form.fadeMin}
          onChange={put('fadeMin')}
        />
      )}
      <TextInput label="Name" placeholder={named} maxLength={32} value={form.name} onChange={put('name')} />
      <div className="sticky">
        <Button size="md" flex={1} disabled={!ready} onClick={save}>
          {automation ? 'Save changes' : 'Add automation'}
        </Button>
        {automation && (
          <Confirm size="md" onConfirm={() => call('DELETE', `/automations/${automation.id}`).then(onDone)}>
            Delete
          </Confirm>
        )}
      </div>
    </Stack>
  );
}

/** One automation on a line: when (big), on which days, what it does, when next, and its switch. */
function Row({ snap, automation, onOpen }) {
  const { when, enabled, nextRunAt, actions } = automation;
  const now = useNow(Boolean(when.at), 30_000);
  const due = when.at && Date.parse(when.at) - now;
  return (
    <div className={cx('row', !enabled && 'off')}>
      <UnstyledButton className="grow schedule" onClick={onOpen}>
        <div className="when">
          <span className="clock">
            {when.at ? new Date(when.at).toTimeString().slice(0, 5) : (when.time ?? '–')}
          </span>
          {when.at ? (
            <span className="quiet">Once</span>
          ) : (
            <span className="days" aria-label={daysText(when.days)}>
              {DAYS.map((day) => (
                <span key={day} className={cx((when.days ?? DAYS).includes(day) && 'set')}>
                  {day[0].toUpperCase()}
                </span>
              ))}
            </span>
          )}
        </div>
        <div className="what">
          <Text fw={650} lineClamp={2}>
            {automation.name}
          </Text>
          <Text size="sm" lineClamp={2}>
            {actions.map((action) => doesText(snap, action)).join('; ')}
          </Text>
          <Text size="sm" className="quiet">
            {!when.time && !when.at
              ? 'No longer runs'
              : !enabled
                ? 'Paused'
                : when.at
                  ? `In ${duration(Math.max(due, 60000))}`
                  : nextRunAt && `Next ${whenNext(nextRunAt)}`}
          </Text>
        </div>
      </UnstyledButton>
      <Switch
        size="lg"
        checked={enabled}
        onChange={(event) =>
          call('PATCH', `/automations/${automation.id}`, { enabled: event.currentTarget.checked })
        }
        aria-label={`Run ${automation.name}`}
      />
    </div>
  );
}

/** A room that follows its sensor: what the sensor sees now, and the rule, changed right here. */
function Watched({ snap, room }) {
  const sensor = snap.devices.find((device) => isPresence(device) && room.deviceIds.includes(device.id));
  const lights = snap.devices.filter((device) => room.deviceIds.includes(device.id) && isLight(device));
  const on = lights.filter(isLit).length;
  return (
    <section className="block text">
      <Group justify="space-between" align="baseline" mb="md" wrap="nowrap">
        <div>
          <Text fw={700} fz="lg">
            {room.name}
          </Text>
          <Text size="sm" className="quiet">
            {lights.map((light) => light.name).join(', ') || 'No lights'} · {on ? `${on} on` : 'off'}
          </Text>
        </div>
        <Text size="sm" fw={600} ta="right" style={{ whiteSpace: 'nowrap' }}>
          <Seen sensor={sensor} offAfterMs={on > 0 && room.presence?.offAfterMs} />
        </Text>
      </Group>
      <Stack gap="md">
        <Presence key={room.id} room={room} />
      </Stack>
    </section>
  );
}

/** Everything that runs by itself: rooms that follow their sensor, then what runs at a time. */
export function Automations({ snap }) {
  const [editing, setEditing] = useState(null); // 'new', or the id of the automation open in the editor
  const automation = snap.automations.find(({ id }) => id === editing);
  const watched = snap.groups.filter((room) =>
    snap.devices.some((device) => isPresence(device) && room.deviceIds.includes(device.id)),
  );
  const close = () => setEditing(null);
  return (
    <Stack gap={0}>
      <Title order={1} mt="xs" mb="md">
        Automations
      </Title>
      {watched.length > 0 && (
        <>
          <h2 className="heading">Rooms that follow a sensor</h2>
          <Stack gap="sm">
            {watched.map((room) => (
              <Watched key={room.id} snap={snap} room={room} />
            ))}
          </Stack>
        </>
      )}
      <div className="heading">
        <h2>At a time</h2>
        <Button
          size="xs"
          variant="default"
          leftSection={<IconPlus size={16} />}
          onClick={() => setEditing('new')}
        >
          New
        </Button>
      </div>
      <div className="list">
        {snap.automations.map((each) => (
          <Row key={each.id} snap={snap} automation={each} onOpen={() => setEditing(each.id)} />
        ))}
        {snap.automations.length === 0 && (
          <UnstyledButton className="row quiet" onClick={() => setEditing('new')}>
            Nothing runs at a set time. Add one: lights on or off at a time of day, or after a timer.
          </UnstyledButton>
        )}
      </div>
      <Sheet
        opened={editing === 'new' || Boolean(automation)}
        onClose={close}
        title={
          <Text fw={750} fz={22}>
            {automation ? automation.name : 'New automation'}
          </Text>
        }
      >
        {automation && !simple(automation) ? (
          // Made through the API: the form would lose what it cannot show.
          <Stack gap="lg">
            <Text>{automation.actions.map((action) => doesText(snap, action)).join('; ')}</Text>
            <Text size="sm" className="quiet">
              Made through the API, with more than this page can change. It can be paused or deleted here.
            </Text>
            <Confirm size="md" onConfirm={() => call('DELETE', `/automations/${automation.id}`).then(close)}>
              Delete
            </Confirm>
          </Stack>
        ) : (
          (editing === 'new' || automation) && (
            <Editor key={editing} snap={snap} automation={automation} onDone={close} />
          )
        )}
      </Sheet>
    </Stack>
  );
}
