/** Thin wrapper over the server's JSON API (see src/http-server.js). Errors carry a message fit to show. */
export class ApiClient {
  #fetch;

  /** @param {object} [options] @param {typeof fetch} [options.fetch] */
  constructor({ fetch = (...args) => globalThis.fetch(...args) } = {}) {
    this.#fetch = fetch;
  }

  getState() {
    return this.#request('/api/state');
  }

  setDevice(driver, id, change) {
    return this.#request(`/api/devices/${encodeURIComponent(driver)}/${encodeURIComponent(id)}`, change);
  }

  setGroup(driver, id, change) {
    return this.#request(`/api/groups/${encodeURIComponent(driver)}/${encodeURIComponent(id)}`, change);
  }

  renameDevice(driver, id, name) {
    return this.#request(`/api/devices/${encodeURIComponent(driver)}/${encodeURIComponent(id)}/name`, {
      name,
    });
  }

  renameGroup(driver, id, name) {
    return this.#request(`/api/groups/${encodeURIComponent(driver)}/${encodeURIComponent(id)}/name`, {
      name,
    });
  }

  runAction(driver, action, body = {}) {
    return this.#request(
      `/api/drivers/${encodeURIComponent(driver)}/actions/${encodeURIComponent(action)}`,
      body,
    );
  }

  /** GET when `body` is undefined, otherwise POST with a JSON body. */
  async #request(path, body) {
    const options =
      body === undefined
        ? {}
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
    let response;
    try {
      response = await this.#fetch(path, options);
    } catch {
      throw new Error("Can't reach the server");
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
    return data;
  }
}
