import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {
  AppError,
  ForbiddenError,
  NotFoundError,
  UnsupportedMediaTypeError,
  ValidationError,
} from './errors.js';

const MAX_BODY_BYTES = 100_000;
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};
/** readFile failures that only mean "this URL does not name a file here". */
const NO_SUCH_FILE_CODES = new Set(['ENOENT', 'EISDIR', 'ENOTDIR', 'ENAMETOOLONG']);
/**
 * Addresses this server answers to: a name without a dot (localhost, or this computer's short
 * name), a Bonjour (.local) or Tailscale (.ts.net) name, or an IP address, each with an optional
 * port. An outsider cannot point any of these somewhere else. Any other name could be a website's
 * own, aimed at this server so that the site's page counts as this one (DNS rebinding).
 */
const OWN_HOST = /^([\w-]+|[\w.-]+\.(local|ts\.net)|\d+(\.\d+){3}|\[[0-9a-f:.]+\])(:\d+)?$/i;
/**
 * Sent with every answer: no page may show this one inside a frame. A site could otherwise hide
 * the page in a frame and trick a tap onto a switch, and that tap is the page's own request.
 */
const NEVER_IN_A_FRAME = "frame-ancestors 'none'";

/**
 * Builds the HTTP server (not yet listening): a JSON API under /api and the static web page.
 *
 *   GET  /api/state                                  snapshot of drivers, devices and groups
 *   POST /api/devices/:driver/:id                    change one device
 *   POST /api/groups/:driver/:id                     change a room or zone
 *   POST /api/devices/:driver/:id/name               rename one device
 *   POST /api/groups/:driver/:id/name                rename a room or zone
 *   POST /api/drivers/:driver/actions/:action        driver setup, e.g. hue/actions/pair
 *
 * POST bodies are JSON and must say so (Content-Type: application/json); see refuseOtherWebsites.
 *
 * @param {object} deps
 * @param {import('./device-hub.js').DeviceHub} deps.hub
 * @param {import('./logger.js').Logger} deps.logger
 * @param {string} deps.publicDir
 */
export function createHttpServer({ hub, logger, publicDir }) {
  async function route(req) {
    refuseOtherWebsites(req);
    const pathname = parsePathname(req.url);
    const parts = splitPath(pathname);

    if (parts[0] !== 'api') {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new NotFoundError('Not found');
      return serveStatic(publicDir, pathname);
    }

    const [, resource, driverId, a, b] = parts;
    if (req.method === 'GET' && resource === 'state' && parts.length === 2) {
      return json(await hub.state());
    }
    if (req.method === 'POST' && resource === 'devices' && parts.length === 4) {
      await hub.setDevice(driverId, a, await readJson(req));
      return json({ ok: true });
    }
    if (req.method === 'POST' && resource === 'groups' && parts.length === 4) {
      await hub.setGroup(driverId, a, await readJson(req));
      return json({ ok: true });
    }
    if (req.method === 'POST' && resource === 'devices' && b === 'name' && parts.length === 5) {
      await hub.renameDevice(driverId, a, await readJson(req));
      return json({ ok: true });
    }
    if (req.method === 'POST' && resource === 'groups' && b === 'name' && parts.length === 5) {
      await hub.renameGroup(driverId, a, await readJson(req));
      return json({ ok: true });
    }
    if (req.method === 'POST' && resource === 'drivers' && a === 'actions' && parts.length === 5) {
      return json((await hub.runAction(driverId, b, await readJson(req))) ?? { ok: true });
    }
    throw new NotFoundError('Not found');
  }

  return http.createServer(async (req, res) => {
    const startedAt = Date.now();
    let response;
    try {
      response = await route(req);
    } catch (err) {
      if (err instanceof AppError) {
        response = json({ error: err.message }, err.status);
      } else {
        logger.error('Unexpected error', {
          method: req.method,
          url: req.url,
          error: err.stack ?? String(err),
        });
        response = json({ error: 'Something went wrong on the server' }, 500);
      }
    }

    res.writeHead(response.status, {
      'content-type': response.type,
      'cache-control': 'no-store',
      'content-security-policy': NEVER_IN_A_FRAME,
    });
    res.end(req.method === 'HEAD' ? undefined : response.body);

    const fields = { method: req.method, url: req.url, status: response.status, ms: Date.now() - startedAt };
    if (response.status >= 400) logger.warn('Request failed', { ...fields, error: response.error });
    else logger.debug('Request', fields);
  });
}

