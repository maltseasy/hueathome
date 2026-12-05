import { fit, parseChange, unionDescriptors } from './change.js';
import {
  AppError,
  DeviceOffError,
  NotFoundError,
  UnreachableError,
  ValidationError,
  errorBody,
} from './errors.js';

/** Enough for any scene or routine; a bound so one request cannot queue thousands of commands. */
export const MAX_ACTIONS = 20;
/** The group id that means every light without a parent, never a plug. */
export const ALL = 'all';
const TARGETS = ['device', 'group', 'scene'];

/**
 * The one way anything reaches a light: HTTP now, scenes, automations and the animator later.
 * Every decision reads the hub's state, which already holds each earlier success.
 */
export class Engine {
  #hub;
  #store;
  #log;

  /**
   * @param {object} deps
   * @param {import('./device-hub.js').DeviceHub} deps.hub
   * @param {import('./store.js').Store} deps.store
   * @param {import('./logger.js').Logger} deps.logger
   */
  constructor({ hub, store, logger }) {
    this.#hub = hub;
    this.#store = store;
    this.#log = logger;
  }

  /**
   * Validates a POST /actions body in full, so a 400 or 404 means nothing was sent.
   * @param {unknown} body
   * @returns {Array<{device?: string, group?: string, set: import('./change.js').Change}>}
   */
  parseActions(body) {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new ValidationError('Expected a JSON object with "actions"');
    }
    const extra = Object.keys(body).find((key) => key !== 'actions');
    if (extra) throw new ValidationError(`"${extra}" is not a field here`, { field: extra });
    const { actions } = body;
    if (!Array.isArray(actions) || actions.length < 1 || actions.length > MAX_ACTIONS) {
      throw new ValidationError(`"actions" must be a list of 1 to ${MAX_ACTIONS} actions`, {
        field: 'actions',
      });
    }
    return actions.map((action, i) => this.#parseAction(action, `actions[${i}]`));
  }

  #parseAction(action, field) {
    if (action === null || typeof action !== 'object' || Array.isArray(action)) {
      throw new ValidationError('An action must be a JSON object', { field });
    }
    const targets = TARGETS.filter((key) => key in action);
    if (targets.length !== 1) {
      throw new ValidationError('An action names exactly one of "device", "group" or "scene"', { field });
    }
    const [target] = targets;
    const allowed = target === 'scene' ? ['scene', 'transitionMs'] : [target, 'set'];
    const extra = Object.keys(action).find((key) => !allowed.includes(key));
    if (extra) throw new ValidationError(`"${extra}" is not a field here`, { field: `${field}.${extra}` });
    const id = action[target];
    if (typeof id !== 'string')
      throw new ValidationError(`"${target}" must be an id`, { field: `${field}.${target}` });

    if (target === 'scene') throw new NotFoundError(`There is no scene "${id}"`);
    if (target === 'device') {
      const device = this.#hub.device(id);
      if (!device) throw new NotFoundError(`There is no device "${id}"`);
      return { device: id, set: parseChange(action.set, device.capabilities, `${field}.set`) };
    }
    const members = this.#members(id);
    if (!members) throw new NotFoundError(`There is no group "${id}"`);
    const descriptors = unionDescriptors(members.map((device) => device.capabilities));
    return { group: id, set: parseChange(action.set, descriptors, `${field}.set`) };
  }

  /** The devices a group reaches now; undefined if there is no such group. */
  #members(groupId) {
    if (groupId === ALL) return this.#hub.devices().filter((d) => d.kind === 'light' && !d.parent);
    const group = this.#store.get('groups', groupId);
    return group?.deviceIds.map((id) => this.#hub.device(id)).filter(Boolean);
  }

  /**
   * Runs valid actions in order, each finished before the next starts.
   * @param {ReturnType<Engine['parseActions']>} actions
   * @param {string} origin who asked: 'api', later 'automation:<id>' or 'animator'
   * @returns {Promise<Array<{action: number, device: string, ok: boolean, error?: object}>>}
   */
  async run(actions, origin) {
    const results = [];
    for (const [index, action] of actions.entries()) {
      const strict = 'device' in action;
      const ids = strict ? [action.device] : (this.#members(action.group) ?? []).map((d) => d.id);
      const target = strict ? { device: action.device } : { group: action.group };
      const outcome = await this.#apply(
        ids.map((id) => ({ id, change: action.set })),
        strict,
        { origin, ...target },
      );
      results.push(...outcome.map((result) => ({ action: index, ...result })));
    }
    return results;
  }

  /**
   * One pass deciding what each device gets, then one wait for the integrations.
   * @param {boolean} strict a device asked for by id: sent even if it reads unreachable, and an off
   *   light is an error rather than skipped
   */
  async #apply(pairs, strict, fields) {
    const results = [];
    const toSend = [];
    for (const { id, change } of pairs) {
      const device = this.#hub.device(id);
      if (!device) continue;
      if (!strict && !device.reachable) {
        results.push({
          device: id,
          error: new UnreachableError(`${device.name} did not respond. Check that it has power.`),
        });
        continue;
      }
      const fitted = fit(change, device.capabilities);
      if (!fitted) continue;
      if (fitted.on === undefined && !this.#lit(device)) {
        if (strict) {
          results.push({
            device: id,
            error: new DeviceOffError(`${device.name} is off. Switch it on first.`),
          });
        }
        continue;
      }
      results.push({ device: id });
      toSend.push({ device: id, change: fitted });
    }
    const sent = new Map((await this.#hub.set(toSend)).map((result) => [result.device, result.error]));
    const outcome = results.map(({ device, error = sent.get(device) }) => {
      if (!error) return { device, ok: true };
      if (!(error instanceof AppError)) {
        this.#log.error('Sending a change failed unexpectedly', {
          device,
          error: error?.stack ?? String(error),
        });
      }
      return { device, ok: false, error: errorBody(error) };
    });
    const keys = [...new Set(toSend.flatMap(({ change }) => Object.keys(change)))].join(',');
    const failures = outcome.filter((result) => !result.ok).length;
    const level = fields.origin === 'animator' ? 'debug' : 'info';
    this.#log[level]('Changed lights', { ...fields, keys, devices: outcome.length, failures });
    return outcome;
  }

  /** Whether a device is lit: it is on, and so is the lamp it is part of. */
  #lit(device) {
    if (device.state.on !== true) return false;
    return !device.parent || this.#hub.device(device.parent)?.state.on === true;
  }
}
