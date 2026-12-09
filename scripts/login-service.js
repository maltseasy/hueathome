import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { zigbeeNode } from '../src/drivers/zigbee/node-version.js';

/** launchd unloads a service in the background and refuses to load it again until that has finished. */
const UNLOAD_TIMEOUT_MS = 15_000;
const UNLOAD_POLL_MS = 200;

/** The server's settings (see src/config.js). */
const REMEMBERED_ENV = ['PORT', 'HOST', 'DATA_DIR', 'LOG_LEVEL'];
/** Homebrew's Node 24, on Apple silicon and on Intel. It is not on PATH unless someone puts it there. */
const NODE_24 = ['/opt/homebrew/opt/node@24/bin/node', '/usr/local/opt/node@24/bin/node'];

/**
 * The settings in an environment that the service must be given again every time it starts,
 * so it keeps running the way it was installed.
 * @param {Record<string, string|undefined>} env
 * @returns {Record<string, string>}
 */
export function rememberedEnv(env) {
  return Object.fromEntries(REMEMBERED_ENV.filter((name) => env[name]).map((name) => [name, env[name]]));
}

/**
 * One line for the install command to print. Every install starts afresh, so one that leaves a
 * setting out has just put it back to its default, and with HOST nothing else would show it:
 * the page goes on working at the old address.
 * @param {Record<string, string>} env what rememberedEnv found
 * @returns {string}
 */
export function settingsSummary(env) {
  const given = REMEMBERED_ENV.filter((name) => env[name]).map((name) => `${name}=${env[name]}`);
  const left = REMEMBERED_ENV.filter((name) => !env[name]);
  const summary = `Settings given: ${given.join(' ') || 'none'}.`;
  return left.length ? `${summary} At their defaults: ${left.join(', ')}.` : summary;
}

/**
 * The service's environment with KEEP_AWAKE set, so the server holds the Mac awake while it runs:
 * automations must fire on time, and a sleeping Mac answers nobody. The server starts `caffeinate`
 * itself (src/keep-awake.js) rather than being started by it, because macOS grants local network
 * access per launched program: node has it, and a service launched as caffeinate cannot reach the
 * bridge until someone at the Mac allows it.
 * @param {Record<string, string>} env
 * @returns {Record<string, string>}
 */
export function keptAwake(env) {
  return { ...env, KEEP_AWAKE: '1' };
}

/**
 * The Zigbee stick's port for this install. Unlike the other settings it is kept from the installed
 * service when it is not given, so a plain reinstall does not switch off the bulbs on the stick; an
 * empty ZIGBEE_PORT does.
 * @param {Record<string, string|undefined>} env
 * @param {string|null} installed the port the installed service has
 * @returns {{port: string|null, kept: boolean}}
 */
export function zigbeePort(env, installed) {
  if (env.ZIGBEE_PORT !== undefined) return { port: env.ZIGBEE_PORT || null, kept: false };
  return { port: installed, kept: installed !== null };
}

/**
 * The Node the service runs on: the one on PATH, unless the Zigbee stack does not list it and
 * Homebrew's Node 24 is there to run it instead.
 * @param {object} options
 * @param {boolean} options.zigbee whether the service drives a Zigbee stick
 * @param {string} options.onPath path of the node on PATH
 * @param {(node: string) => string} options.versionOf runs a node to learn its version
 * @param {(file: string) => boolean} [options.exists]
 * @returns {{path: string, version: string, listed: boolean}} `listed`: fit for what it has to run
 */
export function serviceNode({ zigbee, onPath, versionOf, exists = fs.existsSync }) {
  const version = versionOf(onPath);
  if (!zigbee || zigbeeNode(version) === 'listed') return { path: onPath, version, listed: true };
  const node24 = NODE_24.find(exists);
  if (node24) return { path: node24, version: versionOf(node24), listed: true };
  return { path: onPath, version, listed: false };
}

