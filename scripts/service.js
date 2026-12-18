// Runs the server as a macOS login service (launchd): `npm run service:install` / `service:uninstall`.
// An install builds the page and restarts the server. With a Zigbee stick it also runs Zigbee2MQTT on it, as
// a service of its own that an install leaves running. It keeps the stick of the last install unless
// ZIGBEE_PORT is given: its address, `auto` for a stick Zigbee2MQTT can find by itself (macOS names one
// after the USB port it is in, so an address is good until it is moved), or empty for no stick.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SERVER = 'com.hueathome.server';
const ZIGBEE = 'com.hueathome.zigbee2mqtt';
/** Mosquitto, on this Mac only (`brew install mosquitto`). */
const MQTT_URL = 'mqtt://127.0.0.1:1883';
/** Zigbee2MQTT needs Node 24, and macOS gives the Local Network permission to the exact program. */
const NODE_24 = '/opt/homebrew/opt/node@24/bin/node';
const node = fs.existsSync(NODE_24) ? NODE_24 : process.execPath;
const root = path.resolve(import.meta.dirname, '..');
const data = process.env.DATA_DIR ?? path.join(root, 'data');
const plist = (label) => path.join(os.homedir(), 'Library', 'LaunchAgents', `${label}.plist`);
const logs = (name) => path.join(os.homedir(), 'Library', 'Logs', `${name}.log`);
const domain = `gui/${os.userInfo().uid}`;
const launchctl = (...args) => execFileSync('launchctl', args, { stdio: 'pipe' });
const string = (text) => `<string>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</string>`;
const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');

/**
 * Whether launchd has a service. Where launchctl may not ask (a sandbox), the install ends before it stops
 * anything: launchd takes a stop from there only half way, and a service so stopped is removed, not started
 * again, the next time it exits.
 */
function loaded(label) {
  try {
    launchctl('print', `${domain}/${label}`);
    return true;
  } catch (err) {
    if (err.status === 113 || /Could not find service/.test(err.stderr)) return false;
    const why = String(err.stderr).trim();
    throw new Error(`launchctl cannot be used from here (${why}). Run this in Terminal.`, { cause: err });
  }
}

function bootout(label) {
  if (!loaded(label)) return;
  try {
    launchctl('bootout', `${domain}/${label}`);
  } catch {
    // It is still stopping (from a bootout just before, say): launchd lets it go once it has exited.
  }
}

/** Writes a login service and starts it. With `keep`, one that runs as written is left running. */
function install(label, args, env, cwd, log, keep = false) {
  const pairs = Object.entries(env).map(([key, value]) => `<key>${key}</key>${string(value)}`);
  const text = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key>${string(label)}
  <key>ProgramArguments</key><array>${args.map(string).join('')}</array>
  <key>WorkingDirectory</key>${string(cwd)}
  <key>EnvironmentVariables</key><dict>${pairs.join('')}</dict>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key>${string(log)}<key>StandardErrorPath</key>${string(log)}
</dict></plist>
`;
  if (keep && read(plist(label)) === text && loaded(label)) return;
  bootout(label);
  fs.writeFileSync(plist(label), text);
  // launchd takes a moment to let go of the old service, and refuses the new one until it has.
  for (let attempt = 1; ; attempt++) {
    try {
      launchctl('bootstrap', domain, plist(label));
      break;
    } catch (err) {
      if (attempt === 15) throw err;
      execFileSync('sleep', ['1']);
    }
  }
}

/**
 * Zigbee2MQTT's settings, written once: from then on the file is its own, and holds the network's key.
 * The network of the driver this replaced (its key in config.json, its devices in data/zigbee) is carried
 * over, so that no bulb needs pairing again.
 */
function settle(folder) {
  const file = path.join(folder, 'configuration.yaml');
  if (fs.existsSync(file)) return;
  const old = JSON.parse(read(path.join(data, 'config.json')) || '{}').zigbee;
  const network = old
    ? { pan_id: old.panID, ext_pan_id: old.extendedPanID, network_key: old.networkKey }
    : { pan_id: 'GENERATE', ext_pan_id: 'GENERATE', network_key: 'GENERATE' };
  const settings = {
    version: 5,
    mqtt: { server: MQTT_URL },
    // A SONOFF Dongle Plus MG24 (EmberZNet). Another stick may need another adapter here.
    serial: { adapter: 'ember', baudrate: 115_200, rtscts: false },
    advanced: { ...network, channel: old?.channelList[0] ?? 20, log_output: ['file'] },
    // A bulb switched off at the wall is found away within two minutes, and back as soon as it has power.
    availability: { enabled: true, active: { timeout: 1, backoff: false } },
    // The broker keeps what each device last said, for a server that starts later.
    device_options: { retain: true },
    // Its own page, on this Mac only: a device's own settings, firmware updates, the map of the network.
    frontend: { enabled: true, host: '127.0.0.1', port: 8088 },
  };
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  for (const name of old ? ['database.db', 'coordinator_backup.json'] : []) {
    const from = path.join(data, 'zigbee', name);
    if (fs.existsSync(from)) fs.copyFileSync(from, path.join(folder, name));
  }
  fs.writeFileSync(file, JSON.stringify(settings, null, 2), { mode: 0o600 }); // YAML takes JSON
}

if (process.argv[2] === 'uninstall') {
  for (const label of [SERVER, ZIGBEE]) {
    bootout(label);
    fs.rmSync(plist(label), { force: true });
  }
  console.log('Removed the login service.');
} else {
  const last = read(plist(ZIGBEE));
  const port = /<key>ZIGBEE2MQTT_CONFIG_SERIAL_PORT<\/key>\s*<string>([^<]*)</.exec(last)?.[1];
  const stick = process.env.ZIGBEE_PORT ?? port ?? (last && 'auto');
  const env = { KEEP_AWAKE: '1', ...(stick ? { MQTT_URL } : {}) };
  for (const key of ['PORT', 'HOST', 'DATA_DIR', 'LOG_LEVEL'])
    if (process.env[key]) env[key] = process.env[key];
  execFileSync(node, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build'], {
    cwd: root,
    stdio: 'inherit',
  });
  bootout(SERVER); // only now: a build that fails leaves the old service running
  if (stick) {
    const folder = path.join(data, 'zigbee2mqtt');
    settle(folder);
    const program = [node, path.join(root, 'node_modules/zigbee2mqtt/index.js')];
    const settings = { ZIGBEE2MQTT_DATA: folder };
    if (stick !== 'auto') settings.ZIGBEE2MQTT_CONFIG_SERIAL_PORT = stick;
    // Started outside any git repository: inside one it takes itself for a checkout and tries to rebuild.
    install(ZIGBEE, program, settings, '/', logs('hueathome-zigbee2mqtt'), true);
  } else {
    bootout(ZIGBEE);
    fs.rmSync(plist(ZIGBEE), { force: true });
  }
  install(SERVER, [node, path.join(root, 'src/main.js')], env, root, logs('hueathome'));
  const zigbee = stick ? ` and Zigbee2MQTT on the stick (${stick})` : '';
  console.log(`Installed with ${node}${zigbee}. Log: ${logs('hueathome')}`);
}
