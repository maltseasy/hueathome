import { Add, ArrowLeft, MagicWandFilled, PlayFilledAlt, StopFilledAlt } from '@carbon/icons-react';
import {
  Button,
  ContentSwitcher,
  IconButton,
  InlineLoading,
  InlineNotification,
  Switch,
  TextArea,
  TextInput,
  Toggle,
} from '@carbon/react';
import chroma from 'chroma-js';
import { useEffect, useId, useRef, useState } from 'react';
import { byName, call, isLight } from './api.js';
import { Confirm, Level, useHeld } from './controls.jsx';
import { Colour, Controls, partName } from './LightSheet.jsx';
import { cx, glow } from './look.jsx';
import { Words } from './Tile.jsx';

const titled = (word) => word[0].toUpperCase() + word.slice(1).replaceAll('_', ' ');
/** A look as lights that show it, for `glow`: one for each colour of a ring. */
const showing = ({ color, kelvin, segments }) =>
  (segments ?? [color]).map((hex) => ({ reachable: true, state: { on: true, kelvin, color: hex } }));
/** What a scene looks like: its palette, or without one what its lights show. */
const looks = ({ colors, lights }) =>
  colors.length > 0
    ? colors.flatMap((color) => showing({ color }))
    : lights.filter(({ set }) => set.on !== false).flatMap(({ set }) => showing(set));
/** Whether a look runs an effect: `none` is kept in a look to end one that runs, and is none. */
const lively = (set) => Boolean(set.effect) && set.effect !== 'none';
/** A ring's colours in words: how many there are, or "Colour" where they are all the one. */
const several = (segments) => (new Set(segments).size > 1 ? `${new Set(segments).size} colours` : 'Colour');
/** A look in a few words: "Colour · 80%", "2,700 K · 40%", "Off". */
function said(set) {
  if (set.on === false) return 'Off';
  const look = lively(set)
    ? titled(set.effect)
    : set.segments
      ? several(set.segments)
      : set.kelvin
        ? `${set.kelvin.toLocaleString()} K`
        : set.color && 'Colour';
  return [look, set.brightness && `${set.brightness}%`].filter(Boolean).join(' · ') || 'On';
}

/** A scene as a tile in its colours: its square button shows it on the lights (or, while its colours move,
 *  stops them), and a tap anywhere else opens it to change. */
function SceneTile({ scene, onOpen, picked }) {
  const [moving, hold, sent] = useHeld(scene.playing);
  const colours = glow(looks(scene));
  const press = (event) => {
    event.stopPropagation(); // not also a tap on the tile
    hold(!moving);
    sent(call('POST', `/scenes/${scene.id}/${moving ? 'stop' : 'play'}`));
  };
  // Under its name: that it moves, and the words it was made from.
  const about = [scene.dynamic && 'Moves', scene.about].filter(Boolean);
  return (
    <div
      className={cx('home-tile', 'scene', colours['--solid'] && 'on', picked && 'picked')}
      style={{ ...colours, '--level': 100 }}
      onClick={onOpen}
    >
      <button type="button" className="home-tile__open" aria-label={`${scene.name}: change the scene`} />
      <div className="home-tile__top">
        <IconButton
          className="power on"
          kind="ghost"
          size="lg"
          align="bottom-start"
          label={`${scene.name}: ${moving ? 'stop' : 'show on the lights'}`}
          onClick={press}
        >
          {moving ? <StopFilledAlt size={20} /> : <PlayFilledAlt size={20} />}
        </IconButton>
        <span className="home-tile__level" aria-hidden="true">
          {scene.playing ? 'Moving' : ''}
        </span>
      </div>
      <Words name={scene.name} about={about.join(' · ')} aria-hidden="true" />
      {colours['--band'] && <div className="home-tile__bar" />}
    </div>
  );
}

/** The scenes of a room, or of the whole home (`all`): a tile each and, with `add`, one to make another. */
export function Scenes({ snap, group, open, picked, add = false }) {
  const scenes = snap.scenes.filter((scene) => scene.group === group).sort(byName);
  if (!add && scenes.length === 0) return null;
  return (
    <div className="home-room__tiles scenes">
      {scenes.map((scene) => (
        <SceneTile
          key={scene.id}
          scene={scene}
          onOpen={() => open({ scene: scene.id })}
          picked={picked === scene.id}
        />
      ))}
      {add && (
        <button type="button" className="home-tile scene-new" onClick={() => open({ scene: 'new', group })}>
          <Add size={24} />
          <span className="home-tile__name">New scene</span>
        </button>
      )}
    </div>
  );
}

