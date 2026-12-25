import { fail, neighbours, vivid } from './color.js';

/** What a light shows is one of these. */
const LOOKS = ['segments', 'effect', 'color', 'kelvin'];
const HEX = /^#[0-9a-f]{6}$/i;
const writable = (capability) => Boolean(capability) && capability.access !== 'r';
/** How long the lights take to dip, and to stay down, when they say that a scene has kept them. */
const WINK_MS = 300;
/** How long one step of a scene that moves takes: a minute at its slowest, three seconds at its fastest. */
const paced = (speed) => Math.round(60_000 - (speed / 100) * 57_000);

/**
 * Scenes: a look for each light of a room (or of all), saved under a name and shown with one tap. One that
 * moves hands its colours on from light to light until its lights are given another look or switched off.
 * A scene can be written by the scene writer (`writer.write`: Claude) from a few words and some colours.
 */
export function createScenes({ home, writer, pace = paced }) {
  const { data } = home;
  // What an older server kept under this name was another thing, and never used: it is let go.
  data.scenes = data.scenes.filter((scene) => Array.isArray(scene.lights));
  const moving = new Map(); // scene id -> the timer that moves its colours
  const turns = new Map(); // scene id -> how often it was played, stopped or saved: what began before, ends
  const starting = new Map(); // scene id -> in whose name its lights are being set, while they are
  const taken = new Map(); // scene id -> its lamps another scene or a hand took while it was setting them
  const serve = (scene) => ({ ...scene, playing: moving.has(scene.id) });
  const tell = (scene) => home.emit('scenes', scene.id, serve(scene));
  const lampOf = (id) => data.devices.find((each) => each.id === id)?.parent ?? id;
  /** Lights with their parts, each lamp before its own. */
  const parted = (tops) =>
    tops.flatMap((top) => [top, ...data.devices.filter((each) => each.parent === top.id)]);
  /** The lights a scene of this room (or of all) may set. */
  const within = (group) => parted(home.members(group));

  /** Sends each light its action, the lights side by side, but a lamp and then its parts one after another:
   *  a lamp takes one command at a time. A step of a scene that moves (`quiet`) is no news, even when it fails.
   *  What `still(device)` no longer holds for is not sent. */
  async function send(actions, by, quiet = false, still = () => true) {
    const lamps = Map.groupBy(actions, ({ device }) => lampOf(device));
    const one = (action) =>
      home.act([action], by, { quiet }).catch((err) => (quiet ? [] : Promise.reject(err)));
    const each = async (own) => {
      const results = [];
      const parts = (action) => Number(lampOf(action.device) !== action.device);
      // A step that was stopped half-way through a lamp leaves the lamp's other parts as a hand set them.
      for (const action of own.toSorted((x, y) => parts(x) - parts(y)))
        if (still(action.device)) results.push(...(await one(action)));
      return results;
    };
    return (await Promise.all([...lamps.values()].map(each))).flat();
  }

  /** Gives each light its look, at `master` percent of the brightness each has, while `still` holds. */
  function show(lights, master = 100, by = 'API', still = undefined) {
    const known = lights.filter(({ device }) => data.devices.some((each) => each.id === device));
    const dimmed = ({ device, set }) => {
      if (set.on === false) return { device, set: { on: false } };
      const brightness = set.brightness && Math.max(1, Math.round((set.brightness * master) / 100));
      return { device, set: { on: true, ...set, ...(brightness && { brightness }) } };
    };
    return send(known.map(dimmed), by, false, still);
  }

  /**
   * A step that dresses what it switches on in a random scene: colours picked anew each time, dealt out to the
   * lights that take colour. A ring gets them all, a lamp is dressed by its parts, and what takes no colour is
   * only switched on. Where the step switches off (`toggle`), that is all it does. It is saved nowhere.
   */
  function surprise(step, by) {
    const now = home.settled(step);
    if (now.set.on === false) return home.act([now], by);
    const colors = neighbours();
    let dealt = 0;
    const coloured = ({ capabilities: can }) => writable(can.segments) || writable(can.color);
    const look = ({ capabilities: can }) => {
      const { count } = can.segments ?? {};
      const ring = (_, n) => colors[Math.floor((n * colors.length) / count)];
      if (writable(can.segments)) return { segments: Array.from({ length: count }, ring) };
      return writable(can.color) ? { color: colors[dealt++ % colors.length] } : {};
    };
    const lights = home.reached(step).flatMap((top) => {
      const parts = data.devices.filter((each) => each.parent === top.id && coloured(each));
      const own = { device: top.id, set: { ...now.set, ...(parts.length === 0 && look(top)) } };
      return [own, ...parts.map((part) => ({ device: part.id, set: look(part) }))];
    });
    return show(lights, 100, by);
  }

  function stop(id) {
    turns.set(id, (turns.get(id) ?? 0) + 1);
    starting.delete(id);
    if (!moving.has(id)) return;
    clearInterval(moving.get(id));
    moving.delete(id);
    const scene = data.scenes.find((each) => each.id === id);
    if (scene) tell(scene);
  }

  /** Ends what other scenes do to a light: one that moves it, or is still setting it, unless it is `theirs`. */
  function release(device, theirs = () => false) {
    for (const id of new Set([...moving.keys(), ...starting.keys()])) {
      if (theirs(id)) continue;
      const scene = data.scenes.find((each) => each.id === id);
      if (!scene?.lights.some((each) => lampOf(each.device) === lampOf(device))) continue;
      taken.get(id)?.add(lampOf(device));
      stop(id);
    }
  }

  /** Starts handing a scene's colours on: each coloured light takes the palette's next, each ring turns. */
  function move(scene) {
    const here = within(scene.group).map((each) => each.id);
    const coloured = scene.lights.filter(
      ({ device, set }) => here.includes(device) && set.on !== false && (set.color || set.segments),
    );
    // A lamp whose parts have their own colours is moved by its parts: its own colour would cover theirs.
    const turning = coloured.filter(
      ({ device }) => !coloured.some((other) => other.device !== device && lampOf(other.device) === device),
    );
    const given = turning.flatMap(({ set }) => set.segments ?? [set.color]);
    const palette = scene.colors.length > 1 ? scene.colors : [...new Set(given)];
    if (turning.length === 0 || palette.length < 2) return;
    const every = pace(scene.dynamic.speed);
    const mine = turns.get(scene.id);
    const still = () => turns.get(scene.id) === mine;
    let step = 0;
    const turn = () => {
      step += 1;
      const room = within(scene.group).map((each) => each.id);
      const live = new Map(home.snapshot().devices.map((each) => [each.id, each]));
      const shown = (id) => live.get(id)?.reachable && live.get(id).state.on;
      // A part is assumed on, whatever its lamp does: it is lit only while its lamp is.
      const lit = turning.filter(
        ({ device }) => room.includes(device) && shown(device) && shown(lampOf(device)),
      );
      if (lit.length === 0) return stop(scene.id); // its lights went off, away, or to another room
      const next = ({ device, set }) => {
        const at = turning.findIndex((each) => each.device === device) + step;
        const look = set.segments
          ? { segments: set.segments.map((_, n) => set.segments[(n + step) % set.segments.length]) }
          : { color: palette[at % palette.length] };
        return { device, set: { ...look, transitionMs: every } };
      };
      // One that went off just now is left alone: a step never switches a light on.
      return send(lit.map(next), 'scene', true, still);
    };
    clearInterval(moving.get(scene.id));
    moving.set(scene.id, setInterval(turn, every));
    tell(scene);
  }

  /** Shows a scene, and starts it moving if it is one that moves. `suit`: what is made of its looks before
   *  they are sent, where a scene collection shows it. */
  async function play(id, suit = (lights) => lights) {
    const scene = home.find('scenes', id);
    stop(id);
    const mine = turns.get(id);
    // A light that has left the room since is no longer the scene's to set.
    const here = within(scene.group).map((each) => each.id);
    const lights = suit(scene.lights.filter(({ device }) => here.includes(device)));
    const by = `scene "${scene.name}"`;
    for (const { device } of lights) release(device); // the lights are this scene's now
    starting.set(id, by);
    // A lamp another scene or a hand takes meanwhile gets no more of this one: its other parts are theirs.
    const lost = new Set();
    taken.set(id, lost);
    const still = () => turns.get(id) === mine;
    const results = await show(lights, scene.brightness, by, (device) => !lost.has(lampOf(device))).finally(
      () => (taken.get(id) === lost && taken.delete(id), still() && starting.delete(id)),
    );
    // A stop, a change, another play or a hand on one of its lights that came meanwhile has the last word.
    if (scene.dynamic && data.scenes.includes(scene) && still()) move(scene);
    return results;
  }

  function save(id, patch) {
    const scene = id
      ? home.find('scenes', id)
      : { id: home.newId(), brightness: 100, colors: [], about: '', dynamic: null };
    const group = patch.group ?? scene.group;
    if (group !== 'all') home.find('groups', group);
    const allowed = new Map(within(group).map((each) => [each.id, each]));
    Object.assign(scene, patch);
    // Each look as its light can show it: a white within its range, no colour for one that takes none. One
    // that is switched off is only that.
    scene.lights = scene.lights
      .filter(({ device }) => allowed.has(device))
      .map(({ device, set }) => ({
        device,
        set: set.on === false ? { on: false } : home.fit(allowed.get(device), set),
      }));
    if (!id) data.scenes.push(scene);
    stop(scene.id); // what moves is the scene as it was
    tell(scene);
    home.save();
    return serve(scene);
  }

  function remove(id) {
    stop(id);
    home.drop('scenes', id);
  }

  /** The lights of a room (or `tops`, those of a scene collection) as they are now, as a scene's looks. A lamp
   *  with parts is its parts' looks, or the effect it runs; a light that is not answering is left out. */
  function capture(group, tops = home.members(group)) {
    const now = new Map(home.snapshot().devices.map((each) => [each.id, each]));
    const runs = (device) => Boolean(device?.state.effect) && device.state.effect !== 'none';
    const lights = parted(tops).flatMap((known) => {
      const device = now.get(known.id);
      const lamp = now.get(device.parent);
      if (!device.reachable || (lamp && (!lamp.state.on || runs(lamp)))) return [];
      if (!device.state.on) return [{ device: device.id, set: { on: false } }];
      const { brightness, effect, segments, kelvin, color } = device.state;
      const parts = [...now.values()].some((each) => each.parent === device.id);
      const look = runs(device)
        ? { effect }
        : parts
          ? {}
          : segments
            ? { segments }
            : kelvin
              ? { kelvin }
              : { color };
      return [{ device: device.id, set: home.fit(known, { on: true, brightness, ...look }) }];
    });
    return { lights };
  }

  /** Keeps the lights of a saved scene's room as they are now as that scene's looks, shown at full: what a
   *  held button asks for. The lights dip and come back to say that it was done. Where none of them answers,
   *  the scene stays as it was. */
  async function keep(id, by) {
    const scene = home.find('scenes', id);
    const { lights } = capture(scene.group);
    if (lights.length === 0) throw fail(409, 'conflict', `None of the lights of ${scene.name} answers.`);
    save(id, { lights, brightness: 100, colors: [], about: '' });
    return wink({ group: scene.group }, scene.lights, by);
  }

  /** The lights `where` reaches dip for a moment and come back in their looks: how they say they were kept. */
  async function wink(where, lights, by) {
    await home.act([{ ...where, set: { transitionMs: WINK_MS }, dim: -50 }], by);
    await new Promise((done) => setTimeout(done, 2 * WINK_MS));
    return show(lights, 100, by);
  }

  /** Has the scene writer write a scene for a room from a few words and colours: a look per light, each fitted
   *  to what its light takes. Nothing is saved or shown. */
  async function draft({ group, about, colors = [] }) {
    if (!writer) throw fail(503, 'not_set_up', 'This server has no scene writer.');
    const room = group === 'all' ? 'The whole home' : home.find('groups', group).name;
    const keys = new Map(within(group).map((device, n) => [`l${n + 1}`, device]));
    if (keys.size === 0) throw fail(409, 'conflict', 'There are no lights here for a scene.');
    const keyOf = (id) => [...keys].find(([, device]) => device.id === id)?.[0];
    const lights = [...keys].map(([key, { name, model, note, parent, capabilities: can }]) => ({
      key,
      name,
      ...(model && { model }),
      ...(note && { note }),
      ...(parent && { partOf: keyOf(parent) }),
      brightness: writable(can.brightness),
      white: writable(can.kelvin) ? [can.kelvin.min, can.kelvin.max] : null,
      colour: writable(can.color),
      segments: writable(can.segments) ? can.segments.count : 0,
      effects: writable(can.effect) ? can.effect.values : [],
    }));
    const written = await writer.write({ room, about, colors, lights });
    const hexes = (list) => (list ?? []).filter((each) => HEX.test(each));
    const drafted = {
      colors: hexes(written.colors).slice(0, 5).map(vivid),
      lights: written.lights.flatMap(({ light, on, brightness, kelvin, color, segments, effect }) => {
        const device = keys.get(light);
        if (!device) return [];
        if (!on) return [{ device: device.id, set: { on: false } }];
        const look = {
          on: true,
          brightness: Math.round(brightness) || undefined,
          kelvin: Math.round(kelvin) || undefined,
          color: HEX.test(color) ? color : undefined,
          segments: segments && hexes(segments).length === segments.length ? segments : undefined,
          effect: effect && effect !== 'none' ? effect : undefined,
        };
        // One look: the most particular of those the light takes.
        const set = home.fit(device, look);
        const [, ...others] = LOOKS.filter((key) => key in set);
        for (const key of others) delete set[key];
        return [{ device: device.id, set }];
      }),
    };
    // A lamp that runs an effect, or is off, is all of it: its parts get no look (a lit part would light it).
    // One whose parts have looks has none itself.
    const whole = (id) =>
      drafted.lights.some(({ device, set }) => device === id && (set.effect || set.on === false));
    const parted = (id) => drafted.lights.some(({ device }) => device !== id && lampOf(device) === id);
    drafted.lights = drafted.lights.filter(
      ({ device }) => lampOf(device) === device || !whole(lampOf(device)),
    );
    for (const { device, set } of drafted.lights)
      if (parted(device)) for (const key of LOOKS) delete set[key];
    return drafted;
  }

  /** A command from elsewhere that gives a moving scene's light another look, or switches it off, ends it, and
   *  so does a hand outside this server (`by` null: a switch, the maker's app); a room or light that is removed
   *  takes its scenes, or its place in them, along. */
  function start() {
    home.events.on('command', ({ device, set, by }) => {
      // Of what a light did by itself, a colour may be a step of the scene's own, reported late.
      const looked = by === null ? Boolean(set.kelvin) || 'effect' in set : LOOKS.some((key) => key in set);
      if (set.on !== false && !looked) return;
      release(device, (id) => starting.get(id) === by); // not its own lights being set, before it moves
    });
    home.events.on('change', ({ type, id, value }) => {
      if (value !== null || (type !== 'groups' && type !== 'devices')) return;
      for (const scene of [...data.scenes]) {
        if (type === 'groups' && scene.group === id) remove(scene.id);
        else if (scene.lights.some((each) => each.device === id)) save(scene.id, {});
      }
    });
  }

  return {
    serve,
    save,
    remove,
    play,
    stop,
    show,
    surprise,
    keep,
    wink,
    draft,
    capture,
    start,
    stopAll: () => data.scenes.map((scene) => stop(scene.id)), // also what is only now starting
  };
}
