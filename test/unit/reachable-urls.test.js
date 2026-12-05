import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reachableUrls, tailnetUrl } from '../../src/reachable-urls.js';

/** A computer with a home-network address and Tailscale running, as os.networkInterfaces() reports it. */
const INTERFACES = {
  lo0: [
    { family: 'IPv4', address: '127.0.0.1' },
    { family: 'IPv6', address: '::1' },
  ],
  en0: [
    { family: 'IPv4', address: '10.0.0.5' },
    { family: 'IPv6', address: 'fe80::1' },
  ],
  utun4: [
    { family: 'IPv4', address: '100.101.102.103' },
    { family: 'IPv6', address: 'fd7a:115c:a1e0::1' },
  ],
};
const HERE = { port: 8787, hostname: 'Home-Mac.local', interfaces: INTERFACES };

test('listening on every interface: localhost, the computer name and its Tailscale address', () => {
  for (const host of ['0.0.0.0', '::']) {
    assert.deepEqual(
      reachableUrls({ ...HERE, host }),
      ['http://localhost:8787', 'http://home-mac:8787', 'http://100.101.102.103:8787'],
      `HOST=${host}`,
    );
  }
});

test('listening on one address: only that address, because the others would not answer', () => {
  assert.deepEqual(reachableUrls({ ...HERE, host: '100.101.102.103' }), ['http://100.101.102.103:8787']);
  assert.deepEqual(reachableUrls({ ...HERE, host: '127.0.0.1', port: 9000 }), ['http://127.0.0.1:9000']);
  assert.deepEqual(reachableUrls({ ...HERE, host: 'localhost' }), ['http://localhost:8787']);
});

test('an IPv6 address is written in the brackets a browser needs', () => {
  assert.deepEqual(reachableUrls({ ...HERE, host: '::1' }), ['http://[::1]:8787']);
});

test('only addresses in the range Tailscale uses are listed, not every address starting with 100', () => {
  const interfaces = {
    en0: [{ family: 'IPv4', address: '100.63.255.254' }],
    en1: [{ family: 'IPv4', address: '100.128.0.1' }],
    utun4: [{ family: 'IPv4', address: '100.64.0.1' }],
    utun5: [{ family: 'IPv4', address: '100.127.255.254' }],
    // An interface that is down is listed with no addresses.
    utun6: undefined,
  };
  assert.deepEqual(reachableUrls({ ...HERE, host: '0.0.0.0', interfaces }), [
    'http://localhost:8787',
    'http://home-mac:8787',
    'http://100.64.0.1:8787',
    'http://100.127.255.254:8787',
  ]);
});

test('the computer name is given without its network domain, the form the server answers to', () => {
  for (const hostname of ['home-mac', 'Home-Mac.local', 'Home-Mac.lan', 'home-mac.home.example']) {
    const [, byName] = reachableUrls({ ...HERE, host: '0.0.0.0', hostname });
    assert.equal(byName, 'http://home-mac:8787', hostname);
  }
});

test('the tailnet address is the Tailscale one, or none', () => {
  const interfaces = {
    en0: [{ family: 'IPv4', address: '192.168.1.5' }],
    utun3: [{ family: 'IPv4', address: '100.101.102.103' }],
  };
  assert.equal(tailnetUrl({ port: 8787, interfaces }), 'http://100.101.102.103:8787');
  assert.equal(tailnetUrl({ port: 8787, interfaces: { en0: interfaces.en0 } }), null);
});
