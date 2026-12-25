import { Add, ArrowDown, ArrowUp, Close } from '@carbon/icons-react';
import { Button, ContainedList, ContainedListItem, IconButton, Tile } from '@carbon/react';
import { useRef, useState } from 'react';
import { alsoDeletes, byName, call, PRESETS } from './api.js';
import { Choice, Confirm, Sheet } from './controls.jsx';
import { cx, glow, tint } from './look.jsx';
import { looks } from './Scenes.jsx';

const ALL = { id: 'all', name: 'Whole home' };
const BLANK = { name: '', groups: [], along: [], scenes: [] };
const same = (one, other) => (one.scene ? one.scene === other.scene : one.name === other.name);

/** A collection's rooms in words: "Bedroom, Foyer · Bathroom follows along". */
export function roomsOf(snap, { groups, along }) {
  const named = (ids) => ids.map((id) => [ALL, ...snap.groups].find((each) => each.id === id)?.name);
  const follows =
    along.length > 0 && `${named(along).join(', ')} follow${along.length === 1 ? 's' : ''} along`;
  return [named(groups).join(', '), follows].filter(Boolean).join(' · ');
}

/** One of a collection's scenes as what is drawn of it: its name and its colours, a white's as a preset's. */
function drawn(snap, entry) {
  const scene = entry.scene && snap.scenes.find((each) => each.id === entry.scene);
  if (scene) return { name: scene.name, colours: glow(looks(scene)) };
  return {
    name: entry.name ?? 'A deleted scene',
    colours: entry.set ? tint(entry.set.kelvin, entry.set.brightness) : {},
  };
}

/** A scene collection in the panel: its rooms, those that only follow along, and its scenes in the order a
 *  pad goes through them, each moved up or down or taken out, with what can be added under them. */
