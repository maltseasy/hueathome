// Runs the server as a macOS background service (a launchd "LaunchAgent"): it
// starts when you log in and is restarted if it ever stops.
//
//   npm run service:install     start now and at every login (also use this after moving the folder)
//   npm run service:uninstall   stop and remove
//   npm run service:status      is it running, and where are the logs
//
// PORT, HOST and LOG_LEVEL set when installing are remembered by the service.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LABEL = 'com.hueathome.server';
const REMEMBERED_ENV = ['PORT', 'HOST', 'LOG_LEVEL'];
const projectDir = path.resolve(import.meta.dirname, '..');
const plistFile = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const logFile = path.join(os.homedir(), 'Library', 'Logs', 'hueathome.log');
const domain = `gui/${os.userInfo().uid}`;

const xml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The `node` on PATH rather than its resolved location, so the service survives Node upgrades. */
function nodePath() {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    const candidate = path.join(dir, 'node');
    if (dir && fs.existsSync(candidate)) return candidate;
  }
  return process.execPath;
}

function plist() {
  const env = REMEMBERED_ENV.filter((name) => process.env[name])
    .map((name) => `    <key>${name}</key><string>${xml(process.env[name])}</string>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(nodePath())}</string>
    <string>${xml(path.join(projectDir, 'src', 'main.js'))}</string>
  </array>
  <key>WorkingDirectory</key><string>${xml(projectDir)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${env}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>${xml(logFile)}</string>
  <key>StandardErrorPath</key><string>${xml(logFile)}</string>
</dict>
</plist>
`;
}

function launchctl(...args) {
  return execFileSync('launchctl', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function isLoaded() {
  try {
    launchctl('print', `${domain}/${LABEL}`);
    return true;
  } catch {
    return false;
  }
}

function uninstall() {
  if (isLoaded()) launchctl('bootout', `${domain}/${LABEL}`);
  fs.rmSync(plistFile, { force: true });
}

const commands = {
  install() {
    uninstall();
    fs.mkdirSync(path.dirname(plistFile), { recursive: true });
    fs.writeFileSync(plistFile, plist());
    launchctl('bootstrap', domain, plistFile);
    console.log(`Installed and started. It will start again at every login.\nLogs: ${logFile}`);
  },
  uninstall() {
    uninstall();
    console.log('Stopped and removed.');
  },
  status() {
    if (!isLoaded()) {
      console.log('Not installed. Run: npm run service:install');
      return;
    }
    const info = launchctl('print', `${domain}/${LABEL}`);
    const pid = info.match(/^\s*pid = (\d+)/m)?.[1];
    console.log(pid ? `Running (pid ${pid}).` : 'Installed but not running; check the logs.');
    console.log(`Logs: ${logFile}`);
  },
};

if (process.platform !== 'darwin') {
  console.error('The service scripts only support macOS.');
  process.exit(1);
}
const command = commands[process.argv[2]];
if (!command) {
  console.error(`Usage: node scripts/service.js <${Object.keys(commands).join('|')}>`);
  process.exit(1);
}
command();
