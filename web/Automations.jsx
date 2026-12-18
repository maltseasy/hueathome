import { Add } from '@carbon/icons-react';
import {
  Button,
  ContainedList,
  ContainedListItem,
  ContentSwitcher,
  Layer,
  Switch,
  TextInput,
  Tile,
  Toggle,
} from '@carbon/react';
import { useId, useRef, useState } from 'react';
import { call, clock, count, duration, isLight, isLit, isPresence } from './api.js';
import './automations.scss';
import { Choice, Confirm, Level, Live, Sheet, useHeld } from './controls.jsx';
import { MODES, ModeLevel, ModeSwitch } from './Humidifier.jsx';
import { when as past } from './LightSheet.jsx';
import { cx } from './look.jsx';
import { Presence, Seen, useNow } from './Sensor.jsx';

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
/** When one runs: at a time of day, after a while, or as the owner's phone leaves home or comes back. */
const KINDS = ['At a time', 'Timer', 'Leaving home', 'Arriving home'];
const CROSSING = { 'Leaving home': 'leave', 'Arriving home': 'arrive' };
const kindOf = ({ location, at }) =>
  location === 'leave'
    ? 'Leaving home'
    : location === 'arrive'
      ? 'Arriving home'
      : at
        ? 'Timer'
        : 'At a time';
const titled = (day) => day[0].toUpperCase() + day.slice(1);
const choices = (minutes, none) =>
  minutes.map((each) => ({ value: String(each), label: each ? duration(each * 60000) : none }));
const SIMPLE = ['on', 'brightness', 'transitionMs', 'mode', 'targetHumidity', 'mist']; // what the form can show of a step
/** A light switched on keeps the brightness it was last at, or is given one. */
const KEEPS = ['Keep brightness', 'Set brightness'];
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

/** "Every day", "Weekdays", "Weekends", "Mon, Thu" or "none". */
function daysText(days = DAYS) {
  const set = DAYS.filter((day) => days.includes(day)).join();
  if (set === DAYS.join()) return 'Every day';
  if (set === 'mon,tue,wed,thu,fri') return 'Weekdays';
  if (set === 'sat,sun') return 'Weekends';
  return set ? set.split(',').map(titled).join(', ') : 'none';
}

/** How many days from today a moment is: 0 today, 1 tomorrow. */
const daysAway = (at) =>
  Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);