/** The colours a scene is to be made of: up to five, each changed in the colour field once tapped. */
function Palette({ colors, onChange }) {
  const [at, setAt] = useState(null);
  const add = () => {
    onChange([...colors, ['#ff7a3d', '#ffc37a', '#b06bff', '#2f6bff', '#19c37d'][colors.length]]);
    setAt(colors.length);
  };
  const drop = () => {
    onChange(colors.filter((_, n) => n !== at));
    setAt(null);
  };
  return (
    <div className="palette">
      <p className="caption">Colours</p>
      <p className="helper">Up to five. With none, they are chosen to suit what you wrote.</p>
      <div className="swatches">
        {colors.map((hex, n) => (
          <button
            key={n}
            type="button"
            className="swatch"
            style={{ '--swatch': hex }}
            aria-label={`Colour ${n + 1}`}
            aria-pressed={at === n}
            onClick={() => setAt(at === n ? null : n)}
          />
        ))}
        {colors.length < 5 && (
          <button type="button" className="swatch add" aria-label="Add a colour" onClick={add}>
            <Add size={20} />
          </button>
        )}
      </div>
      {colors[at] && (
        <>
          <Colour
            value={colors[at]}
            onPick={(hex) => onChange(colors.map((each, n) => (n === at ? hex : each)))}
          />
          <Button kind="ghost" size="sm" onClick={drop}>
            Remove this colour
          </Button>
        </>
      )}
    </div>
  );
}

const BLANK = { name: '', about: '', colors: [], lights: [], brightness: 100, dynamic: null };
/** What a light shows is one of these, as the server keeps it. */
const LOOKS = ['segments', 'effect', 'color', 'kelvin'];
const unlooked = (set) => Object.fromEntries(Object.entries(set).filter(([key]) => !LOOKS.includes(key)));
const writable = (capability) => Boolean(capability) && capability.access !== 'r';
/** Whether a set gives its light a look of its own: a white, a colour, a ring or an effect, and not "off". */
const looked = (set) =>
  Boolean(set) && set.on !== false && LOOKS.some((key) => set[key] && set[key] !== 'none');
/** A look with a change to it: a new white, colour, ring or effect takes the place of the one there was.
 *  An effect set to none stays in the look, so that it ends the effect on the light. */
function relook(set, change) {
  const next = { ...(looked(change) ? unlooked(set) : set), ...change };
  delete next.on;
  return next;
}
/** A look as its light can take it: without what it cannot be sent, a white within its range. */
function suited({ capabilities }, set) {
  const fits = ([key]) => key === 'on' || writable(capabilities[key]);
  const next = Object.fromEntries(Object.entries(set).filter(fits));
  const { min = next.kelvin, max = next.kelvin } = capabilities.kelvin ?? {};
  if (next.kelvin) next.kelvin = Math.min(Math.max(next.kelvin, min), max);
  return next;
}
/** A light as it is now, as a look; and a look as the state the controls show. */
function asItIs(light) {
  const { brightness, effect, segments, kelvin, color } = light.state;
  const look = lively(light.state)
    ? { effect }
    : segments
      ? { segments }
      : kelvin
        ? { kelvin }
        : color
          ? { color }
          : {};
  return suited(light, { ...(brightness && { brightness }), ...look });
}
const asState = (set) => ({
  on: true,
  brightness: set.brightness ?? 100,
  kelvin: set.kelvin ?? null,
  // A white, or a ring, as a colour too: the colour field and a ring's untouched segments start from it.
  color: set.color ?? (set.kelvin ? chroma.temperature(set.kelvin).hex() : set.segments?.[0]) ?? null,
  segments: set.segments ?? null,
  effect: set.effect ?? 'none',
  speed: set.speed ?? 50,
});
const PLACES = ['lit', 'off', 'left'];

/**
 * The scene builder, in the panel: a name; a few words and colours from which the scene writer makes a look
 * for every light of the room, each as its light can show it; or the lights as they are now. A tap on a light
 * sets its look by hand: lit, off, or left as it is, and what it shows, seen on the light as it is set. What
 * the builder holds is tried on the lights, and kept once saved.
 */
