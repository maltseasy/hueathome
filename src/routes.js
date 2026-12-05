import { SERVED } from './collections.js';
import { NotFoundError, STATUS_BY_CODE } from './errors.js';

/** Where the API lives; it changes only by addition, and /api/v2 would exist only for a break. */
export const API_BASE = '/api/v1';

/**
 * The /api/v1 route table. A path segment starting with ":" is a parameter; ":collection" matches
 * only a collection clients can read. Each handler gets the parameters and a function that reads
 * the JSON body, and returns `{status, body, headers}`, or `{stream: true}` for the event stream.
 *
 * @param {object} deps
 * @param {import('./collections.js').Collections} deps.collections
 * @param {import('./engine.js').Engine} deps.engine
 * @param {import('./device-hub.js').DeviceHub} deps.hub
 */
export function createRoutes({ collections, engine, hub }) {
  const ok = (body, status = 200, headers = {}) => ({ status, body, headers });
  const routes = [
    ['GET', 'state', () => ok(collections.snapshot())],
    ['GET', 'events', () => ({ stream: true })],
    [
      'POST',
      'actions',
      async (_, read) => {
        const actions = engine.parseActions(await read());
        return answerResults(await engine.run(actions, 'api'));
      },
    ],
    ['GET', 'home', () => ok(collections.home())],
    ['PATCH', 'home', async (_, read) => ok(collections.updateHome(await read()))],
    [
      'POST',
      'integrations/:id/:action',
      async ({ id, action }, read) => {
        await hub.runAction(id, action, await read());
        return ok({ ok: true });
      },
    ],
    ['GET', ':collection', ({ collection }) => ok({ [collection]: collections.list(collection) })],
    ['GET', ':collection/:id', ({ collection, id }) => ok(collections.get(collection, id))],
    [
      'POST',
      ':collection',
      async ({ collection }, read) => {
        const doc = collections.create(collection, await read());
        return ok(doc, 201, { location: `${API_BASE}/${collection}/${doc.id}` });
      },
    ],
    [
      'PATCH',
      ':collection/:id',
      async ({ collection, id }, read) => ok(collections.update(collection, id, await read())),
    ],
    [
      'DELETE',
      ':collection/:id',
      async ({ collection, id }) => {
        await collections.remove(collection, id);
        return { status: 204, headers: {} };
      },
    ],
  ].map(([method, pattern, handler]) => ({ method, pattern: pattern.split('/'), handler }));

  /**
   * @param {string} method
   * @param {string[]} parts path segments after /api/v1, decoded
   * @param {() => Promise<unknown>} read reads the JSON body
   */
  return function route(method, parts, read) {
    for (const { method: wanted, pattern, handler } of routes) {
      if (wanted !== method) continue;
      const params = match(pattern, parts);
      if (params) return handler(params, read);
    }
    throw new NotFoundError('Not found');
  };
}

function match(pattern, parts) {
  if (pattern.length !== parts.length) return null;
  const params = {};
  for (const [i, segment] of pattern.entries()) {
    if (!segment.startsWith(':')) {
      if (segment !== parts[i]) return null;
      continue;
    }
    if (segment === ':collection' && !SERVED.includes(parts[i])) return null;
    params[segment.slice(1)] = parts[i];
  }
  return params;
}

/**
 * The answer to POST /actions. When every device failed, the request failed: its status and
 * top-level error are those of the first entry. An empty list (every light was off) is a 200.
 */
function answerResults(results) {
  const first = results[0];
  if (!first || results.some((result) => result.ok)) return { status: 200, body: { results }, headers: {} };
  return {
    status: STATUS_BY_CODE[first.error.code] ?? 500,
    body: { error: first.error, results },
    headers: {},
  };
}
