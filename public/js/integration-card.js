import { h, reconcile } from './dom.js';
import { Form } from './form.js';

const STATUS_TEXT = { setup: 'Not set up', ok: 'Connected', unreachable: 'Not responding' };

/**
 * One integration (Hue bridge, and later others): its name, status, the server's message about
 * what to do next, and a form per action it offers right now. It knows nothing about any brand:
 * everything comes from the integration document.
 */
export class IntegrationCard {
  #title = h('h2');
  #status = h('p', { class: 'integration-status' });
  #message = h('p', { class: 'integration-message' });
  #actions = h('div', { class: 'integration-actions' });
  #forms = new Map();
  #integration;
  #onAction;

  /**
   * @param {object} integration an Integration document
   * @param {(integration: string, action: string, values: object) => Promise<void>} onAction
   */
  constructor(integration, onAction) {
    this.#onAction = onAction;
    this.element = h('section', { class: 'card card-integration' }, [
      h('header', { class: 'integration-head' }, [this.#title, this.#status]),
      this.#message,
      this.#actions,
    ]);
    this.update(integration);
  }

  update(integration) {
    this.#integration = integration;
    this.#title.textContent = integration.name;
    this.#status.textContent = STATUS_TEXT[integration.status] ?? integration.status;
    this.element.dataset.status = integration.status;
    this.#message.textContent = integration.message ?? '';
    reconcile(this.#actions, this.#forms, integration.actions ?? [], {
      keyOf: (action) => action.name,
      create: (action) =>
        new Form(action, (values) => this.#onAction(this.#integration.id, action.name, values)),
      update: (form, action) => form.update(action),
    });
  }
}
