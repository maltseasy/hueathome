const BASE = '/api/v1';

/** A failed request. `code` and `field` come from the server's error shape when it sent one. */
export class ApiError extends Error {
  constructor(message, { status = 0, code = 'network', field } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

/** Thin wrapper over /api/v1 (see docs in the design). Errors carry a message fit to show. */
export class ApiClient {
  #fetch;

  /** @param {object} [options] @param {typeof fetch} [options.fetch] */
  constructor({ fetch = (...args) => globalThis.fetch(...args) } = {}) {
    this.#fetch = fetch;
  }

  /**
   * Sends Actions, e.g. `[{device: id, set: {on: true}}]`.
   * @returns {Promise<{results: {action: number, device: string, ok: boolean, error?: {code: string, message: string}}[]}>}
   */
  act(actions) {
    return this.#request('POST', '/actions', { actions });
  }

  /** Replaces the named fields of a document, e.g. `update('devices', id, {name})`. */
  update(collection, id, fields) {
    return this.#request('PATCH', `/${collection}/${encodeURIComponent(id)}`, fields);
  }

  /** Creates a document, e.g. `create('groups', {name, type, deviceIds})`. */
  create(collection, doc) {
    return this.#request('POST', `/${collection}`, doc);
  }

  /** Deletes a document; for a device, its integration forgets it too. */
  remove(collection, id) {
    return this.#request('DELETE', `/${collection}/${encodeURIComponent(id)}`);
  }

  /** Replaces the named home settings (location, time zone, away delay). */
  updateHome(fields) {
    return this.#request('PATCH', '/home', fields);
  }

  /** Runs one of the actions an integration offers right now, with that action's fields. */
  runIntegrationAction(integration, action, fields = {}) {
    return this.#request(
      'POST',
      `/integrations/${encodeURIComponent(integration)}/${encodeURIComponent(action)}`,
      fields,
    );
  }

  async #request(method, path, body) {
    let response;
    try {
      response = await this.#fetch(BASE + path, {
        method,
        ...(body !== undefined && {
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      });
    } catch {
      throw new ApiError("Can't reach the server. Check this device is online.");
    }
    // A 204 (a delete) has no body.
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const { message, code, field } = data.error ?? {};
      throw new ApiError(message || `Request failed (${response.status})`, {
        status: response.status,
        code,
        field,
      });
    }
    return data;
  }
}
