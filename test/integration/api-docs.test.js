// Keeps docs/api.md true: every ```http example in it is sent to a real server in order, and its
// answer must match. An example answer may leave fields out; the ones it shows must be right.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import * as errors from '../../src/errors.js';
import { FakeBridge } from '../support/fake-bridge.js';
import { startTestApp } from '../support/test-app.js';

const DOC = fs.readFileSync(new URL('../../docs/api.md', import.meta.url), 'utf8');

/** Each ```http block as {method, url, body, status, answer}. */
function examples() {
  return [...DOC.matchAll(/```http\n([\s\S]*?)```/g)].map(([, block]) => {
    const [request, response] = block.trim().split(/\n\s*\n/);
    const [line, ...body] = request.split('\n');
    const [method, url] = line.split(' ');
    const [status, ...answer] = response.split('\n');
    return {
      method,
      url,
      body: body.length ? JSON.parse(body.join('\n')) : undefined,
      status: Number(status),
      answer: answer.length ? JSON.parse(answer.join('\n')) : undefined,
    };
  });
}

/** Asserts that `actual` has every field `shown` has, with the same value. Lists must match in length. */
function assertShows(actual, shown, where) {
  if (shown === null || typeof shown !== 'object') return assert.deepEqual(actual, shown, where);
  if (Array.isArray(shown)) {
    assert.ok(Array.isArray(actual), `${where} should be a list`);
    assert.equal(actual.length, shown.length, `${where} length`);
    shown.forEach((item, i) => assertShows(actual[i], item, `${where}[${i}]`));
    return;
  }
  for (const [key, value] of Object.entries(shown)) assertShows(actual?.[key], value, `${where}.${key}`);
}

test('every example in docs/api.md gives the answer it shows', async (t) => {
  const bridge = new FakeBridge();
  await bridge.start();
  t.after(() => bridge.stop());
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-docs-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const hue = { ip: bridge.address, username: bridge.username, bridgeId: bridge.bridgeId };
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ hue }));
  const app = await startTestApp({ dataDir });
  t.after(() => app.stop());

  const all = examples();
  assert.ok(all.length >= 10, `found ${all.length} examples`);
  for (const { method, url, body, status, answer } of all) {
    const where = `${method} ${url}`;
    const res = await app.send(method, url, {
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? [] : JSON.stringify(body),
    });
    assert.equal(res.status, status, `${where}: ${JSON.stringify(res.body)}`);
    if (answer !== undefined) assertShows(res.body, answer, where);
    if (status === 201) assert.equal(res.headers.location, `/api/v1/groups/${res.body.id}`);
  }
});

test('the error table in docs/api.md lists every error the server can answer with', () => {
  const kinds = Object.values(errors).filter((value) => value?.prototype instanceof errors.AppError);
  for (const error of [new errors.AppError('x'), ...kinds.map((Kind) => new Kind('x'))]) {
    const row = new RegExp(`^\\| ${error.status} +\\| \`${error.code}\` +\\|`, 'm');
    assert.match(DOC, row, `${error.status} ${error.code}`);
  }
});
