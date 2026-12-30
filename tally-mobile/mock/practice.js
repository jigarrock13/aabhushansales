// Runs the whole thing against a practice Tally with invented data. Nothing here touches the real Tally.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mockTally } from './mock-tally.js';
import { Store } from '../server/store.js';
import { Engine } from '../server/engine.js';
import { Auth } from '../server/auth.js';
import { createApp } from '../server/index.js';
import { Relay } from '../server/relay.js';

const tally = mockTally(), tallyPort = await tally.listen(Number(process.env.TALLY_PORT ?? 0));
const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'tally-mobile-practice-')));
store.write('config.json', { allowEntries: !process.env.READ_ONLY, pcs: [{ host: '127.0.0.1', port: tallyPort }] });
const engine = new Engine({ store, log: console.error }), auth = new Auth(store);
const port = Number(process.env.PORT ?? 8123), adminPort = Number(process.env.ADMIN_PORT ?? 8124);
// RELAY_URL and RELAY_KEY try out the private link as well.
const relay = process.env.RELAY_URL ? new Relay({ url: process.env.RELAY_URL, key: process.env.RELAY_KEY, port, log: console.error, pingMs: Number(process.env.RELAY_PING ?? 25000) }).start() : null;
const { phone, admin } = createApp({ store, engine, auth, relay });
phone.listen(port, '127.0.0.1'); admin.listen(adminPort, '127.0.0.1');
engine.start();
console.log(`Practice Tally is running with invented data.\nApp: http://localhost:${port}\nPairing code: ${auth.newCode().text}\nControl page: http://localhost:${adminPort}`);