function json(data, status = 200) {
  return { status, type: CONTENT_TYPES['.json'], body: JSON.stringify(data), error: data?.error };
}

/**
 * There is no login, so the browser's same-origin rule is all that keeps a website someone has
 * open from driving the lights through their browser. These checks close the ways around it for
 * requests; NEVER_IN_A_FRAME covers a tap tricked onto a hidden copy of the page.
 * Requests with no Origin (curl, scripts) pass: they are not a browser acting for another site.
 */
function refuseOtherWebsites(req) {
  const host = (req.headers.host ?? '').toLowerCase();
  if (!OWN_HOST.test(host)) {
    throw new ForbiddenError(
      `"${host}" is not an address this server answers to. Open the page by this computer's ` +
        'short name (no dots), its .local or .ts.net name, or its IP address',
    );
  }
  if (req.method !== 'POST') return;

  // A browser says which page a command comes from: it has to be the one served here.
  const { origin } = req.headers;
  if (origin !== undefined && !(URL.canParse(origin) && new URL(origin).host === host)) {
    throw new ForbiddenError(
      `This request came from another site (${origin}). ` +
        'Commands are only accepted from the page this server serves',
    );
  }
  // A browser posts forms and plain text for any site, but JSON only if the server says it may,
  // and this one never does.
  if (!/^application\/json/i.test(req.headers['content-type'] ?? '')) {
    throw new UnsupportedMediaTypeError(
      'Send the body as JSON, with the header Content-Type: application/json',
    );
  }
}

function parsePathname(url) {
  try {
    return new URL(url, 'http://localhost').pathname;
  } catch {
    throw new ValidationError('Malformed URL');
  }
}

function splitPath(pathname) {
  try {
    return pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    throw new ValidationError('Malformed URL');
  }
}

async function readJson(req) {
  // Decoded once, at the end: a character split across two chunks would otherwise be garbled.
  const chunks = [];
  let bytes = 0;
  try {
    for await (const chunk of req) {
      bytes += chunk.length;
      // Past the limit the rest is still received, just not kept: stopping part-way leaves the
      // connection stuck on the unread remainder, and the next request on it is never answered.
      if (bytes <= MAX_BODY_BYTES) chunks.push(chunk);
    }
  } catch (err) {
    // The client hung up part-way through sending: a failed request, not a server bug.
    if (err.code === 'ECONNRESET') throw new ValidationError('Request was cut off before it was complete');
    throw err;
  }
  if (bytes > MAX_BODY_BYTES) throw new ValidationError('Request body is too large');
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new ValidationError('Request body is not valid JSON');
  }
}

async function serveStatic(publicDir, pathname) {
  const relative = pathname === '/' ? 'index.html' : splitPath(pathname).join(path.sep);
  const file = path.resolve(publicDir, relative);
  // Never serve anything outside the public folder, whatever the URL says.
  // A NUL byte can never be part of a file name; fs would throw a TypeError for it.
  if (!file.startsWith(publicDir + path.sep) || file.includes('\0')) throw new NotFoundError('Not found');
  try {
    const body = await fs.readFile(file);
    return { status: 200, type: CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream', body };
  } catch (err) {
    if (NO_SUCH_FILE_CODES.has(err.code)) throw new NotFoundError('Not found');
    throw err;
  }
}
