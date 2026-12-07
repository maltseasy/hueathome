import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/** launchd unloads a service in the background and refuses to load it again until that has finished. */
const UNLOAD_TIMEOUT_MS = 15_000;
const UNLOAD_POLL_MS = 200;

/** The server's settings (see src/config.js). */
const REMEMBERED_ENV = ['PORT', 'HOST', 'DATA_DIR', 'LOG_LEVEL'];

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

/** macOS's own tool that holds the Mac awake while a program runs; it passes signals on to it. */
const CAFFEINATE = '/usr/bin/caffeinate';

/**
 * A program run so that the Mac does not idle-sleep while it runs (`caffeinate -i`): automations
 * must fire on time, and a sleeping Mac answers nobody. The display may still sleep, and a sleep
 * that happens anyway (the lid closed) is covered by the scheduler's lateness rules.
 * @param {string[]} program the executable followed by its arguments
 * @returns {string[]}
 */
export function keptAwake(program) {
  return [CAFFEINATE, '-i', ...program];
}

const xml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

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