/** "today 23:30", "tomorrow 07:00", "Mon 07:00", with the time as this device writes it. */
function whenNext(iso) {
  const at = new Date(iso);
  const days = daysAway(at);
  const time = clock(at);
  if (days === 0) return `today ${time}`;
  if (days === 1) return `tomorrow ${time}`;
  return `${at.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}

/** What one step does: "Office on · 60% · fades over 15 min". */
function doesText(snap, { group, device, set }) {
  const it =
    group === 'all'
      ? { name: 'Whole home' }
      : snap[group ? 'groups' : 'devices'].find((each) => each.id === (group ?? device));
  const words = [`${it?.name ?? 'A removed light'} ${set.on === false ? 'off' : 'on'}`];
  if (set.on !== false && set.brightness) words.push(`${set.brightness}%`);
  const mode = MODES.find((each) => each.value === set.mode)?.label;
  if (mode) words.push(set.mist ? `${mode} · mist ${set.mist}` : `${mode} to ${set.targetHumidity}%`);
  if (set.transitionMs) words.push(`fades over ${duration(set.transitionMs)}`);
  if (Object.keys(set).some((key) => !SIMPLE.includes(key))) words.push('and more');
  return words.join(' · ');
}

/** The name an automation gets if it is given none: what it does and, at a time of day, when. No countdown,
 *  which would be wrong a minute later, and no time where that does not fit in a name's 32 characters (the
 *  row shows it anyway). */
function nameFor(does, time) {
  const full = time ? `${does} at ${time}` : does;
  return (full.length > 32 ? does : full).slice(0, 32);
}

/** An automation as the form holds it. A timer keeps its time unless a new one is picked. */
function formOf(automation) {
  if (!automation) return NEW;
  const { name, when, actions } = automation;
  const [{ group, device, set }] = actions;
  return {
    name,
    kind: kindOf(when),
    time: when.time ?? '07:00',
    days: when.days ?? DAYS,
    minutes: when.at ? '' : '30',
    target: group ? `group:${group}` : `device:${device}`,
    what: set.on === false ? 'Switch off' : 'Switch on',
    brightness: set.brightness ?? null, // none: each light comes on as bright as it was
    fadeMin: String((set.transitionMs ?? 0) / 60000),
    mode: set.mode ?? NEW.mode,
    targetHumidity: set.targetHumidity ?? NEW.targetHumidity,
    mist: set.mist ?? NEW.mist,
  };
}

/** Whether the form can show an automation whole: one step that switches, dims and fades. */
const simple = ({ when, actions }) =>
  Boolean(when.time || when.at || when.location) &&
  actions.length === 1 &&
  Object.keys(actions[0].set).every((key) => SIMPLE.includes(key));

/** Two ways to go, side by side, one tap each: Carbon's content switcher. */
function Ways({ label, data, value, onChange }) {
  return (
    <ContentSwitcher
      size="lg"
      aria-label={label}
      selectedIndex={data.indexOf(value)}
      onChange={({ name }) => onChange(name)}
    >
      {data.map((each) => (
        <Switch key={each} name={each} text={each} />
      ))}
    </ContentSwitcher>
  );
}

/** A new automation or a saved one in the panel, every choice in view, Save at its foot. */
function Form({ snap, automation, opened, onClose, from }) {
  const id = useId();
  const rooms = snap.groups.filter((group) => group.deviceIds.length > 0);
  const places = [{ id: 'all', name: 'Whole home' }, ...rooms].map(({ id, name }) => ({
    value: `group:${id}`,
    label: name,
  }));
  const tops = snap.devices.filter((device) => !device.parent);
  const pick = (list) => list.map((device) => ({ value: `device:${device.id}`, label: device.name }));
  const lights = pick(tops.filter(isLight));
  const humidifiers = pick(tops.filter((device) => device.kind === 'humidifier'));
  const labelOf = (value) =>
    [...places, ...lights, ...humidifiers].find((each) => each.value === value)?.label;
  const does = (target, what) => `${labelOf(target)} ${what === 'Switch on' ? 'on' : 'off'}`;
  const [form, setForm] = useState(() => {
    const saved = formOf(automation);
    if (!automation) return saved;
    // A name it would have been given anyway was never typed: it goes on following what is chosen. The time
    // in one is as this device writes it, or as the server does.
    const step = does(saved.target, saved.what);
    const { time } = automation.when; // a timer has none
    const given = [nameFor(step), nameFor(step, time && clock(time)), nameFor(step, time)];
    return given.includes(saved.name) ? { ...saved, name: '' } : saved;
  });
  const put = (key) => (value) => {
    const next = value?.currentTarget ? value.currentTarget.value : value; // read now: the event is emptied later
    setForm((old) => ({ ...old, [key]: next }));
  };
  const humid = humidifiers.some((each) => each.value === form.target);
  const timer = form.kind === 'Timer';
  const crossing = CROSSING[form.kind]; // 'leave' or 'arrive': it runs as the phone says so
  const on = form.what === 'Switch on';
  const target = labelOf(form.target); // none: removed meanwhile
  const timed = /^\d\d:\d\d$/.test(form.time); // a whole time: the field is empty until it is one
  const kept = timer && !form.minutes && Date.parse(automation?.when.at) > Date.now(); // its time stays
  const named = nameFor(does(form.target, form.what), !timer && !crossing && timed && clock(form.time));
  const ready = target && (crossing || (timer ? form.minutes || kept : timed && form.days.length > 0));
  async function save() {
    const [type, id] = form.target.split(':');
    const fade = Number(form.fadeMin) ? { transitionMs: form.fadeMin * 60000 } : {};
    const level = form.mode === 'manual' ? { mist: form.mist } : { targetHumidity: form.targetHumidity };
    const set = humid
      ? { on, ...(on && { mode: form.mode, ...level }) }
      : on
        ? { on: true, ...(form.brightness !== null && { brightness: form.brightness }), ...fade }
        : { on: false, ...fade };
    const days = DAYS.filter((day) => form.days.includes(day));
    const when = crossing
      ? { location: crossing }
      : timer
        ? form.minutes && { inMs: form.minutes * 60000 }
        : { time: form.time, ...(days.length < 7 && { days }) };
    const body = { name: form.name.trim() || named, actions: [{ [type]: id, set }] };
    if (when) body.when = when;
    const saved = automation
      ? await call('PATCH', `/automations/${automation.id}`, body)
      : await call('POST', '/automations', body);
    if (saved) onClose();
  }
  return (
    <Sheet
      from={from}
      opened={opened}
      onClose={onClose}
      title={form.name.trim() || named}
      onRename={(name) => {
        put('name')(name);
        return true;
      }}
      actions={[
        {
          label: automation ? 'Save changes' : 'Add automation',
          kind: 'primary',
          disabled: !ready,
          onClick: save,
        },
      ]}
    >
      <div className="panel-body editor">
        <section>
          <Choice
            label="When it runs"
            data={KINDS.map((kind) => ({ value: kind, label: kind }))}
            value={form.kind}
            onChange={put('kind')}
          />
          {crossing ? (
            <p className="helper">
              Runs when the iPhone app says you {crossing === 'leave' ? 'have left home' : 'are back home'}.
              Home is the place saved in the iPhone app.
            </p>
          ) : timer ? (
            <Choice
              label={kept ? `Rings at ${whenNext(automation.when.at)}, or in` : 'In'}
              data={choices([5, 10, 15, 30, 60, 120])}
              value={form.minutes}
              onChange={put('minutes')}
            />
          ) : (
            <>
              <TextInput
                id={`${id}-time`}
                type="time"
                size="lg"
                labelText="Time"
                value={form.time}
                onChange={put('time')}
              />
              <Choice
                multiple
                label={
                  <>
                    Days <span className="quiet">· {form.days.length ? daysText(form.days) : 'none'}</span>
                  </>
                }
                data={DAYS.map((day) => ({ value: day, label: titled(day) }))}
                value={form.days}
                onChange={put('days')}
              />
            </>
          )}
        </section>
        <section>
          <Ways
            label="What it does"
            data={['Switch on', 'Switch off']}
            value={form.what}
            onChange={put('what')}
          />
          <Choice label="Rooms" data={places} value={form.target} onChange={put('target')} />
          <Choice wide label="Or one light" data={lights} value={form.target} onChange={put('target')} />
          {humidifiers.length > 0 && (
            <Choice
              wide
              label="Or a humidifier"
              data={humidifiers}
              value={form.target}
              onChange={put('target')}
            />
          )}
          {on && humid && (
            <>
              <ModeSwitch value={form.mode} onChange={put('mode')} />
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
            <Ways
              label="Brightness"
              data={KEEPS}
              value={KEEPS[form.brightness === null ? 0 : 1]}
              onChange={(way) => put('brightness')(way === KEEPS[0] ? null : 100)}
            />
          )}
          {on && !humid && form.brightness !== null && (
            <Level
              label="Brightness"
              hint={(value) => `${value}%`}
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
        </section>
        {automation && (
          <section>
            <Confirm onConfirm={() => call('DELETE', `/automations/${automation.id}`).then(onClose)}>
              Delete
            </Confirm>
          </section>
        )}
      </div>
    </Sheet>
  );
}

/** The panel for one automation, or a new one. Made through the API with more than the form can show, it says
 *  what it does and offers Delete only: the form would lose the rest. */
function Editor({ snap, automation, ...panel }) {
  const [was] = useState(automation); // still shown while the panel closes on one just deleted
  const it = automation ?? was;
  if (!it || simple(it)) return <Form snap={snap} automation={it} {...panel} />;
  return (
    <Sheet {...panel} title={it.name} onRename={(name) => call('PATCH', `/automations/${it.id}`, { name })}>
      <div className="panel-body editor">
        <section>
          <p>{it.actions.map((action) => doesText(snap, action)).join('; ')}</p>
          <p className="helper">
            Made through the API, with more than this page can change. It can be paused or deleted here.
          </p>
        </section>
        <section>
          <Confirm onConfirm={() => call('DELETE', `/automations/${it.id}`).then(panel.onClose)}>
            Delete
          </Confirm>
        </section>
      </div>
    </Sheet>
  );
}

/** What the rows are put in order by: the time of day each shows. A timer that rings on a later day comes
 *  after all of today's, by when it rings, and one that no longer runs comes last. */
function order({ when }) {
  if (!when.at) return when.time ? `0 ${when.time}` : '2';
  const at = new Date(when.at);
  return daysAway(at) > 0 ? `1 ${at.toISOString()}` : `0 ${at.toTimeString().slice(0, 5)}`;
}

/** One automation on a line: when (large), on which days, what it does, when next, and its toggle. */
function Row({ snap, automation, onOpen }) {
  const { when, enabled, nextRunAt, lastRunAt, actions } = automation;
  const now = useNow(Boolean(when.at)); // by the second: once a timer's time has passed, its row says so
  const due = when.at && Date.parse(when.at) - now;
  const [run, hold, sent] = useHeld(enabled);
  const toggle = (checked) => {
    hold(checked);
    sent(call('PATCH', `/automations/${automation.id}`, { enabled: checked }));
  };
  const next = () => {
    if (when.location) return !run ? 'Paused' : lastRunAt ? `Last ran ${past(lastRunAt)}` : 'Has not run yet';
    if (!when.time && !when.at) return 'No longer runs';
    if (when.at && due <= 0) return 'Time passed';
    if (!run) return 'Paused';
    if (when.at) return `In ${duration(Math.max(due, 60000))}`;
    return nextRunAt && `Next: ${whenNext(nextRunAt)}`;
  };
  return (
    <ContainedListItem
      className={cx('timed', !run && 'off')}
      onClick={onOpen}
      action={
        <Toggle
          id={`run-${automation.id}`}
          size="sm"
          hideLabel
          labelText={`Run ${automation.name}`}
          toggled={run}
          onToggle={toggle}
        />
      }
    >
      <span className="timed-body">
        <span className="when">
          <span className="clock">
            {when.location
              ? kindOf(when).split(' ')[0]
              : when.at || when.time
                ? clock(when.at ?? when.time)
                : '–'}
          </span>
          {when.location ? (
            <span className="once">home</span>
          ) : when.at ? (
            <span className="once">Once</span>
          ) : (
            <span className="days" role="img" aria-label={daysText(when.days)}>
              {DAYS.map((day) => (
                <span key={day} className={cx((when.days ?? DAYS).includes(day) && 'set')}>
                  {day[0].toUpperCase()}
                </span>
              ))}
            </span>
          )}
        </span>
        <span className="what">
          <span className="name">{automation.name}</span>
          <span className="does">{actions.map((action) => doesText(snap, action)).join('; ')}</span>
          <span className="helper">{next()}</span>
        </span>
      </span>
    </ContainedListItem>
  );
}

/** A room that follows its sensor: what the sensor sees now, and the rule, changed right here. */
function Watched({ snap, room }) {
  const sensor = snap.devices.find((device) => isPresence(device) && room.deviceIds.includes(device.id));
  const lights = snap.devices.filter((device) => room.deviceIds.includes(device.id) && isLight(device));
  const someone = sensor.reachable && sensor.state.occupied === true;
  const here = lights.filter((light) => light.reachable);
  return (
    <Tile className="watched">
      <div className="head">
        <h3>{room.name}</h3>
        <span className={cx('status', someone && 'ok', !sensor.reachable && 'error')}>
          <Seen
            sensor={sensor}
            offAfterMs={here.some(isLit) && room.presence?.offAfterMs}
            off={here.length > 0 && !here.some(isLit) ? room.presence : undefined}
          />
        </span>
        <p>{[lights.map((light) => light.name).join(', '), count(lights)].filter(Boolean).join(' · ')}</p>
      </div>
      <Layer className="rule">
        <Presence key={room.id} room={room} devices={snap.devices} />
      </Layer>
    </Tile>
  );
}

/** Everything that runs by itself: rooms that follow their sensor, then what runs at a time. */
export function Automations({ snap }) {
  // What the panel is about ('new' or an automation's id), kept while it closes; `n`: a fresh form each time.
  const [panel, setPanel] = useState({ id: null, open: false, n: 0 });
  const opener = useRef(null); // the button that opened it, for the keyboard to go back to
  const edit = (id) => {
    opener.current = document.activeElement;
    setPanel(({ n }) => ({ id, open: true, n: n + 1 }));
  };
  const close = () => setPanel((old) => ({ ...old, open: false }));
  const automation = snap.automations.find(({ id }) => id === panel.id);
  const watched = snap.groups.filter((room) =>
    snap.devices.some((device) => isPresence(device) && room.deviceIds.includes(device.id)),
  );
  // What runs as the owner leaves home or comes back, apart from what runs at a time; and where they are now.
  const crossing = snap.automations.filter(({ when }) => when.location);
  const timed = snap.automations.filter(({ when }) => !when.location);
  const where = snap.home.location;
  const add = (kind) => (
    <Button kind={kind} size="md" renderIcon={Add} onClick={() => edit('new')}>
      New automation
    </Button>
  );
  return (
    <div className="narrow automations">
      <Live>
        <div className="page-head">
          <h1>Automations</h1>
          {add('primary')}
        </div>
        {watched.length > 0 && (
          <>
            <div className="section-head">
              <h2>Rooms that follow a sensor</h2>
            </div>
            <div className="watching">
              {watched.map((room) => (
                <Watched key={room.id} snap={snap} room={room} />
              ))}
            </div>
          </>
        )}
        {(crossing.length > 0 || where) && (
          <>
            <div className="section-head">
              <h2>Coming and going</h2>
              <span className={cx('status', where?.event === 'arrive' && 'ok')}>
                {where
                  ? `${where.event === 'leave' ? 'Away' : 'Home'} since ${past(where.at)}`
                  : 'The iPhone app has not said yet'}
              </span>
            </div>
            {crossing.length > 0 ? (
              <ContainedList className="timed-list" kind="on-page">
                {crossing
                  .toSorted((a, b) => b.when.location.localeCompare(a.when.location))
                  .map((each) => (
                    <Row key={each.id} snap={snap} automation={each} onOpen={() => edit(each.id)} />
                  ))}
              </ContainedList>
            ) : (
              <Tile className="none">
                <p>Nothing runs when you leave home or come back yet.</p>
                {add('tertiary')}
              </Tile>
            )}
          </>
        )}
        <div className="section-head">
          <h2>At a time</h2>
        </div>
        {timed.length > 0 ? (
          <ContainedList className="timed-list" kind="on-page">
            {timed
              .toSorted((a, b) => order(a).localeCompare(order(b)))
              .map((each) => (
                <Row key={each.id} snap={snap} automation={each} onOpen={() => edit(each.id)} />
              ))}
          </ContainedList>
        ) : (
          <Tile className="none">
            <p>Nothing runs at a set time yet. Switch lights on or off at a time of day, or after a timer.</p>
            {add('tertiary')}
          </Tile>
        )}
      </Live>
      <Editor
        key={panel.n}
        snap={snap}
        automation={automation}
        from={opener}
        opened={panel.open && (panel.id === 'new' || Boolean(automation))}
        onClose={close}
      />
    </div>
  );
}
