import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiClient } from '../../public/js/api-client.js';

function clientReturning(status, body) {
  const requests = [];
  const fetch = async (url, options) => {
    requests.push({ url, ...options, body: options.body && JSON.parse(options.body) });
    return {
      ok: status < 400,
      status,
      json: async () => {
        if (body === undefined) throw new SyntaxError('not json');
        return body;
      },
    };
  };
  return { requests, client: new ApiClient({ fetch }) };
}

test('actions, renames and integration actions go to /api/v1 as JSON, with ids escaped', async () => {
  const { requests, client } = clientReturning(200, { ok: true });
  await client.act([{ device: 'a/b', set: { on: true } }]);
  await client.update('devices', 'a/b c', { name: 'Desk lamp' });
  await client.update('groups', 'bedroom', { name: 'Bedroom' });
  await client.runIntegrationAction('hue', 'pair', { ip: '10.0.0.2' });
  await client.runIntegrationAction('hue', 'unpair');

  assert.deepEqual(
    requests.map((r) => [r.method, r.url, r.body]),
    [
      ['POST', '/api/v1/actions', { actions: [{ device: 'a/b', set: { on: true } }] }],
      ['PATCH', '/api/v1/devices/a%2Fb%20c', { name: 'Desk lamp' }],
      ['PATCH', '/api/v1/groups/bedroom', { name: 'Bedroom' }],
      ['POST', '/api/v1/integrations/hue/pair', { ip: '10.0.0.2' }],
      ['POST', '/api/v1/integrations/hue/unpair', {}],
    ],
  );
  assert.ok(requests.every((r) => r.headers['content-type'] === 'application/json'));
});

test('creating, deleting and the home settings use POST, DELETE without a body, and PATCH /home', async () => {
  const { requests, client } = clientReturning(204, undefined);
  await client.create('groups', { name: 'Nook', type: 'zone', deviceIds: [] });
  await client.remove('devices', 'a/b');
  await client.updateHome({ latitude: 43.65 });
  assert.deepEqual(
    requests.map((r) => [r.method, r.url, r.body, r.headers?.['content-type']]),
    [
      ['POST', '/api/v1/groups', { name: 'Nook', type: 'zone', deviceIds: [] }, 'application/json'],
      ['DELETE', '/api/v1/devices/a%2Fb', undefined, undefined],
      ['PATCH', '/api/v1/home', { latitude: 43.65 }, 'application/json'],
    ],
  );
});

test("a failed request throws the server's message, code and field", async () => {
  const { client } = clientReturning(400, {
    error: { code: 'bad_request', message: '"ip" must be an address', field: 'ip' },
  });
  await assert.rejects(client.runIntegrationAction('hue', 'pair', { ip: 'x' }), {
    message: '"ip" must be an address',
    code: 'bad_request',
    field: 'ip',
    status: 400,
  });
});

test('a failed request without a readable body still throws something useful', async () => {
  const { client } = clientReturning(500, undefined);
  await assert.rejects(client.act([]), { message: 'Request failed (500)' });
});

test('a network failure is reported in plain words', async () => {
  const client = new ApiClient({
    fetch: async () => {
      throw new TypeError('Failed to fetch');
    },
  });
  await assert.rejects(client.act([]), { message: "Can't reach the server. Check this device is online." });
});