const xml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fromXml = (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** A macOS LaunchAgent for one program: it starts at login and is restarted if it ever stops. */
export class LoginService {
  #label;
  #domain;
  #plistFile;
  #logFile;
  #launchctl;
  #wait;
  #unloadTimeoutMs;

  /**
   * @param {object} options
   * @param {string} options.label reverse-DNS name launchd knows the service by
   * @param {string} options.domain launchd domain to load it into, e.g. "gui/501"
   * @param {string} options.plistFile where the service definition is written
   * @param {string} options.logFile receives the program's output
   * @param {(...args: string[]) => string} options.launchctl runs launchctl; throws when it fails
   * @param {(ms: number) => Promise<void>} [options.wait]
   * @param {number} [options.unloadTimeoutMs]
   */
  constructor({
    label,
    domain,
    plistFile,
    logFile,
    launchctl,
    wait = sleep,
    unloadTimeoutMs = UNLOAD_TIMEOUT_MS,
  }) {
    this.#label = label;
    this.#domain = domain;
    this.#plistFile = plistFile;
    this.#logFile = logFile;
    this.#launchctl = launchctl;
    this.#wait = wait;
    this.#unloadTimeoutMs = unloadTimeoutMs;
  }

  /**
   * Starts the program now and at every login, replacing any earlier installation.
   * @param {object} job
   * @param {string[]} job.program the executable followed by its arguments
   * @param {string} job.workingDirectory
   * @param {Record<string, string>} job.env
   */
  async install(job) {
    await this.uninstall();
    fs.mkdirSync(path.dirname(this.#plistFile), { recursive: true });
    fs.writeFileSync(this.#plistFile, this.#plist(job));
    this.#launchctl('bootstrap', this.#domain, this.#plistFile);
  }

  /** One of the environment variables the installed service starts with, or null. */
  installedEnv(name) {
    let plist;
    try {
      plist = fs.readFileSync(this.#plistFile, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
    const value = plist.match(new RegExp(`<key>${name}</key><string>([^<]*)</string>`))?.[1];
    return value ? fromXml(value) : null;
  }

  async uninstall() {
    if (this.#print() !== null) {
      this.#launchctl('bootout', this.#target);
      await this.#unloaded();
    }
    fs.rmSync(this.#plistFile, { force: true });
  }

  /** @returns {{installed: boolean, pid: string|null}} pid is null when installed but not running */
  status() {
    const info = this.#print();
    return { installed: info !== null, pid: info?.match(/^\s*pid = (\d+)/m)?.[1] ?? null };
  }

  get #target() {
    return `${this.#domain}/${this.#label}`;
  }

  /** launchd's description of the service, or null when it is not loaded. */
  #print() {
    try {
      return this.#launchctl('print', this.#target);
    } catch {
      return null;
    }
  }

  async #unloaded() {
    for (let waited = 0; this.#print() !== null; waited += UNLOAD_POLL_MS) {
      if (waited >= this.#unloadTimeoutMs) {
        const seconds = Math.round(this.#unloadTimeoutMs / 1000);
        throw new Error(
          `The running service did not stop within ${seconds} ${seconds === 1 ? 'second' : 'seconds'}. Run the command again.`,
        );
      }
      await this.#wait(UNLOAD_POLL_MS);
    }
  }

  #plist({ program, workingDirectory, env }) {
    const string = (text) => `<string>${xml(text)}</string>`;
    const variables = Object.entries(env)
      .map(([name, value]) => `    <key>${xml(name)}</key>${string(value)}`)
      .join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${string(this.#label)}
  <key>ProgramArguments</key>
  <array>
${program.map((argument) => `    ${string(argument)}`).join('\n')}
  </array>
  <key>WorkingDirectory</key>${string(workingDirectory)}
  <key>EnvironmentVariables</key>
  <dict>
${variables}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key>${string(this.#logFile)}
  <key>StandardErrorPath</key>${string(this.#logFile)}
</dict>
</plist>
`;
  }
}
