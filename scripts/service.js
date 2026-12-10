// Runs the server as a macOS login service (launchd): `npm run service:install` / `service:uninstall`.
// An install builds the page and restarts the service. It keeps the Zigbee stick of the last install
// unless ZIGBEE_PORT is given (empty: no stick).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LABEL = 'com.hueathome.server';
/** The Zigbee packages need Node 24, and macOS gives the Local Network permission to the exact program. */
const NODE_24 = '/opt/homebrew/opt/node@24/bin/node';
const node = fs.existsSync(NODE_24) ? NODE_24 : process.execPath;
const root = path.resolve(import.meta.dirname, '..');
const plist = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const log = path.join(os.homedir(), 'Library', 'Logs', 'hueathome.log');
const domain = `gui/${os.userInfo().uid}`;
const launchctl = (...args) => execFileSync('launchctl', args, { stdio: 'pipe' });
const string = (text) => `<string>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</string>`;

function bootout() {
  try {
    launchctl('bootout', `${domain}/${LABEL}`);
  } catch {
    // it was not running
  }
}
if (process.argv[2] === 'uninstall') {
  bootout();
  fs.rmSync(plist, { force: true });
  console.log('Removed the login service.');
} else {
  const last = fs.existsSync(plist) ? fs.readFileSync(plist, 'utf8') : '';
  const stick = process.env.ZIGBEE_PORT ?? /<key>ZIGBEE_PORT<\/key>\s*<string>([^<]*)</.exec(last)?.[1] ?? '';
  const env = { KEEP_AWAKE: '1', ...(stick ? { ZIGBEE_PORT: stick } : {}) };
  for (const key of ['PORT', 'HOST', 'DATA_DIR', 'LOG_LEVEL'])
    if (process.env[key]) env[key] = process.env[key];
  execFileSync(node, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build'], {
    cwd: root,
    stdio: 'inherit',
  });
  bootout(); // only now: a build that fails leaves the old service running
  const pairs = Object.entries(env).map(([key, value]) => `<key>${key}</key>${string(value)}`);
  fs.writeFileSync(
    plist,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key>${string(LABEL)}
  <key>ProgramArguments</key><array>${string(node)}${string(path.join(root, 'src/main.js'))}</array>
  <key>WorkingDirectory</key>${string(root)}
  <key>EnvironmentVariables</key><dict>${pairs.join('')}</dict>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key>${string(log)}<key>StandardErrorPath</key>${string(log)}
</dict></plist>
`,
  );
  // launchd takes a moment to let go of the old service, and refuses the new one until it has.
  for (let attempt = 1; ; attempt++) {
    try {
      launchctl('bootstrap', domain, plist);
      break;
    } catch (err) {
      if (attempt === 15) throw err;
      execFileSync('sleep', ['1']);
    }
  }
  console.log(`Installed with ${node}${stick ? ` and the Zigbee stick at ${stick}` : ''}. Log: ${log}`);
}
