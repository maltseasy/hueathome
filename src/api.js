import fs from 'node:fs';
import fastifyStatic from '@fastify/static';
import { z } from 'zod';
import { fail } from './color.js';

const API = '/api/v1';
const PING_MS = 15_000;
const hex = z.string().regex(/^#[0-9a-f]{6}$/i);
const name = z.string().trim().min(1).max(32);
const days = z.array(z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']));
const zone = z.string().refine((id) => Intl.supportedValuesOf('timeZone').includes(id), 'Not a time zone');
const loop = z.strictObject({
  colors: z.array(hex).min(2).max(9),
  periodMs: z.int().min(5000).max(3_600_000),
  phase: z.number().optional(),
});
const Change = z
  .strictObject({
    on: z.boolean(),
    brightness: z.int().min(1).max(100),
    kelvin: z.int().min(1000).max(10_000),
    color: hex,
    effect: z.string(),
    speed: z.int().min(0).max(100),
    loop: loop.nullable(),
    transitionMs: z.int().min(0).max(3_600_000),
  })
  .partial();
const Actions = z
  .array(
    z.union([
      z.strictObject({ device: z.string(), set: Change }),
      z.strictObject({ group: z.string(), set: Change }),
      z.strictObject({ scene: z.string(), transitionMs: z.int().min(0).optional() }),
    ]),
  )
  .min(1)
  .max(20);
const When = z.union([
  z.strictObject({ time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), days: days.optional() }),
  z.strictObject({ sun: z.enum(['sunrise', 'sunset']), offsetMs: z.int().optional(), days: days.optional() }),
  z.strictObject({ at: z.iso.datetime() }),
  z.strictObject({ inMs: z.int().min(1000).max(2_592_000_000) }),
  // A presence sensor sees someone, or has seen no one for this long.
  z.strictObject({
    sensor: z.string(),
    occupied: z.boolean(),
    forMs: z.int().min(0).max(3_600_000).optional(),
  }),
]);
/** What a client may write to each collection; a POST may leave out what the second list names. */
const WRITES = {
  devices: [z.strictObject({ name })],
  groups: [
    z.strictObject({ name, type: z.enum(['room', 'zone']), deviceIds: z.array(z.string()) }),
    ['type', 'deviceIds'],
  ],
  scenes: [
    z.strictObject({ name, groupId: z.string(), states: z.record(z.string(), Change).nullable() }),
    ['states'],
  ],
  automations: [z.strictObject({ name, enabled: z.boolean(), when: When, actions: Actions }), ['enabled']],
};
const Home = z.strictObject({
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  timeZone: zone,
});

/** The /api/v1 routes, the event stream and the page, on a Fastify app. */
export function registerApi(app, { home, automations, webDir }) {
  const snapshot = () => ({ ...home.snapshot(), automations: home.data.automations.map(automations.serve) });
  const save = {
    devices: home.renameDevice,
    groups: home.saveGroup,
    scenes: home.saveScene,
    automations: automations.save,
  };
  const remove = {
    devices: home.removeDevice,
    groups: home.removeGroup,
    scenes: home.removeScene,
    automations: automations.remove,
  };
  const collection = (req, writers) => {
    if (!(writers ?? snapshot())[req.params.collection])
      throw fail(404, 'not_found', 'There is no such thing here');
    return req.params.collection;
  };

  // There is no login, so a page on another site must not be able to drive the lights through a browser here.
  app.addHook('onRequest', async (req) => {
    const host = String(req.headers.host).replace(/:\d+$/, '');
    const ownHost = /^(\[[0-9a-f:]+\]|[\d.]+|[^.]+|.+\.local|.+\.ts\.net)$/i.test(host);
    const { origin } = req.headers;
    const ownOrigin = !origin || (URL.canParse(origin) && new URL(origin).host === req.headers.host);
    if (!ownHost || (!['GET', 'HEAD'].includes(req.method) && !ownOrigin)) {
      throw fail(403, 'forbidden', 'This request did not come from the lights page.');
    }
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof z.ZodError) {
      const field = err.issues[0].path.join('.');
      return reply.code(400).send({ error: { code: 'bad_request', message: z.prettifyError(err), field } });
    }
    const status = err.statusCode ?? 500;
    if (status === 500) app.log.error(err);
    const message = status === 500 ? 'Something went wrong on the server. Its log says what.' : err.message;
    return reply.code(status).send({ error: { code: status === 500 ? 'internal' : err.code, message } });
  });

  app.get(`${API}/state`, () => snapshot());
  app.get(`${API}/home`, () => home.homeDoc());
  app.patch(`${API}/home`, (req) => {
    home.setHome(Home.partial().parse(req.body));
    automations.start();
    return home.homeDoc();
  });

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

  app.post(`${API}/actions`, async (req, reply) => {
    const results = await home.act(z.strictObject({ actions: Actions }).parse(req.body).actions);
    const failed = results.length > 0 && results.every((result) => !result.ok);
    return reply.code(failed ? 502 : 200).send(failed ? { error: results[0].error, results } : { results });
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
