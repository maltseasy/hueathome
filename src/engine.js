import { fit, parseChange, unionDescriptors } from './change.js';
import {
  AppError,
  DeviceOffError,
  NotFoundError,
  UnreachableError,
  ValidationError,
  errorBody,
} from './errors.js';
import { groupMembers, recallOrder } from './scenes.js';

/** Enough for any scene or routine; a bound so one request cannot queue thousands of commands. */
export const MAX_ACTIONS = 20;
const TARGETS = ['device', 'group', 'scene'];
/** A recall without a fade of its own: quick, but softer than a jump. */
export const RECALL_TRANSITION_MS = 400;
const MAX_TRANSITION_MS = 3_600_000;

/**
 * The one way anything reaches a light: HTTP, scenes and the animator's frames (automations later).
 * Every decision reads the hub's state, which already holds each earlier success.
 */
export class Engine {
  #hub;
  #store;
  #animator;
  #log;

  /**
   * @param {object} deps
   * @param {import('./device-hub.js').DeviceHub} deps.hub
   * @param {import('./store.js').Store} deps.store
   * @param {import('./animator.js').Animator} deps.animator decides what loops and long fades send
   * @param {import('./logger.js').Logger} deps.logger
   */
  constructor({ hub, store, animator, logger }) {
    this.#hub = hub;
    this.#store = store;
    this.#animator = animator;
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

    if (target === 'scene') {
      if (!this.#store.get('scenes', id)) throw new NotFoundError(`There is no scene "${id}"`);
      const { transitionMs } = action;
      if (
        transitionMs !== undefined &&
        !(Number.isInteger(transitionMs) && transitionMs >= 0 && transitionMs <= MAX_TRANSITION_MS)
      ) {
        throw new ValidationError(`"transitionMs" must be a whole number from 0 to ${MAX_TRANSITION_MS}`, {
          field: `${field}.transitionMs`,
        });
      }
      return { scene: id, ...(transitionMs !== undefined && { transitionMs }) };
    }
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
    return groupMembers(groupId, { store: this.#store, hub: this.#hub });
  }

  /** What each device of one action gets, and where the action is aimed (for the log). */
  #pairs(action) {
    if ('device' in action)
      return { pairs: [{ id: action.device, change: action.set }], target: { device: action.device } };
    if ('group' in action) {
      const members = this.#members(action.group) ?? [];
      // A loop without a place spreads the palette over the room: member i of n starts i/n round.
      const pairs = members.map((d, i) => ({ id: d.id, change: action.set, phase: i / members.length }));
      return { pairs, target: { group: action.group } };
    }
    const scene = this.#store.get('scenes', action.scene);
    const transitionMs = action.transitionMs ?? RECALL_TRANSITION_MS;
    const order = scene ? recallOrder(scene.states, (id) => this.#hub.device(id)) : [];
    return {
      pairs: order.map(([id, state]) => ({ id, change: { ...state, transitionMs } })),
      target: { scene: action.scene },
    };
  }

  /**
   * Runs valid actions in order, each finished before the next starts.
   * @param {ReturnType<Engine['parseActions']>} actions
   * @param {string} origin who asked: 'api', 'animator', later 'automation:<id>'
   * @returns {Promise<Array<{action: number, device: string, ok: boolean, error?: object}>>}
   */
  async run(actions, origin) {
    const results = [];
    for (const [index, action] of actions.entries()) {
      const { pairs, target } = this.#pairs(action);
      const outcome = await this.#apply(pairs, 'device' in action, { origin, ...target });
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
    for (const { id, change, phase } of pairs) {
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
      const claimed = this.#animator.claim(device, fitted, fields.origin, { phase });
      results.push({ device: id });
      if (claimed) toSend.push({ device: id, change: claimed });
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
