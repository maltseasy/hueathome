import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import {
  LoginService,
  keptAwake,
  rememberedEnv,
  serviceNode,
  settingsSummary,
  zigbeePort,
} from '../../scripts/login-service.js';

/** Stands in for launchctl, including the way real launchd finishes unloading in the background. */
class FakeLaunchd {
  loaded = false;
  /** After a bootout, how many more checks still find the old service. */
  lingerChecks = 0;
  calls = [];
  #unloading = false;

  run = (command, ...args) => {
    this.calls.push([command, ...args]);
    if (command === 'print') {
      if (this.#unloading && this.lingerChecks-- <= 0) {
        this.loaded = false;
        this.#unloading = false;
      }
      if (!this.loaded) throw new Error('Could not find service');
      return 'com.example.app = {\n\tstate = running\n\tpid = 4242\n}\n';
    }
    if (command === 'bootout') {
      this.#unloading = true;
      return '';
    }
    if (command === 'bootstrap') {
      if (this.loaded) throw new Error('Bootstrap failed: 5: Input/output error');
      this.loaded = true;
      return '';
    }
    throw new Error(`Unexpected launchctl ${command}`);
  };

  get commands() {
    return this.calls.map(([command]) => command);
  }
}

const JOB = {
  program: ['/usr/local/bin/node', '/Users/me/app/src/main.js'],
  workingDirectory: '/Users/me/app',
  env: { PORT: '9000' },
};

let dir;
let launchd;
let service;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hueathome-service-'));
  launchd = new FakeLaunchd();
  service = new LoginService({
    label: 'com.example.app',
    domain: 'gui/501',
    plistFile: path.join(dir, 'agents', 'com.example.app.plist'),
    logFile: '/Users/me/Library/Logs/app.log',
    launchctl: launchd.run,
    wait: async () => {},
    unloadTimeoutMs: 1000,
  });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const definition = () => fs.readFileSync(path.join(dir, 'agents', 'com.example.app.plist'), 'utf8');

test('installing writes the service definition and starts it', async () => {
  await service.install(JOB);
  assert.equal(launchd.loaded, true);
  assert.deepEqual(launchd.calls.at(-1), [
    'bootstrap',
    'gui/501',
    path.join(dir, 'agents', 'com.example.app.plist'),
  ]);
  const plist = definition();
  assert.match(plist, /<key>Label<\/key><string>com\.example\.app<\/string>/);
  assert.match(
    plist,
    /<string>\/usr\/local\/bin\/node<\/string>\s*<string>\/Users\/me\/app\/src\/main\.js<\/string>/,
  );
  assert.match(plist, /<key>WorkingDirectory<\/key><string>\/Users\/me\/app<\/string>/);
  assert.match(plist, /<key>PORT<\/key><string>9000<\/string>/);
  assert.match(plist, /<key>RunAtLoad<\/key><true\/>/);
  assert.match(plist, /<key>KeepAlive<\/key><true\/>/);
  assert.match(plist, /<key>StandardOutPath<\/key><string>\/Users\/me\/Library\/Logs\/app\.log<\/string>/);
});

test('the service starts node itself and asks the server to keep the Mac awake', async () => {
  await service.install({ ...JOB, env: keptAwake(JOB.env) });
  // Started as node, not as caffeinate: macOS gives local network access per launched program.
  assert.match(
    definition(),
    /<key>ProgramArguments<\/key>\s*<array>\s*<string>\/usr\/local\/bin\/node<\/string>\s*<string>\/Users\/me\/app\/src\/main\.js<\/string>\s*<\/array>/,
  );
  assert.match(definition(), /<key>KEEP_AWAKE<\/key><string>1<\/string>/);
  assert.deepEqual(
    launchd.commands,
    ['print', 'bootstrap'],
    'only launchctl was asked, and only through the fake',
  );
});

test('regression: reinstalling over a running service waits for the old one to unload first', async () => {
  launchd.loaded = true;
  launchd.lingerChecks = 3;
  await service.install(JOB);
  assert.equal(launchd.loaded, true);
  assert.deepEqual(launchd.commands, ['print', 'bootout', 'print', 'print', 'print', 'print', 'bootstrap']);
});

test('if the old service never unloads, installing fails saying what to do, and starts nothing', async () => {
  launchd.loaded = true;
  launchd.lingerChecks = Infinity;
  await assert.rejects(service.install(JOB), /did not stop within 1 second.*Run the command again/);
  assert.equal(launchd.commands.includes('bootstrap'), false);
});

