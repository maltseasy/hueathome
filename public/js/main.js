import { ApiClient } from './api-client.js';
import { Dashboard } from './dashboard.js';

new Dashboard({ root: document, api: new ApiClient() }).start();