function Editor({ snap, collection, opened, onClose, from }) {
  const [form, setForm] = useState(collection ?? BLANK);
  const rooms = snap.groups.filter((room) => room.deviceIds.length > 0);
  const whole = form.groups.includes(ALL.id);
  const pick = (list) => list.map(({ id, name }) => ({ value: id, label: name }));
  // The whole home is every room: chosen, it stands alone; a room chosen after it takes its place.
  const within = (groups) => {
    const next = groups.includes(ALL.id) && !whole ? [ALL.id] : groups.filter((id) => id !== ALL.id);
    const along = form.along.filter((id) => !next.includes(id));
    // A scene of the whole home that it holds is one it kept itself: it stays whatever its rooms are.
    const roomOf = (scene) => snap.scenes.find(({ id }) => id === scene)?.group;
    const fits = ({ scene }) => !scene || [ALL.id, ...next].includes(roomOf(scene)) || next.includes(ALL.id);
    setForm((old) => ({ ...old, groups: next, along, scenes: old.scenes.filter(fits) }));
  };
  const saved = snap.scenes
    .filter((scene) => whole || form.groups.includes(scene.group))
    .sort(byName)
    .map(({ id }) => ({ scene: id }));
  const whites = PRESETS.map(([name, kelvin, brightness]) => ({ name, set: { kelvin, brightness } }));
  const more = [...saved, ...whites].filter((entry) => !form.scenes.some((each) => same(each, entry)));
  const order = (scenes) => setForm((old) => ({ ...old, scenes }));
  const move = (n, by) => {
    const scenes = form.scenes.toSpliced(n, 1);
    order(scenes.toSpliced(n + by, 0, form.scenes[n]));
  };
  const pickedBy = snap.devices.filter((device) => collection?.pickedBy.includes(device.id));
  async function save() {
    const { name, groups, along, scenes } = form;
    const body = { name: name.trim(), groups, along, scenes };
    const done = collection
      ? await call('PATCH', `/collections/${collection.id}`, body)
      : await call('POST', '/collections', body);
    if (done) onClose();
  }
  return (
    <Sheet
      from={from}
      opened={opened}
      onClose={onClose}
      title={form.name || 'New collection'}
      subtitle={pickedBy.length > 0 ? `Picked on ${pickedBy.map((each) => each.name).join(', ')}` : undefined}
      unnamed={!collection && !form.name}
      onRename={(name) => {
        setForm((old) => ({ ...old, name }));
        return true;
      }}
      actions={[
        {
          label: collection ? 'Save changes' : 'Add collection',
          kind: 'primary',
          disabled: !form.name.trim() || form.groups.length === 0,
          onClick: save,
        },
      ]}
    >
      <div className="panel-body editor">
        <section>
          <Choice
            multiple
            label="Rooms it switches"
            data={pick([ALL, ...rooms])}
            value={form.groups}
            onChange={within}
          />
          <Choice
            multiple
            label="Rooms that follow along"
            data={pick(rooms.filter((room) => !form.groups.includes(room.id)))}
            value={form.along}
            onChange={(along) => setForm((old) => ({ ...old, along }))}
          />
          <p className="helper">
            A room that follows along blinks with the others, and takes a white or a dimming while its lights
            are on. Nothing here switches it on or off: its sensor does.
          </p>
        </section>
        <section>
          <h3 className="label">Scenes, in the order they are gone through</h3>
          {form.scenes.length === 0 && <p className="helper">None yet. Add some from below.</p>}
          <ol className="collection-scenes">
            {form.scenes.map((entry, n) => {
              const { name, colours } = drawn(snap, entry);
              return (
                <li key={entry.scene ?? entry.name} className="collection-scene" style={colours}>
                  <span className="n">{n + 1}</span>
                  <span className="name">{name}</span>
                  {colours['--band'] && <span className="bar" />}
                  <IconButton
                    kind="ghost"
                    size="md"
                    label={`${name}: earlier`}
                    disabled={n === 0}
                    onClick={() => move(n, -1)}
                  >
                    <ArrowUp />
                  </IconButton>
                  <IconButton
                    kind="ghost"
                    size="md"
                    label={`${name}: later`}
                    disabled={n === form.scenes.length - 1}
                    onClick={() => move(n, 1)}
                  >
                    <ArrowDown />
                  </IconButton>
                  <IconButton
                    kind="ghost"
                    size="md"
                    align="bottom-end"
                    label={`${name}: take out`}
                    onClick={() => order(form.scenes.toSpliced(n, 1))}
                  >
                    <Close />
                  </IconButton>
                </li>
              );
            })}
          </ol>
          {more.length > 0 && (
            <>
              <h3 className="label">Add</h3>
              <div className="collection-more">
                {more.map((entry) => {
                  const { name, colours } = drawn(snap, entry);
                  return (
                    <button
                      key={entry.scene ?? entry.name}
                      type="button"
                      className={cx('collection-add', colours['--solid'] && 'on')}
                      style={colours}
                      onClick={() => order([...form.scenes, entry])}
                    >
                      <Add size={16} />
                      <span>{name}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
          <p className="helper">
            A scene is made under its room’s scenes, on Home. The first step is always the lights as they
            were, and back from that is off.
          </p>
        </section>
        {collection && (
          <section>
            <Confirm
              armedLabel={alsoDeletes(snap.automations, [collection.id])}
              onConfirm={() => call('DELETE', `/collections/${collection.id}`).then(onClose)}
            >
              Delete collection
            </Confirm>
          </section>
        )}
      </div>
    </Sheet>
  );
}

/** The scene collections as rows: how many scenes, its rooms, which pad has it picked; a tap opens one. */
export function Collections({ snap }) {
  const [panel, setPanel] = useState({ id: null, open: false, n: 0 });
  const opener = useRef(null);
  const edit = (id) => {
    opener.current = document.activeElement;
    setPanel(({ n }) => ({ id, open: true, n: n + 1 }));
  };
  const collection = snap.collections.find(({ id }) => id === panel.id);
  const add = (kind) => (
    <Button kind={kind} size="md" renderIcon={Add} onClick={() => edit('new')}>
      New collection
    </Button>
  );
  return (
    <>
      <div className="section-head">
        <h2>Scene collections</h2>
        {snap.collections.length > 0 && add('ghost')}
      </div>
      {snap.collections.length > 0 ? (
        <ContainedList className="timed-list" kind="on-page">
          {snap.collections.map((each) => {
            const pads = snap.devices.filter((device) => each.pickedBy.includes(device.id));
            const names = each.scenes.map((entry) => drawn(snap, entry).name).join(', ');
            return (
              <ContainedListItem key={each.id} className="timed" onClick={() => edit(each.id)}>
                <span className="timed-body">
                  <span className="when">
                    <span className="clock">{each.scenes.length}</span>
                    <span className="once">{each.scenes.length === 1 ? 'scene' : 'scenes'}</span>
                  </span>
                  <span className="what">
                    <span className="name">{each.name}</span>
                    <span className="does">{roomsOf(snap, each)}</span>
                    <span className="helper">
                      {[pads.length > 0 && `Picked on ${pads.map((pad) => pad.name).join(', ')}`, names]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                </span>
              </ContainedListItem>
            );
          })}
        </ContainedList>
      ) : (
        <Tile className="none">
          <p>
            No scene collection yet. A collection is some rooms and the scenes to go through there: a pad’s
            keys pick one and step through it.
          </p>
          {add('tertiary')}
        </Tile>
      )}
      <Editor
        key={panel.n}
        snap={snap}
        collection={collection}
        from={opener}
        opened={panel.open && (panel.id === 'new' || Boolean(collection))}
        onClose={() => setPanel((old) => ({ ...old, open: false }))}
      />
    </>
  );
}
