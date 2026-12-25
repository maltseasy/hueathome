import fs from 'node:fs';
import fastifyStatic from '@fastify/static';
import { z } from 'zod';
import { fail } from './color.js';

const API = '/api/v1';
const PING_MS = 15_000;
const name = z.string().trim().min(1).max(32);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const Change = z
  .strictObject({
    on: z.boolean(),
    brightness: z.int().min(1).max(100),
    kelvin: z.int().min(1000).max(20_000),
    color,
    segments: z.array(color).min(1).max(64),
    effect: z.string(),
    speed: z.int().min(0).max(100),
    mode: z.enum(['manual', 'auto', 'sleep']),
    targetHumidity: z.int().min(30).max(90),
    mist: z.int().min(1).max(6),
    transitionMs: z.int().min(0).max(3_600_000),
  })
  .partial();
/** A step: what it reaches and what it sets. With `toggle` it switches that off instead where any of it is on;
 *  with `dim` it moves the brightness of what is on by that many percent of full, up or down. */
const Dim = z.union([z.int().min(-100).max(-1), z.int().min(1).max(100)]);
const target = (key, more) =>
  z
    .strictObject({
      [key]: z.string(),
      set: Change,
      toggle: z.literal(true).optional(),
      dim: Dim.optional(),
      ...more,
    })
    .refine(
      ({ dim, set, toggle, scene }) =>
        !dim || (!toggle && !scene && Object.keys(set).every((each) => each === 'transitionMs')),
      'A step with `dim` only moves the brightness: it takes a fade, and no other change, `toggle` or `scene`.',
    )
    .refine(({ dim, set, toggle, scene, keep }) => {
      const saved = scene && scene !== 'random';
      const alone = !dim && !toggle && !(saved && keep) && Object.keys(set).length === 0;
      return !(saved || keep) || alone;
    }, 'A step that shows a saved scene, or keeps the lights in one, does nothing else.');
const steps = (more, keys = ['device', 'group']) =>
  z
    .array(z.union(keys.map((key) => target(key, more))))
    .min(1)
    .max(20);
const Actions = steps();
/** An automation's steps: one may also dress what it switches on in a random scene (`random`), new each
 *  time, show a saved scene (its id), or keep the lights of a saved scene's room as they are in it. One may
 *  be for a scene collection (its id, or `picked`: the one its button has picked): it switches, dims and
 *  dresses its lights as a room's, goes one scene on or back (`scene`: `next`, `previous`), keeps the lights
 *  as a new scene at its end (`keep: 'new'`), or, asking for nothing, only picks it, and its lights blink. */
const Steps = steps({ scene: z.string().optional(), keep: z.string().optional() }, [
  'device',
  'group',
  'collection',
]);
const History = z.strictObject({
  device: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});
/** Who sent a command: a browser says where its page came from; the iPhone app goes by its own name. */
const by = (req) =>
  req.headers.origin || req.headers.referer
    ? 'page'
    : /HueAtHome/.test(req.headers['user-agent'] ?? '')
      ? 'iPhone app'
      : 'API';