test('uninstalling stops the service and removes its definition; doing it twice is fine', async () => {
  await service.install(JOB);
  await service.uninstall();
  assert.equal(launchd.loaded, false);
  assert.equal(fs.existsSync(path.join(dir, 'agents', 'com.example.app.plist')), false);
  await service.uninstall();
});

test('status reports whether the service is installed, and its pid when running', async () => {
  assert.deepEqual(service.status(), { installed: false, pid: null });
  await service.install(JOB);
  assert.deepEqual(service.status(), { installed: true, pid: '4242' });
});

test('paths and values with XML special characters are escaped in the definition', async () => {
  await service.install({ ...JOB, workingDirectory: '/Users/me/R&D <lab>', env: { HOST: 'a&b' } });
  assert.match(definition(), /<string>\/Users\/me\/R&amp;D &lt;lab&gt;<\/string>/);
  assert.match(definition(), /<key>HOST<\/key><string>a&amp;b<\/string>/);
});

test('every setting given when installing is kept for the service, and nothing else from the environment', () => {
  const settings = {
    PORT: '9000',
    HOST: '100.101.102.103',
    DATA_DIR: '/Users/me/lights',
    LOG_LEVEL: 'debug',
  };
  assert.deepEqual(rememberedEnv({ ...settings, HOME: '/Users/me', SHELL: '/bin/zsh' }), settings);
  assert.deepEqual(rememberedEnv({ HOME: '/Users/me', PORT: '' }), {});
});

test('installing says which settings it was given and which are back at their defaults', () => {
  assert.equal(
    settingsSummary({ HOST: '100.101.102.103' }),
    'Settings given: HOST=100.101.102.103. At their defaults: PORT, DATA_DIR, LOG_LEVEL.',
  );
  assert.equal(
    settingsSummary({}),
    'Settings given: none. At their defaults: PORT, HOST, DATA_DIR, LOG_LEVEL.',
  );
  assert.equal(
    settingsSummary({
      PORT: '9000',
      HOST: '100.101.102.103',
      DATA_DIR: '/Users/me/lights',
      LOG_LEVEL: 'debug',
    }),
    'Settings given: PORT=9000 HOST=100.101.102.103 DATA_DIR=/Users/me/lights LOG_LEVEL=debug.',
  );
});

test('the Zigbee port of the installed service is kept unless one is given, and an empty one turns Zigbee off', async () => {
  assert.equal(service.installedEnv('ZIGBEE_PORT'), null, 'nothing is installed');
  await service.install(JOB);
  assert.equal(service.installedEnv('ZIGBEE_PORT'), null, 'installed without Zigbee');
  await service.install({ ...JOB, env: { ZIGBEE_PORT: '/dev/cu.a&b' } });
  const installed = service.installedEnv('ZIGBEE_PORT');
  assert.equal(installed, '/dev/cu.a&b');
  assert.deepEqual(zigbeePort({}, installed), { port: installed, kept: true });
  assert.deepEqual(zigbeePort({ ZIGBEE_PORT: '/dev/cu.b' }, installed), { port: '/dev/cu.b', kept: false });
  assert.deepEqual(zigbeePort({ ZIGBEE_PORT: '' }, installed), { port: null, kept: false });
  assert.deepEqual(zigbeePort({}, null), { port: null, kept: false });
});

test('with Zigbee the service runs on Homebrew Node 24 when the node on PATH will not do', () => {
  const NODE_24 = '/opt/homebrew/opt/node@24/bin/node';
  const choose = (zigbee, onPath, installed) =>
    serviceNode({
      zigbee,
      onPath: '/bin/node',
      versionOf: (node) => (node === NODE_24 ? '24.23.0' : onPath),
      exists: (file) => installed && file === NODE_24,
    });
  const unchanged = { path: '/bin/node', version: '26.14.0', listed: true };
  assert.deepEqual(choose(false, '26.14.0', true), unchanged, 'without Zigbee nothing changes');
  assert.deepEqual(choose(true, '26.14.0', true), { path: NODE_24, version: '24.23.0', listed: true });
  assert.deepEqual(choose(true, '26.14.0', false), { ...unchanged, listed: false });
  assert.deepEqual(choose(true, '24.1.0', true), { ...unchanged, version: '24.1.0' });
});
