import { ApiClient } from './api-client.js';
import { App } from './app.js';

new App({ root: document, api: new ApiClient(), EventSource }).start();