export function SceneBody({ snap, it, open }) {
  const { scene, group } = it;
  const id = useId();
  const [draft, setDraft] = useState({ ...BLANK, ...scene });
  const change = (patch) => setDraft((was) => ({ ...was, ...patch }));
  const [busy, setBusy] = useState(null); // which request is on its way
  const run = async (what, request) => {
    if (busy) return undefined;
    setBusy(what);
    try {
      return await request();
    } finally {
      setBusy(null);
    }
  };
  const { about, colors, lights, brightness, dynamic } = draft;
  const name = draft.name.trim();
  const writer = snap.integrations.find((each) => each.id === 'claude');
  const fill = async (path, body) => change((await call('POST', path, body)) ?? {});
  const save = async () => {
    const body = { name, group, about: about.trim(), colors, lights: kept, brightness, dynamic };
    const path = scene ? `/scenes/${scene.id}` : '/scenes';
    if (await call(scene ? 'PATCH' : 'POST', path, body)) open({ group });
  };
  // Every light a scene of this room may set, a lamp before its parts; and of the looks, those of lights still here.
  const room = snap.groups.find((each) => each.id === group);
  const mine = (each) =>
    group === 'all' ? each.kind === 'light' : isLight(each) && room?.deviceIds.includes(each.id);
  const tops = snap.devices.filter((each) => !each.parent && mine(each)).sort(byName);
  const partsOf = (top) => snap.devices.filter((each) => each.parent === top.id);
  const all = tops.flatMap((top) => [top, ...partsOf(top)]);
  // A lamp's part by what it is ("Ring"): it comes right after its lamp.
  const lampOf = (light) => tops.find((each) => each.id === light.parent);
  const nameOf = (light) =>
    lampOf(light) ? partName({ ...lampOf(light), parts: partsOf(lampOf(light)) }, light) : light.name;
  const kept = lights.filter(({ device }) => all.some((each) => each.id === device));
  const lookOf = (light) => kept.find((each) => each.device === light.id)?.set;
  const [editing, setEditing] = useState(null);
  const edited = all.find((each) => each.id === editing);
  const look = edited && lookOf(edited);
  const title = edited && [lampOf(edited)?.name, nameOf(edited)].filter(Boolean).join(' · ');
  const editor = useRef(null);
  // In braces: a newer browser's scrollIntoView answers with a promise, which an effect must not hand back.
  useEffect(() => {
    editor.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [editing]);
  /**
   * Gives one light its look (none: it is left as it is), and shows it on the light. `edit` is what was
   * changed about it. A lamp and its parts are one thing: a lamp that goes off takes its parts' looks along,
   * a new look of its own covers theirs (one it has switched off stays off), a part that is given a look
   * takes the lamp's own away, and a part that is lit lights its lamp.
   */
  const put = (light, set, edit = set) => {
    const next = set && suited(light, set);
    const [off, fresh] = [next?.on === false, looked(edit)];
    const parts = all.filter((each) => each.parent === light.id).map((each) => each.id);
    const others = kept.flatMap((each) => {
      if (each.device === light.id) return [];
      if (parts.includes(each.device) && (off || (fresh && each.set.on !== false))) return [];
      if (each.device === light.parent && next && !off) {
        if (each.set.on === false) return [];
        if (fresh) return [{ ...each, set: unlooked(each.set) }];
      }
      return [each];
    });
    change({ lights: next ? [...others, { device: light.id, set: next }] : others });
    return next && call('POST', '/scenes/try', { lights: [{ device: light.id, set: next }], brightness });
  };
  /** Lit, off, or left as it is. One switched off keeps its look for when it is lit again. */
  const place = (light, where) => {
    const { on, ...look } = lookOf(light) ?? {};
    if (where === 'left') return put(light, null);
    if (where === 'off') return put(light, { ...look, on: false });
    return put(light, lookOf(light) ? look : asItIs(light));
  };
  const waits = (what, words) => busy === what && <InlineLoading description={words} />;
  return (
    <div className="panel-body sheet scene-builder">
      <Button kind="ghost" size="sm" className="sheet-back" onClick={() => open({ group })}>
        <ArrowLeft size={16} />
        {it.about}
      </Button>
      <section>
        <TextInput
          id={`${id}-name`}
          labelText="Name"
          maxLength={32}
          value={draft.name}
          onChange={(event) => change({ name: event.currentTarget.value })}
        />
      </section>
      {writer && (
        <section>
          <h3 className="label">Describe it</h3>
          <TextArea
            id={`${id}-about`}
            labelText="What should it look like?"
            placeholder="A slow sunset: warm and low by the sofa, the ceiling off"
            rows={3}
            maxCount={500}
            value={about}
            onChange={(event) => change({ about: event.currentTarget.value })}
          />
          <Palette colors={colors} onChange={(next) => change({ colors: next })} />
          {writer.status === 'ok' ? (
            <div className="scene-actions">
              <Button
                kind="primary"
                size="md"
                renderIcon={MagicWandFilled}
                disabled={!about.trim() || Boolean(busy)}
                onClick={() =>
                  run('write', () => fill('/scenes/draft', { group, about: about.trim(), colors }))
                }
              >
                Write the scene
              </Button>
              {waits('write', 'Working out a look for each light…')}
            </div>
          ) : (
            <InlineNotification
              kind="info"
              lowContrast
              hideCloseButton
              subtitle={`${writer.message} It is under Claude in Settings.`}
            />
          )}
        </section>
      )}
      <section>
        <h3 className="label">Lights</h3>
        <p className="helper">
          {kept.length === 0 && 'Nothing yet. '}
          {writer ? 'Have the scene written, take' : 'Take'} the lights as they are, or tap a light to set it.
        </p>
        <div className="home-room__tiles scene-looks">
          {all.map((light) => {
            const set = lookOf(light);
            const lit = set && set.on !== false;
            return (
              <button
                type="button"
                key={light.id}
                className={cx('home-tile', lit && 'on', !set && 'left', editing === light.id && 'picked')}
                style={lit ? glow(showing(set)) : undefined}
                aria-pressed={editing === light.id}
                onClick={() => setEditing(editing === light.id ? null : light.id)}
              >
                <Words name={nameOf(light)} about={set ? said(set) : 'Left as it is'} />
              </button>
            );
          })}
        </div>
        <div className="scene-actions">
          <Button
            kind="tertiary"
            size="md"
            disabled={Boolean(busy)}
            onClick={() => run('take', () => fill('/scenes/capture', { group }))}
          >
            Take the lights as they are now
          </Button>
          <Button
            kind="tertiary"
            size="md"
            disabled={kept.length === 0 || Boolean(busy)}
            onClick={() => run('try', () => call('POST', '/scenes/try', { lights: kept, brightness }))}
          >
            Try it on the lights
          </Button>
          {waits('take', 'Reading the lights…')}
          {waits('try', 'Setting the lights…')}
        </div>
      </section>
      {edited && (
        <section ref={editor} className="scene-light">
          <h3 className="label">{title} in this scene</h3>
          <ContentSwitcher
            size="lg"
            selectionMode="manual"
            aria-label={`${title} in this scene`}
            selectedIndex={PLACES.indexOf(!look ? 'left' : look.on === false ? 'off' : 'lit')}
            onChange={({ name: chosen }) => place(edited, chosen)}
          >
            <Switch name="lit" text="Lit" />
            <Switch name="off" text="Off" />
            <Switch name="left" text="Left as it is" />
          </ContentSwitcher>
        </section>
      )}
      {edited && look && look.on !== false && (
        <Controls
          key={edited.id}
          lead={false}
          capabilities={edited.capabilities}
          state={asState(look)}
          set={(next) => put(edited, relook(look, next), next)}
        />
      )}
      <section>
        <Level
          label="Scene brightness"
          hint={(value) => `${value}%`}
          value={brightness}
          min={1}
          max={100}
          onSend={(value) => change({ brightness: value })}
        />
        <Toggle
          id={`${id}-moves`}
          size="md"
          labelText="Move the colours from light to light"
          labelA="Still"
          labelB="Moving"
          toggled={Boolean(dynamic)}
          onToggle={(on) => change({ dynamic: on ? { speed: 50 } : null })}
        />
        {dynamic && (
          <Level
            label="Speed"
            hint={(value) => (value < 34 ? 'slow' : value < 67 ? 'steady' : 'quick')}
            value={dynamic.speed}
            min={0}
            max={100}
            onSend={(speed) => change({ dynamic: { speed } })}
          />
        )}
      </section>
      <section>
        <div className="scene-actions">
          <Button
            kind="primary"
            size="md"
            disabled={!name || kept.length === 0 || Boolean(busy)}
            onClick={() => run('save', save)}
          >
            Save
          </Button>
          {waits('save', 'Saving…')}
          {(!name || kept.length === 0) && (
            <span className="helper">{name ? 'It has no lights yet.' : 'Give it a name.'}</span>
          )}
        </div>
        {scene && (
          <Confirm onConfirm={async () => (await call('DELETE', `/scenes/${scene.id}`), open({ group }))}>
            Delete scene
          </Confirm>
        )}
      </section>
    </div>
  );
}
