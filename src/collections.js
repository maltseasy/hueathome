import { fail } from './color.js';

/** How long the lights of a collection stay dipped, and then back, as it is picked. They do both twice. */
const BLINK_MS = 400;
/** A light that has not taken one half of a blink by now is not waited for: the others go on. */
const SLOW_MS = 1500;
/** How far they dip: to this share of the brightness each has. */
const DIP = 0.3;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const ids = (lights) => lights.map((each) => each.id);

/**
 * Scene collections: some rooms (or all) and the scenes to go through there, one after another, as a pad's
 * keys ask. `groups` are the rooms whose lights it switches; those of `along` only follow along: they blink,
 * and take a white or a dimming while they are on, but nothing here ever switches one on or off (a room its
 * sensor alone switches). `scenes` are saved scenes (`{scene}`) and looks for all its lights (`{name, set}`: a
 * white), in the order they are gone through. A button picks a collection (`pickedBy`): what its other
 * presses then do "where it has picked" is done there.
 */
export function createCollections({ home, scenes, log, blinkMs = BLINK_MS }) {
  const { data } = home;
  // Where each collection's lights are in its scenes (`at`: 0 the look they had before the first step, -1
  // off, else the scene of that place) and that look (`start`). Not kept: a hand on its lights ends it.
  const rings = new Map();
  let busy = Promise.resolve(); // what was asked of collections, one thing after another
  let own = false; // what is sent now is a collection's own: no hand on its lights
  const tell = (collection) => home.emit('collections', collection.id, collection);
  const live = () => new Map(home.snapshot().devices.map((each) => [each.id, each]));
  const shining = (now) => (light) => now.get(light.id).reachable && now.get(light.id).state.on === true;

  /** The lights a collection switches (`main`), and those that only follow along (`follow`). */
  function lightsOf({ groups, along }) {
    const follow = along.flatMap((id) => home.members(id));
    const main = [...new Set(groups.flatMap((id) => home.members(id)))];
    return { main: main.filter((each) => !follow.includes(each)), follow };
  }

  /** A scene's looks as a collection sends them: a light that only follows along takes its look while it is
   *  on, and is never switched. */
  function gentle(collection, lights) {
    const now = live();
    const lamp = (id) => now.get(id)?.parent ?? id;
    const follow = ids(lightsOf(collection).follow);
    return lights.flatMap(({ device, set }) => {
      if (!follow.includes(lamp(device))) return [{ device, set }];
      const on = now.get(device)?.reachable && now.get(device).state.on === true && set.on !== false;
      return on ? [{ device, set: { ...set, on: undefined } }] : [];
    });
  }

  /** The button's collection is this one now, and no other. */
  function pick(collection, button) {
    if (collection.pickedBy.includes(button)) return;
    for (const each of data.collections) {
      const had = each.pickedBy.length;
      each.pickedBy = each.pickedBy.filter((id) => id !== button);
      if (each === collection) each.pickedBy.push(button);
      if (each === collection || each.pickedBy.length !== had) tell(each);
    }
    log.info({ collection: collection.name }, 'Collection picked');
    home.save();
  }

  /** Its lights that are on dip and come back, twice and together: how a collection says it was picked. No
   *  light is switched, and none of it is history. */
  async function blink(collection) {
    const { main, follow } = lightsOf(collection);
    const now = live();
    const dims = ({ capabilities: can, state }) => can.brightness?.access !== 'r' && state.brightness > 1;
    const lit = [...main, ...follow].filter(shining(now)).map(({ id }) => now.get(id));
    const sent = [];
    for (const share of [DIP, 1, DIP, 1]) {
      const to = ({ id, state }) => {
        const set = {
          brightness: Math.max(1, Math.round(state.brightness * share)),
          transitionMs: blinkMs / 2,
        };
        return home.act([{ device: id, set }], 'collection', { quiet: true }).catch(() => []);
      };
      const half = Promise.all(lit.filter(dims).map(to));
      sent.push(half);
      await Promise.all([wait(blinkMs), Promise.race([half, wait(SLOW_MS)])]);
    }
    return (await Promise.all(sent)).flat(2);
  }

  /** Shows what is at a place of a collection's scenes. */
  function show(collection, at, start, by) {
    const { main, follow } = lightsOf(collection);
    if (at < 0) return home.act([{ devices: ids(main), set: { on: false } }], by);
    if (at === 0) return scenes.show(gentle(collection, start), 100, by);
    const { scene, set } = collection.scenes[at - 1];
    if (scene) return scenes.play(scene, (lights) => gentle(collection, lights));
    // A look for all of them: those that follow along take it while they are on (a step without `on`).
    return home.act(
      [
        { devices: ids(main), set: { ...set, on: true } },
        { devices: ids(follow), set },
      ],
      by,
    );
  }

  /** One scene on (`way` 1) or back (-1). The first step takes the lights as they are for where it began:
   *  back from the first scene is that look again, and back from it is off. On from the last scene is that
   *  look again too; on from off switches the lights on as they were. */
  function step(collection, way, by) {
    const { main, follow } = lightsOf(collection);
    const ring = rings.get(collection.id) ?? {
      at: 0,
      start: scenes.capture(null, [...main, ...follow]).lights,
    };
    rings.set(collection.id, ring);
    const last = collection.scenes.length;
    const to = way > 0 ? (ring.at >= last ? 0 : ring.at + 1) : Math.max(-1, ring.at - 1);
    if (to === ring.at) return [];
    ring.at = to;
    log.info({ collection: collection.name, at: to }, 'Collection stepped');
    return show(collection, to, ring.start, by);
  }

  /** Keeps the lights it switches, as they are now, as a new scene at its end: of its room where it has one,
   *  else of the whole home. They dip and come back to say so. */
  function keep(collection, by) {
    const { main } = lightsOf(collection);
    const { lights } = scenes.capture(null, main);
    if (!lights.some(({ set }) => set.on !== false))
      throw fail(409, 'conflict', `No light of ${collection.name} is on.`);
    const group = collection.groups.length === 1 ? collection.groups[0] : 'all';
    const name = `${collection.name.slice(0, 28)} ${collection.scenes.length + 1}`;
    const scene = scenes.save(null, { name, group, lights });
    const start = rings.get(collection.id)?.start ?? lights;
    save(collection.id, { scenes: [...collection.scenes, { scene: scene.id }] });
    rings.set(collection.id, { at: collection.scenes.length, start });
    return scenes.wink({ devices: ids(main) }, scene.lights, by);
  }

  /** A step that switches, dims or dresses a collection's lights, as a room's would. What follows along is
   *  dimmed with them, and takes a white, while it is on. */
  function plain(collection, { set, toggle, dim, scene }, by) {
    const { main, follow } = lightsOf(collection);
    const mine = { devices: ids(main), set, ...(toggle && { toggle }), ...(dim && { dim }) };
    if (scene) return scenes.surprise(mine, by);
    const { on, transitionMs: _transitionMs, ...look } = home.settled(mine).set;
    const lit = ids(follow.filter(shining(live())));
    const too = on !== false && lit.length > 0 && (dim || Object.keys(look).length > 0);
    return home.act([mine, ...(too ? [{ devices: lit, set: look, ...(dim && { dim }) }] : [])], by);
  }

  /** Whether an automation's step for a collection can be run: the collection is there, or is the one its
   *  button has picked, and what it asks for is something a collection does. */
  function check({ collection, scene, keep: kept }, button) {
    if (collection !== 'picked') home.find('collections', collection);
    else if (!button)
      throw fail(400, 'bad_request', 'Only a button’s press can be for the collection it has picked.');
    if (![undefined, 'random', 'next', 'previous'].includes(scene) || ![undefined, 'new'].includes(kept))
      throw fail(
        400,
        'bad_request',
        'A collection’s scene is `next`, `previous` or `random`; it keeps `new`.',
      );
  }

  /** Runs an automation's step for a collection, after what was asked before it: one named by its id is from
   *  then on the one its button has picked, and a step that asks for nothing else makes its lights blink. */
  function run(action, button, by, times = 1) {
    const work = async () => {
      const collection =
        action.collection === 'picked'
          ? data.collections.find((each) => each.pickedBy.includes(button))
          : home.find('collections', action.collection);
      if (!collection) throw fail(409, 'conflict', 'That button has picked no collection yet.');
      if (button && action.collection !== 'picked') pick(collection, button);
      const { set, toggle, dim, scene, keep: kept } = action;
      own = true;
      try {
        if (kept) return await keep(collection, by);
        if (scene === 'next' || scene === 'previous')
          return await step(collection, scene === 'next' ? 1 : -1, by);
        if (!toggle && !dim && !scene && Object.keys(set).length === 0) return await blink(collection);
        return await plain(collection, { ...action, ...(dim && { dim: dim * times }) }, by);
      } finally {
        own = false;
      }
    };
    busy = busy.catch(() => {}).then(work);
    return busy;
  }

  function save(id, patch) {
    const collection = id
      ? home.find('collections', id)
      : { id: home.newId(), along: [], scenes: [], pickedBy: [] };
    const next = { ...collection, ...patch };
    next.groups = [...new Set(next.groups)];
    next.along = [...new Set(next.along)].filter((each) => !next.groups.includes(each));
    for (const room of [...next.groups, ...next.along]) if (room !== 'all') home.find('groups', room);
    for (const { scene } of next.scenes) if (scene) home.find('scenes', scene);
    Object.assign(collection, next);
    if (!id) data.collections.push(collection);
    rings.delete(collection.id); // its scenes may be others now
    tell(collection);
    home.save();
    return collection;
  }

  function remove(id) {
    rings.delete(id);
    home.drop('collections', id);
  }

  /** A hand on one of its lights (the page, a switch, another automation) ends where a collection was in its
   *  scenes: the next step starts from the lights as they are then. A room, scene or button that is removed
   *  leaves the collections it was in, and a collection that has no room left goes too. */
  function start() {
    home.events.on('command', ({ device }) => {
      if (own) return;
      const lamp = data.devices.find((each) => each.id === device)?.parent ?? device;
      for (const id of [...rings.keys()]) {
        const { main, follow } = lightsOf(data.collections.find((each) => each.id === id));
        if (ids([...main, ...follow]).includes(lamp)) rings.delete(id);
      }
    });
    home.events.on('change', ({ type, value }) => {
      if (value !== null || !['groups', 'scenes', 'devices'].includes(type)) return;
      // By what is still there, not by what this says is gone: a room takes its scenes along first.
      const there = (kind) => (id) => id === 'all' || data[kind].some((each) => each.id === id);
      for (const each of [...data.collections]) {
        const left = {
          groups: each.groups.filter(there('groups')),
          along: each.along.filter(there('groups')),
          scenes: each.scenes.filter(({ scene }) => !scene || there('scenes')(scene)),
          pickedBy: each.pickedBy.filter(there('devices')),
        };
        if (Object.keys(left).every((key) => left[key].length === each[key].length)) continue;
        if (left.groups.length === 0) remove(each.id);
        else save(each.id, left);
      }
    });
  }

  return { save, remove, run, check, start };
}
