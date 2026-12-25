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
import { createPortal } from 'react-dom';
import {
  call,
  clock,
  count,
  duration,
  isButton,
  isDoor,
  isLight,
  isLit,
  isPresence,
  PRESETS,
  pressed,
  pressedParts,
  presses,
} from './api.js';
import './automations.scss';
import { Collections } from './Collections.jsx';
import { Choice, Confirm, Level, Live, PresetRow, Sheet, useHeld } from './controls.jsx';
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
/** What the form can show of a step. */
const SIMPLE = ['on', 'brightness', 'kelvin', 'transitionMs', 'mode', 'targetHumidity', 'mist'];
/** What a step does. "On and off" is a button's: off where any of what it reaches is on, on where none is.
 *  "Brighter" and "Dimmer" are a knob's turns, a button's too: the lights that are on, moved from where each is. */
const TURNS = 'On and off';
const MOVES = { Brighter: 1, Dimmer: -1 };
/** What only a step for a scene collection does: pick it (its lights blink), go a scene on or back in it, or
 *  keep its lights as a new scene at its end. `PICKED`: the collection a press's button has picked. */
const PICK = 'Pick it';
const STEPS = { 'Next scene': 'next', 'Previous scene': 'previous' };
const KEEP = 'Keep as a scene';
const OWN = [PICK, ...Object.keys(STEPS), KEEP];
const PICKED = 'collection:picked';
const bare = ({ set, toggle, dim, scene, keep }) =>
  !toggle && !dim && !scene && !keep && Object.keys(set).length === 0;
const HOW = {
  'Next scene': 'next scene',
  'Previous scene': 'previous scene',
  [KEEP]: 'kept as a scene',
  'Switch on': 'on',
  'Switch off': 'off',
  [TURNS]: 'on and off',
  Brighter: 'brighter',
  Dimmer: 'dimmer',
};
/** A light switched on keeps the brightness it was last at, or is given one. */
const KEEPS = ['Keep brightness', 'Set brightness'];
/** And the colours it had, a random scene (colours picked anew each time, for the lights that take them), or
 *  a white: one of the presets. */
const LOOKS = ['Keep colours', 'Random scene', 'White'];
/** The preset a step's white and brightness are, if they are one. */
const presetOf = ({ kelvin, brightness }) =>
  PRESETS.find(([, white, level]) => white === kelvin && level === brightness);