const NOT_A_TIME = 'That is not a time. Use 07:30, for example.';
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, NOT_A_TIME);
const When = z.union([
  z.strictObject({
    time,
    days: z
      .array(z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']))
      .min(1, 'Choose at least one day, or leave the days out for every day.') // none would run every day
      .optional(),
  }),
  z.strictObject({ at: z.iso.datetime() }),
  z.strictObject({ inMs: z.int().min(1000).max(2_592_000_000) }),
  z.strictObject({ location: z.enum(['leave', 'arrive']) }), // when the owner's phone says so
  z.strictObject({ button: z.string(), press: z.string().min(1).max(40) }), // when that button is pressed so
]);
/** What a phone reports as it crosses the edge of home: which way, and when that was. */
const Located = z.strictObject({
  event: z.enum(['leave', 'arrive']),
  at: z.iso.datetime({ offset: true }),
});
/** How a room follows the presence sensor in it: on when someone comes (between two times, if given, and only
 *  while the sensor's light is under `darkBelowLx`, if given), off after no one. A rule written without
 *  `darkBelowLx` keeps the room's; `null` takes it away. */
const Presence = z.strictObject({
  on: z.boolean(),
  from: time.nullable(),
  to: time.nullable(),
  offAfterMs: z.int().min(0).max(3_600_000).nullable(),
  darkBelowLx: z.number().positive().nullable().optional(),
});
/** A scene: the room it is of (or `all`), a look for each of its lights, the percent of their brightness it
 *  is shown at, and the words and colours it was made from. One with `dynamic` hands its colours on. */
const Looks = z.array(z.strictObject({ device: z.string(), set: Change })).max(200);
const Scene = {
  group: z.string(),
  lights: Looks,
  brightness: z.int().min(1).max(100),
  about: z.string().trim().max(500),
  colors: z.array(color).max(5),
  dynamic: z.strictObject({ speed: z.int().min(0).max(100) }).nullable(),
};
const Wish = z.strictObject({
  group: Scene.group,
  about: Scene.about.min(1),
  colors: Scene.colors.optional(),
});
const Written = z.strictObject({ colors: Scene.colors, lights: Looks });
const Trial = z.strictObject({ lights: Looks, brightness: Scene.brightness.optional() });
/** A scene collection: the rooms whose lights it switches (or `all`), those whose lights only follow along,
 *  and its scenes in order: a saved scene, or a white for all its lights under a name. A white never says
 *  `on`: what follows along takes it too. */
const White = z.strictObject({ kelvin: Change.shape.kelvin.unwrap(), brightness: Change.shape.brightness });
const Collection = z.strictObject({
  name,
  groups: z.array(z.string()).min(1).max(20),
  along: z.array(z.string()).max(20),
  scenes: z
    .array(z.union([z.strictObject({ scene: z.string() }), z.strictObject({ name, set: White })]))
    .max(40),
});
/** What a client may write to each collection; a POST may leave out what the second list names. */
const WRITES = {
  devices: [z.strictObject({ name })],
  groups: [
    z.strictObject({
      name,
      type: z.enum(['room', 'zone']),
      deviceIds: z.array(z.string()),
      presence: Presence,
    }),
    ['type', 'deviceIds', 'presence'],
  ],
  automations: [z.strictObject({ name, enabled: z.boolean(), when: When, actions: Steps }), ['enabled']],
  scenes: [z.strictObject({ name, ...Scene }), ['about', 'colors', 'brightness', 'dynamic']],
  collections: [Collection, ['along', 'scenes']],
};

/** The /api/v1 routes, the event stream and the page, on a Fastify app. */
export function registerApi(app, { home, automations, scenes, collections, webDir, hostname }) {
  const snapshot = () => ({
    ...home.snapshot(),
    automations: home.data.automations.map(automations.serve),
    scenes: home.data.scenes.map(scenes.serve),
    collections: home.data.collections,
  });
  const save = { devices: home.renameDevice, groups: home.saveGroup, automations: automations.save };
  const remove = { devices: home.removeDevice, groups: home.removeGroup, automations: automations.remove };
  Object.assign(save, { scenes: scenes.save, collections: collections.save });
  Object.assign(remove, { scenes: scenes.remove, collections: collections.remove });
  const collection = (req, writers) => {
    if (!(writers ?? snapshot())[req.params.collection])
      throw fail(404, 'not_found', 'There is no such thing here');
    return req.params.collection;
  };

  // There is no login, so a page on another site must not be able to drive the lights through a browser here.
  app.addHook('onRequest', async (req) => {
    const host = String(req.headers.host).replace(/:\d+$/, '');
    const ownHost = host === hostname || /^(\[[0-9a-f:]+\]|[\d.]+|[^.]+|.+\.local|.+\.ts\.net)$/i.test(host);
    const { origin } = req.headers;
    const ownOrigin = !origin || (URL.canParse(origin) && new URL(origin).host === req.headers.host);
    if (!ownHost || (!['GET', 'HEAD'].includes(req.method) && !ownOrigin)) {
      throw fail(403, 'forbidden', 'This request did not come from the lights page.');
    }
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof z.ZodError) {
      const [issue] = err.issues;
      // A time a person typed is answered in words they can act on, not with the pattern it has to match.
      const message = issue.message === NOT_A_TIME ? NOT_A_TIME : z.prettifyError(err);
      const field = issue.path.join('.');
      return reply.code(400).send({ error: { code: 'bad_request', message, field } });
    }
    const status = err.statusCode ?? 500;
    if (status === 500) app.log.error(err);
    const message = status === 500 ? 'Something went wrong on the server. Its log says what.' : err.message;
    return reply.code(status).send({ error: { code: status === 500 ? 'internal' : err.code, message } });
  });

  app.get(`${API}/state`, () => snapshot());
  app.get(`${API}/home`, () => snapshot().home);

  // The live stream: the whole snapshot, then every document that changes, whole (value null: gone).
  app.get(`${API}/events`, (req, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    const send = (event, value) => reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(value)}\n\n`);
    const onChange = (change) => send('change', change);
    const ping = setInterval(() => reply.raw.write(': ping\n\n'), PING_MS);
    send('state', snapshot());
    home.events.on('change', onChange);
    reply.raw.on('close', () => {
      clearInterval(ping);
      home.events.off('change', onChange);
    });
  });

  app.get(`${API}/devices/:id/hour`, (req) => ({ hour: home.hour(req.params.id) }));

  app.post(`${API}/actions`, async (req, reply) => {
    const results = await home.act(z.strictObject({ actions: Actions }).parse(req.body).actions, by(req));
    const failed = results.length > 0 && results.every((result) => !result.ok);
    return reply.code(failed ? 502 : 200).send(failed ? { error: results[0].error, results } : { results });
  });

  // What happened to the devices, the latest first: `?device=<id>&limit=<n>`.
  app.get(`${API}/history`, (req) => ({ history: home.past(History.parse(req.query)) }));

  // The owner's phone has left home or come back: what waits for that runs, if it is a change and is news.
  app.post(`${API}/location`, (req) => automations.located(Located.parse(req.body)));
  app.delete(`${API}/location`, (_req, reply) => {
    automations.unlocated(); // the app has forgotten its home
    return reply.code(204).send();
  });

  // A scene: written from a few words or taken from the lights as they are (nothing is saved or shown),
  // tried on the lights unsaved, shown, stopped.
  app.post(`${API}/scenes/draft`, async (req) => {
    const written = Written.safeParse(await scenes.draft(Wish.parse(req.body)));
    if (written.success) return written.data;
    throw fail(502, 'writer_failed', 'The scene that was written does not suit these lights. Try again.');
  });
  app.post(`${API}/scenes/capture`, (req) =>
    scenes.capture(z.strictObject({ group: Scene.group }).parse(req.body).group),
  );
  app.post(`${API}/scenes/try`, async (req) => {
    const { lights, brightness } = Trial.parse(req.body);
    return { results: await scenes.show(lights, brightness, by(req)) };
  });
  app.post(`${API}/scenes/:id/play`, async (req) => ({ results: await scenes.play(req.params.id) }));
  app.post(`${API}/scenes/:id/stop`, (req) => {
    scenes.stop(home.find('scenes', req.params.id).id);
    return { ok: true };
  });

  app.post(`${API}/integrations/:id/:action`, async (req) => {
    await home.runAction(req.params.id, req.params.action, req.body ?? {});
    return { ok: true };
  });

  app.get(`${API}/:collection`, (req) => ({ [collection(req)]: snapshot()[req.params.collection] }));
  app.get(`${API}/:collection/:id`, (req) => {
    const doc = [snapshot()[collection(req)]].flat().find((each) => each.id === req.params.id);
    if (!doc) throw fail(404, 'not_found', 'There is no such thing here');
    return doc;
  });
  app.post(`${API}/:collection`, async (req, reply) => {
    const [schema, optional = []] = WRITES[collection(req, { ...save, devices: null })];
    const required = Object.fromEntries(optional.map((key) => [key, true]));
    const doc = await save[req.params.collection](null, schema.partial(required).parse(req.body));
    return reply.code(201).header('location', `${API}/${req.params.collection}/${doc.id}`).send(doc);
  });
  app.patch(`${API}/:collection/:id`, (req) => {
    const [schema] = WRITES[collection(req, save)];
    return save[req.params.collection](req.params.id, schema.partial().parse(req.body));
  });
  app.delete(`${API}/:collection/:id`, async (req, reply) => {
    await remove[collection(req, remove)](req.params.id);
    return reply.code(204).send();
  });

  const missing = { error: { code: 'not_found', message: 'There is nothing at this address.' } };
  app.setNotFoundHandler((_req, reply) => reply.code(404).send(missing));
  if (fs.existsSync(webDir)) app.register(fastifyStatic, { root: webDir }); // the built page (npm run build)
}
