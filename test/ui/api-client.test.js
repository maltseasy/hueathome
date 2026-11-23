import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiClient } from '../../public/js/api-client.js';

function clientReturning(status, body) {
  const requests = [];
  const fetch = async (url, options) => {
    requests.push({ url, options });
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

test('getState is a plain GET', async () => {
  const { requests, client } = clientReturning(200, { devices: [] });
  assert.deepEqual(await client.getState(), { devices: [] });
  assert.deepEqual(requests, [{ url: '/api/state', options: {} }]);
});

test('commands are JSON POSTs to the right address, with ids escaped', async () => {
  const { requests, client } = clientReturning(200, { ok: true });
  await client.setDevice('hue', 'a/b c', { on: true });
  await client.setGroup('hue', '10', { brightness: 5 });
  await client.runAction('hue', 'pair', { ip: '10.0.0.2' });
  await client.runAction('hue', 'unpair');
  await client.renameDevice('hue', 'a/b', 'Desk lamp');
  await client.renameGroup('hue', '10', 'Bedroom');

  assert.deepEqual(
    requests.map((r) => [r.options.method, r.url, r.options.body]),
    [
      ['POST', '/api/devices/hue/a%2Fb%20c', '{"on":true}'],
      ['POST', '/api/groups/hue/10', '{"brightness":5}'],
      ['POST', '/api/drivers/hue/actions/pair', '{"ip":"10.0.0.2"}'],
      ['POST', '/api/drivers/hue/actions/unpair', '{}'],
      ['POST', '/api/devices/hue/a%2Fb/name', '{"name":"Desk lamp"}'],
      ['POST', '/api/groups/hue/10/name', '{"name":"Bedroom"}'],
    ],
  );
  assert.equal(requests[0].options.headers['content-type'], 'application/json');
});

test("a failed request throws the server's message", async () => {
  const { client } = clientReturning(502, { error: 'The bridge refused: nope' });
  await assert.rejects(client.setDevice('hue', '1', { on: true }), { message: 'The bridge refused: nope' });
});

test('a failed request without a readable body still throws something useful', async () => {
  const { client } = clientReturning(500, undefined);
  await assert.rejects(client.getState(), { message: 'Request failed (500)' });
});

test('a network failure is reported in plain words', async () => {
  const client = new ApiClient({
    fetch: async () => {
      throw new TypeError('Failed to fetch');
    },
  });
  await assert.rejects(client.getState(), { message: "Can't reach the server" });
});