const NEW = {
  name: '',
  kind: 'At a time',
  time: '07:00',
  days: DAYS,
  minutes: '30',
  target: 'group:all',
  what: 'Switch on',
  brightness: 100,
  by: 10, // percent of full each time: "Brighter" and "Dimmer"
  scene: false,
  kelvin: null, // none: no white is set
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

/** What one step does: "Office on · 60% · fades over 15 min", "Shows Evening". */
function doesText(snap, step) {
  const { group, device, collection, set, toggle, scene, dim, keep } = step;
  const saved = (id) => snap.scenes.find((each) => each.id === id)?.name ?? 'a deleted scene';
  const kind = collection ? 'collections' : group ? 'groups' : 'devices';
  const it =
    collection === 'picked'
      ? { name: 'Where picked' }
      : group === 'all'
        ? { name: 'Whole home' }
        : snap[kind].find((each) => each.id === (collection ?? group ?? device));
  if (collection) {
    const name = it?.name ?? 'A deleted collection';
    if (bare(step)) return `Picks ${name}`;
    if (keep) return `${name} ${HOW[KEEP]}`;
    if (scene !== 'random' && scene) return `${name} ${scene} scene`;
  } else {
    if (keep) return `Keeps the lights in ${saved(keep)}`;
    if (scene && scene !== 'random') return `Shows ${saved(scene)}`;
  }
  const moves = dim && `${dim > 0 ? 'brighter' : 'dimmer'} by ${Math.abs(dim)}%`;
  const how = moves || (toggle ? HOW[TURNS] : set.on === false ? 'off' : 'on');
  const words = [`${it?.name ?? 'A removed light'} ${how}`];
  const preset = set.on !== false && presetOf(set)?.[0]; // a preset says its brightness too
  if (preset) words.push(preset);
  if (set.on !== false && !preset && set.brightness) words.push(`${set.brightness}%`);
  if (set.on !== false && !preset && set.kelvin) words.push(`${set.kelvin} K`);
  if (set.on !== false && scene) words.push('random scene');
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

/** An automation as the form holds it, or `fresh` for a new one. A timer keeps its time unless a new one is
 *  picked. */
function formOf(automation, fresh = NEW) {
  if (!automation) return fresh;
  const { name, when, actions } = automation;
  const [{ group, device, collection, set, toggle, scene, dim, keep }] = actions;
  const moves = dim && (dim > 0 ? 'Brighter' : 'Dimmer');
  const stepped = Object.keys(STEPS).find((each) => STEPS[each] === scene);
  const own = collection && (keep ? KEEP : (stepped ?? (bare(actions[0]) && PICK)));
  return {
    name,
    kind: kindOf(when),
    time: when.time ?? '07:00',
    days: when.days ?? DAYS,
    minutes: when.at ? '' : '30',
    target: collection ? `collection:${collection}` : group ? `group:${group}` : `device:${device}`,
    what: own || moves || (toggle ? TURNS : set.on === false ? 'Switch off' : 'Switch on'),
    brightness: set.brightness ?? null, // none: each light comes on as bright as it was
    by: Math.abs(dim ?? NEW.by),
    scene: scene === 'random',
    kelvin: set.kelvin ?? null,
    fadeMin: String((set.transitionMs ?? 0) / 60000),
    mode: set.mode ?? NEW.mode,
    targetHumidity: set.targetHumidity ?? NEW.targetHumidity,
    mist: set.mist ?? NEW.mist,
  };
}

/** Whether the form can show an automation whole, so that saving it unchanged changes nothing: one step that
 *  switches, dims and fades, with a white only where it switches on and is no random scene; or one that moves
 *  the brightness and sets nothing; or one of a scene collection's own. One that shows a saved scene, or keeps
 *  the lights in one, it cannot. */
const simple = ({ when, actions }) => {
  const [{ set, scene, dim, keep, collection }] = actions;
  const keys = Object.keys(set);
  return (
    Boolean(when.time || when.at || when.location || when.button) &&
    actions.length === 1 &&
    (!keep || Boolean(collection)) &&
    (!scene || scene === 'random' || Boolean(collection)) &&
    keys.every((key) => SIMPLE.includes(key)) &&
    (!dim || keys.length === 0) &&
    (!set.kelvin || (set.on === true && !scene))
  );
};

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

/** A new automation or a saved one in the panel, every choice in view, Save at its foot. `press`: the press
 *  of a button (`{button, press}`) a new one is to run at; one that runs at a press keeps to it. */
function Form({ snap, automation, press, opened, onClose, from }) {
  const id = useId();
  const trigger = press ?? (automation?.when.button ? automation.when : null);
  const button = trigger && snap.devices.find((device) => device.id === trigger.button);
  const rooms = snap.groups.filter((group) => group.deviceIds.length > 0);
  const places = [{ id: 'all', name: 'Whole home' }, ...rooms].map(({ id, name }) => ({
    value: `group:${id}`,
    label: name,
  }));
  const tops = snap.devices.filter((device) => !device.parent);
  const pick = (list) => list.map((device) => ({ value: `device:${device.id}`, label: device.name }));
  const lights = pick(tops.filter(isLight));
  const humidifiers = pick(tops.filter((device) => device.kind === 'humidifier'));
  // The scene collections; a press may also be for the one its button has picked.
  const collections = [
    ...(trigger && snap.collections.length > 0 ? [{ value: PICKED, label: 'Where picked' }] : []),
    ...snap.collections.map(({ id, name }) => ({ value: `collection:${id}`, label: name })),
  ];
  const labelOf = (value) =>
    [...places, ...collections, ...lights, ...humidifiers].find((each) => each.value === value)?.label;
  // One that dresses its lights in a random scene, or sets a white, is named for that.
  const does = ({ target, what, scene, kelvin, brightness }) => {
    if (what === PICK) return `Picks ${labelOf(target)}`;
    const white = kelvin && (presetOf({ kelvin, brightness })?.[0].toLowerCase() ?? 'white');
    const look = scene ? 'random scene' : white;
    return `${labelOf(target)} ${look ? (what === TURNS ? `${look} or off` : look) : HOW[what]}`;
  };
  const [form, setForm] = useState(() => {
    // A press starts as the switch of the button's own room, its lights coming on as bright as they were; a
    // knob's turn as that room brighter or dimmer.
    const own = rooms.find((room) => room.deviceIds.includes(trigger?.button))?.id ?? 'all';
    const what = { rotate_right: 'Brighter', rotate_left: 'Dimmer' }[trigger?.press] ?? TURNS;
    const fresh = trigger ? { ...NEW, what, brightness: null, target: `group:${own}` } : NEW;
    const saved = formOf(automation, fresh);
    if (!automation) return saved;
    // A name it would have been given anyway was never typed: it goes on following what is chosen. The time
    // in one is as this device writes it, or as the server does.
    const step = does(saved);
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
  const moves = MOVES[form.what]; // 1 or -1: it moves the brightness, and switches nothing
  const own = OWN.includes(form.what); // a scene collection's own: it sets nothing
  const on = !moves && !own && form.what !== 'Switch off';
  const target = labelOf(form.target); // none: removed meanwhile
  const timed = /^\d\d:\d\d$/.test(form.time); // a whole time: the field is empty until it is one
  const kept = timer && !form.minutes && Date.parse(automation?.when.at) > Date.now(); // its time stays
  const atTime = !trigger && !timer && !crossing && timed;
  const dressed = on && !humid && form.scene; // lights switched on in a random scene
  const white = on && !humid && !form.scene && form.kelvin; // or in a white
  const named = nameFor(does({ ...form, scene: dressed, kelvin: white }), atTime && clock(form.time));
  // Every way there is for a press; at a time, on and off only, and whatever else a saved one does.
  const all = [TURNS, 'Switch on', 'Switch off', ...Object.keys(MOVES)];
  const plain = trigger ? all : all.filter((each) => ['Switch on', 'Switch off', form.what].includes(each));
  // And for a scene collection, what only it does; the one a button has picked is not picked again.
  const fits = (what, target) =>
    !OWN.includes(what) || (target.startsWith('collection:') && !(what === PICK && target === PICKED));
  const ways = [...plain, ...OWN].filter((each) => fits(each, form.target));
  // What is aimed elsewhere keeps what it does where that can be done there.
  const aim = (target) =>
    setForm((old) => ({ ...old, target, ...(!fits(old.what, target) && { what: plain[0] }) }));
  // A humidifier has no brightness to move: what was aimed at one is aimed at the whole home.
  const choose = (what) =>
    setForm((old) => {
      const lost = MOVES[what] && humidifiers.some((each) => each.value === old.target);
      return { ...old, what, ...(lost && { target: 'group:all' }) };
    });
  const look = (way) =>
    setForm((old) => {
      const [, kelvin, brightness] = PRESETS.find(([name]) => name === 'Bright');
      if (way === LOOKS[2]) return { ...old, scene: false, kelvin, brightness };
      return { ...old, scene: way === LOOKS[1], kelvin: null };
    });
  const preset = (name) => {
    const [, kelvin, brightness] = PRESETS.find(([each]) => each === name);
    setForm((old) => ({ ...old, kelvin, brightness }));
  };
  const ready =
    target && (trigger || crossing || (timer ? form.minutes || kept : timed && form.days.length > 0));
  async function save() {
    const [type, id] = form.target.split(':');
    const fade = Number(form.fadeMin) ? { transitionMs: form.fadeMin * 60000 } : {};
    const level = form.mode === 'manual' ? { mist: form.mist } : { targetHumidity: form.targetHumidity };
    const lit = {
      on: true,
      ...(form.brightness !== null && { brightness: form.brightness }),
      ...(white && { kelvin: form.kelvin }),
      ...fade,
    };
    const set = moves
      ? {}
      : humid
        ? { on, ...(on && { mode: form.mode, ...level }) }
        : on
          ? lit
          : { on: false, ...fade };
    const days = DAYS.filter((day) => form.days.includes(day));
    const when = trigger
      ? { button: trigger.button, press: trigger.press }
      : crossing
        ? { location: crossing }
        : timer
          ? form.minutes && { inMs: form.minutes * 60000 }
          : { time: form.time, ...(days.length < 7 && { days }) };
    const step = { [type]: id, set: own ? {} : set, ...(form.what === TURNS && { toggle: true }) };
    if (STEPS[form.what]) step.scene = STEPS[form.what];
    if (form.what === KEEP) step.keep = 'new';
    if (moves) step.dim = moves * form.by;
    if (dressed) step.scene = 'random';
    const body = { name: form.name.trim() || named, actions: [step] };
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
          {trigger ? (
            <div className="trigger">
              <span>When it runs</span>
              <p>
                {button?.name ?? 'A removed button'} · {pressed(trigger.press, button)}
              </p>
            </div>
          ) : (
            <Choice
              label="When it runs"
              data={KINDS.map((kind) => ({ value: kind, label: kind }))}
              value={form.kind}
              onChange={put('kind')}
            />
          )}
          {trigger ? null : crossing ? (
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
          {ways.length > 3 ? (
            <Choice
              label="What it does"
              data={ways.map((each) => ({ value: each, label: each }))}
              value={form.what}
              onChange={choose}
            />
          ) : (
            <Ways label="What it does" data={ways} value={form.what} onChange={choose} />
          )}
          {moves && (
            <Level
              label="How much"
              hint={(value) => `${value}% each time`}
              min={1}
              max={50}
              value={form.by}
              onSend={put('by')}
            />
          )}
          {own && (
            <p className="helper">
              {form.what === PICK
                ? 'Its lights that are on dip and come back, twice. What this button’s other presses do “where picked” is then done there.'
                : form.what === KEEP
                  ? 'The lights it switches, as they are now, become a new scene at its end. They dip to say so.'
                  : 'One scene on or back in the collection. The first step starts from the lights as they are: back from the first scene is that look again, and back from it is off.'}
            </p>
          )}
          <Choice label="Rooms" data={places} value={form.target} onChange={aim} />
          {collections.length > 0 && (
            <Choice label="Or a scene collection" data={collections} value={form.target} onChange={aim} />
          )}
          <Choice wide label="Or one light" data={lights} value={form.target} onChange={aim} />
          {humidifiers.length > 0 && !moves && (
            <Choice wide label="Or a humidifier" data={humidifiers} value={form.target} onChange={aim} />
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
          {on && !humid && (
            <Choice
              label="Colours"
              data={LOOKS.map((each) => ({ value: each, label: each }))}
              value={LOOKS[form.scene ? 1 : form.kelvin ? 2 : 0]}
              onChange={look}
            />
          )}
          {dressed && (
            <p className="helper">New colours each time it runs, on the lights that take colour.</p>
          )}
          {white && <PresetRow chosen={presetOf(form)?.[0]} onChoose={preset} />}
          {!humid && !moves && !own && (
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

/** The panel for one automation, or a new one. One that does more than the form can show (made through the
 *  API, or one that shows a saved scene or keeps the lights in one) says what it does and offers Delete only:
 *  the form would lose the rest. */
function Editor({ snap, automation, ...panel }) {
  const [was] = useState(automation); // still shown while the panel closes on one just deleted
  const it = automation ?? was;
  if (!it || simple(it)) return <Form snap={snap} automation={it} {...panel} />;
  const scenes = it.actions.some(({ scene, keep }) => keep || (scene && scene !== 'random'));
  const does = it.actions.map((action) => doesText(snap, action)).join('; ');
  return (
    <Sheet {...panel} title={it.name} onRename={(name) => call('PATCH', `/automations/${it.id}`, { name })}>
      <div className="panel-body editor">
        <section>
          {/* One named for what it does says that once, at its title. */}
          {does !== it.name && <p>{does}</p>}
          <p className="helper">
            {scenes
              ? 'The scene itself is changed under its room’s scenes. This can be paused or deleted here.'
              : 'Made through the API, with more than this page can change. It can be paused or deleted here.'}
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
    if (when.location || when.button)
      return !run ? 'Paused' : lastRunAt ? `Last ran ${past(lastRunAt)}` : 'Has not run yet';
    if (!when.time && !when.at) return 'No longer runs';
    if (when.at && due <= 0) return 'Time passed';
    if (!run) return 'Paused';
    if (when.at) return `In ${duration(Math.max(due, 60000))}`;
    return nextRunAt && `Next: ${whenNext(nextRunAt)}`;
  };
  const does = actions.map((action) => doesText(snap, action)).join('; ');
  // A press in its button's words: "Turn left", "Press once"; of a key of several, "Key 1" and "Press once".
  const button = when.button && snap.devices.find((device) => device.id === when.button);
  const said = when.button ? pressedParts(when.press, button) : [];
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
            {when.button
              ? said[0]
              : when.location
                ? kindOf(when).split(' ')[0]
                : when.at || when.time
                  ? clock(when.at ?? when.time)
                  : '–'}
          </span>
          {when.button ? (
            <span className="once">{said[1]}</span>
          ) : when.location ? (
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
          {/* One named for what it does says that once. */}
          {does !== automation.name && <span className="does">{does}</span>}
          <span className="helper">{next()}</span>
        </span>
      </span>
    </ContainedListItem>
  );
}

/**
 * A button's presses as rows: what each runs, or that it does nothing yet, and a tap sets that up or changes
 * it. In the button's own panel, and under Automations with the button's name over them (`label`).
 */
export function Presses({ snap, button, label }) {
  const [panel, setPanel] = useState({ id: null, press: null, open: false, n: 0 });
  const opener = useRef(null);
  const edit = (press, id = 'new') => {
    opener.current = document.activeElement;
    setPanel(({ n }) => ({ id, press, open: true, n: n + 1 }));
  };
  const automation = snap.automations.find(({ id }) => id === panel.id);
  const own = snap.automations.filter(({ when }) => when.button === button.id);
  const runs = (press) => own.filter(({ when }) => when.press === press);
  // The presses it has words for, and any other one of its automations waits for: none is left without a row.
  const rows = [...new Set([...presses(button), ...own.map(({ when }) => when.press)])];
  // The scene collection it has picked: where its presses for "where picked" are done now.
  const picked = snap.collections.find(({ pickedBy }) => pickedBy.includes(button.id));
  const now = picked && `Picked: ${picked.name}`;
  return (
    <>
      {now && !label && <p className="helper">{now}</p>}
      <ContainedList
        className="timed-list"
        kind="on-page"
        label={label && [label, now].filter(Boolean).join(' · ')}
      >
        {rows.flatMap((press) => {
          const set = runs(press);
          const [verb, how] = pressedParts(press, button);
          if (set.length > 0)
            return set.map((each) => (
              <Row key={each.id} snap={snap} automation={each} onOpen={() => edit(press, each.id)} />
            ));
          return (
            <ContainedListItem key={press} className="timed off" onClick={() => edit(press)}>
              <span className="timed-body">
                <span className="when">
                  <span className="clock">{verb}</span>
                  <span className="once">{how}</span>
                </span>
                <span className="what">
                  <span className="name">Does nothing yet</span>
                  <span className="helper">Tap to choose what it does</span>
                </span>
              </span>
            </ContainedListItem>
          );
        })}
      </ContainedList>
      {/* Over the page, not inside the button's own panel, where these rows may be; and on the page's own
          layer, so its tiles are shaded as in any other panel. */}
      {createPortal(
        <Layer level={0}>
          <Editor
            key={panel.n}
            snap={snap}
            automation={automation}
            press={panel.id === 'new' ? { button: button.id, press: panel.press } : undefined}
            from={opener}
            opened={panel.open && (panel.id === 'new' || Boolean(automation))}
            onClose={() => setPanel((old) => ({ ...old, open: false }))}
          />
        </Layer>,
        document.body,
      )}
    </>
  );
}

/** A room that follows its sensors: what they see now, and the rule, changed right here. Of several, the
 *  one that sees someone speaks for the room, else one that says no one, else the first; one that sees
 *  people before a door, whose words are a door's. */
function Watched({ snap, room }) {
  const sensors = snap.devices
    .filter((device) => isPresence(device) && room.deviceIds.includes(device.id))
    .toSorted((one, other) => isDoor(one) - isDoor(other));
  const sees = (each) => each.reachable && each.state.occupied === true;
  const says = (each) => each.reachable && typeof each.state.occupied === 'boolean';
  const sensor = sensors.find(sees) ?? sensors.find(says) ?? sensors[0];
  const lights = snap.devices.filter((device) => room.deviceIds.includes(device.id) && isLight(device));
  const someone = sees(sensor);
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

/** Everything that runs by itself: rooms that follow their sensor, what each button's presses run, what runs
 *  as the owner comes and goes, then what runs at a time. */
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
  const buttons = snap.devices.filter(isButton);
  // One that waits for a press is with its button; where that is no button any more, it is still listed.
  const withButton = ({ when }) => buttons.some((button) => button.id === when.button);
  const timed = snap.automations.filter((each) => !each.when.location && !withButton(each));
  const roomOf = ({ id }) => snap.groups.find((room) => room.deviceIds.includes(id))?.name;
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
        {(buttons.length > 0 || snap.collections.length > 0) && <Collections snap={snap} />}
        {buttons.length > 0 && (
          <>
            <div className="section-head">
              <h2>Buttons</h2>
            </div>
            <div className="watching">
              {buttons.map((button) => (
                <div key={button.id}>
                  <Presses
                    snap={snap}
                    button={button}
                    label={[button.name, roomOf(button)].filter(Boolean).join(' · ')}
                  />
                </div>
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
