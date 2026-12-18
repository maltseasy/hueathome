import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { claudeDriver } from '../src/drivers/claude.js';

test('a sign-in Claude no longer takes has Settings offer to save a key', async (t) => {
  // Claude's API, played on this Mac: it knows the model, and turns every scene down.
  const api = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url.startsWith('/v1/models/')) return res.end('{"id":"claude-opus-5-5","type":"model"}');
    res.statusCode = 401;
    res.end('{"type":"error","error":{"type":"authentication_error","message":"invalid"}}');
  });
  await new Promise((resolve) => api.listen(0, '127.0.0.1', resolve));
  t.after(() => api.close());
  // A sign-in made with `ant auth login` that cannot be renewed, and no key anywhere.
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hueathome-claude-'));
  t.after(() => fs.rm(dir, { recursive: true }));
  await fs.mkdir(path.join(dir, 'configs'));
  await fs.mkdir(path.join(dir, 'credentials'));
  await fs.writeFile(path.join(dir, 'configs/default.json'), '{"authentication":{"type":"user_oauth"}}');
  const signIn = { type: 'oauth_token', access_token: 'not-a-token' };
  await fs.writeFile(path.join(dir, 'credentials/default.json'), JSON.stringify(signIn), { mode: 0o600 });
  for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_PROFILE'])
    delete process.env[key];
  const url = `http://127.0.0.1:${api.address().port}`;
  Object.assign(process.env, { ANTHROPIC_BASE_URL: url, ANTHROPIC_CONFIG_DIR: dir });

  const driver = claudeDriver({ config: {}, save: async () => {}, log: { info() {}, warn() {} } });
  await new Promise((resolve) => driver.start(() => {}, resolve)); // the sign-in is found
  assert.equal(driver.status().status, 'ok');
  const room = { room: 'Office', about: 'Calm', colors: [], lights: [] };
  await assert.rejects(driver.write(room), { statusCode: 401 });
  const { status, actions } = driver.status();
  assert.deepEqual([status, actions.map((each) => each.name)], ['setup', ['saveKey']]);
});
