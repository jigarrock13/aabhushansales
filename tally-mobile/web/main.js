import { start } from './app.js';
import { api } from './api.js';
import * as db from './db.js';

start(api, db);
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('/sw.js');
