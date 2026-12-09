// Runs the server as a macOS background service (a launchd "LaunchAgent"): it
// starts when you log in and is restarted if it ever stops.
//
//   npm run service:install     start now and at every login (run it again after updating or moving the folder)
//   npm run service:uninstall   stop and remove
//   npm run service:status      is it running, and where are the logs
//
// The service keeps the Mac from idle-sleeping while it runs (caffeinate -i), so automations fire
// on time. The service runs with the PORT, HOST, DATA_DIR and LOG_LEVEL given to that install. Every install
// starts afresh: give them again each time, or the ones left out go back to their defaults. Only
// ZIGBEE_PORT is kept from the last install when it is left out; an empty one turns Zigbee off.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  LoginService,
  keptAwake,
  rememberedEnv,
  serviceNode,
  settingsSummary,
  zigbeePort,
} from './login-service.js';

const LABEL = 'com.hueathome.server';
const projectDir = path.resolve(import.meta.dirname, '..');
const logFile = path.join(os.homedir(), 'Library', 'Logs', 'hueathome.log');

/** The `node` on PATH rather than its resolved location, so the service survives Node upgrades. */
function nodePath() {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    const candidate = path.join(dir, 'node');
    if (dir && fs.existsSync(candidate)) return candidate;
  }
  return process.execPath;
}

const versionOf = (node) => execFileSync(node, ['-p', 'process.versions.node'], { encoding: 'utf8' }).trim();

const service = new LoginService({
  label: LABEL,
  domain: `gui/${os.userInfo().uid}`,
  plistFile: path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`),
  logFile,
  launchctl: (...args) =>
    execFileSync('launchctl', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }),
});

const commands = {
  async install() {
    const env = rememberedEnv(process.env);
    const { port, kept } = zigbeePort(process.env, service.installedEnv('ZIGBEE_PORT'));
    const node = serviceNode({ zigbee: port !== null, onPath: nodePath(), versionOf });
    await service.install({
      program: [node.path, path.join(projectDir, 'src', 'main.js')],
      workingDirectory: projectDir,
      env: keptAwake(port === null ? env : { ...env, ZIGBEE_PORT: port }),
    });
    console.log(
      'Installed and started. It will start again at every login, and keeps the Mac awake while it runs.',
    );
    console.log(settingsSummary(env));
    console.log(
      port === null ? 'Zigbee: off.' : `Zigbee: on, ${port}${kept ? ' (kept from the last install)' : ''}.`,
    );
    console.log(`Node: ${node.version} (${node.path}).`);
    if (!node.listed) {
      console.log(
        'The Zigbee stack does not list this Node version. Run "brew install node@24", then install again.',
      );
    }
    console.log(`Logs: ${logFile}`);
  },
  async uninstall() {
    await service.uninstall();
    console.log('Stopped and removed.');
  },
  status() {
    const { installed, pid } = service.status();
    if (!installed) {
      console.log('Not installed. Run: npm run service:install');
      return;
    }
    console.log(pid ? `Running (pid ${pid}).` : 'Installed but not running; check the logs.');
    console.log(`Logs: ${logFile}`);
  },
};

if (process.platform !== 'darwin') {
  console.error('The service scripts only support macOS.');
  process.exit(1);
}
const commandName = process.argv[2];
if (!Object.hasOwn(commands, commandName)) {
  console.error(`Usage: node scripts/service.js <${Object.keys(commands).join('|')}>`);
  process.exit(1);
}
try {
  await commands[commandName]();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
