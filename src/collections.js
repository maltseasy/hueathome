import { fail } from './color.js';

/** How long the lights of a collection stay dipped, and then back, as it is picked. They do both twice. */
const BLINK_MS = 400;
/** A light that has not taken one half of a blink by now is not waited for: the others go on. */
const SLOW_MS = 1500;
/** How far they dip: to this share of the brightness each has. */
const DIP = 0.3;
/** How many scenes a collection holds at most, as the API takes them. */
const MOST = 40;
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
  let stepping = null; // the collection going through its scenes now: what is sent is no hand on its lights
  const tell = (collection) => home.emit('collections', collection.id, collection);
  const live = () => new Map(home.snapshot().devices.map((each) => [each.id, each]));
  const shining = (now) => (light) => now.get(light.id).reachable && now.get(light.id).state.on === true;

  /** The lights a collection switches (`main`), and those that only follow along (`follow`). */
  function lightsOf({ groups, along }) {
    const follow = along.flatMap((id) => home.members(id));
    const main = [...new Set(groups.flatMap((id) => home.members(id)))];
    return { main: main.filter((each) => !follow.includes(each)), follow };
  }

  /** A scene's looks as a collection sends them: to its own lights only (one may have left its rooms since),
   *  and a light that only follows along takes its look while it is on, and is never switched. */
  function gentle(collection, lights) {
    const now = live();
    const lamp = (id) => now.get(id)?.parent ?? id;
    const { main, follow: along } = lightsOf(collection);
    const follow = ids(along);
    return lights.flatMap(({ device, set }) => {
      if (ids(main).includes(lamp(device))) return [{ device, set }];
      if (!follow.includes(lamp(device))) return [];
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
   *  light is switched, and none of it is history. One that a hand dims or switches meanwhile is left to the
   *  hand, and one that is slow to answer is not waited for. */
  async function blink(collection) {
    const { main, follow } = lightsOf(collection);
    const now = live();
    const dims = ({ capabilities: can, state }) => can.brightness?.access !== 'r' && state.brightness > 1;
    const lit = [...main, ...follow].filter(shining(now)).map(({ id }) => now.get(id));
    const dip = (state) => Math.max(1, Math.round(state.brightness * DIP));
    for (const down of [true, false, true, false]) {
      const here = live();
      // Still on, and as bright as it was or as this dipped it: else a hand has it now.
      const ours = ({ id, state }) =>
        shining(here)({ id }) && [state.brightness, dip(state)].includes(here.get(id).state.brightness);
      const to = ({ id, state }) => {
        const set = { brightness: down ? dip(state) : state.brightness, transitionMs: blinkMs / 2 };
        return home.act([{ device: id, set }], 'collection', { quiet: true }).catch(() => []);
      };
      const half = Promise.all(lit.filter(dims).filter(ours).map(to));
      await Promise.all([wait(blinkMs), Promise.race([half, wait(SLOW_MS)])]);
    }
    return [];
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
    if (collection.scenes.length >= MOST) throw fail(409, 'conflict', `${collection.name} is full.`);
    const group = collection.groups.length === 1 ? collection.groups[0] : 'all';
    const name = `${collection.name.slice(0, 28)} ${collection.scenes.length + 1}`;
    const scene = scenes.save(null, { name, group, lights });
    const start = rings.get(collection.id)?.start ?? lights;
    save(collection.id, { scenes: [...collection.scenes, { scene: scene.id }] });
    rings.set(collection.id, { at: collection.scenes.length, start });
    return scenes.wink({ devices: ids(main) }, scene.lights, by);
  }

  /** A step that switches, dims or dresses a collection's lights, as a room's would. What follows along is
   *  dimmed with them, and takes a white, while it is on: each as a step without `on`, which leaves a light
   *  that has gone off meanwhile alone. */
  function plain(collection, { set, toggle, dim, scene }, by) {
    const { main, follow } = lightsOf(collection);
    const mine = { devices: ids(main), set, ...(toggle && { toggle }), ...(dim && { dim }) };
    if (scene) return scenes.surprise(mine, by);
    const { on, ...look } = home.settled(mine).set;
    const now = live();
    const moved = ({ id }) => Math.min(100, Math.max(1, now.get(id).state.brightness + dim));
    const dims = ({ id }) => !dim || typeof now.get(id).state.brightness === 'number';
    const along = follow
      .filter(shining(now))
      .filter(dims)
      .map((light) => ({ devices: [light.id], set: dim ? { ...look, brightness: moved(light) } : look }));
    return home.act([mine, ...(on === false ? [] : along)], by);
  }

  /** The lights a step for a collection switches, as a timer that switches them off needs them. */
  function reach(id) {
    const collection = data.collections.find((each) => each.id === id);
    return collection ? ids(lightsOf(collection).main) : [];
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
      const steps = kept || scene === 'next' || scene === 'previous';
      if (!steps && !toggle && !dim && !scene && Object.keys(set).length === 0) return blink(collection);
      if (!steps) return plain(collection, { ...action, ...(dim && { dim: dim * times }) }, by);
      stepping = collection.id;
      try {
        return await (kept ? keep(collection, by) : step(collection, scene === 'next' ? 1 : -1, by));
      } finally {
        stepping = null;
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

  /** A light it switches that is switched or given another look by anything but its own steps through its
   *  scenes (the page, a switch, presence, another collection, its own on and off) ends where a collection was
   *  in them: the next step starts from the lights as they are then. A brightness alone does not, and, as for
   *  a scene that moves, nor does a colour a light says by itself: that may be a step of the scene shown,
   *  said late. A room, scene or button that is removed leaves the collections it was in, and a collection
   *  that has no room left goes too. */
  function start() {
    home.events.on('command', ({ device, set, by }) => {
      const looked =
        Boolean(set.kelvin) || 'effect' in set || (by !== null && ('color' in set || 'segments' in set));
      if (!('on' in set) && !looked) return;
      const lamp = data.devices.find((each) => each.id === device)?.parent ?? device;
      for (const id of [...rings.keys()].filter((each) => each !== stepping))
        if (reach(id).includes(lamp)) rings.delete(id);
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

  return { save, remove, run, check, reach, start };
}
