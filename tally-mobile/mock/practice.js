// Runs the whole thing against a practice Tally with invented data. Nothing here touches the real Tally.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mockTally } from './mock-tally.js';
import { Store } from '../server/store.js';
import { Engine } from '../server/engine.js';
import { Auth } from '../server/auth.js';
import { createApp } from '../server/index.js';

const tally = mockTally(), tallyPort = await tally.listen(Number(process.env.TALLY_PORT ?? 0));
const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'tally-mobile-practice-')));
store.write('config.json', { pcs: [{ host: '127.0.0.1', port: tallyPort }] });
const engine = new Engine({ store, idleMs: 1500, log: console.error }), auth = new Auth(store);
const { phone, admin } = createApp({ store, engine, auth });
const port = Number(process.env.PORT ?? 8123), adminPort = Number(process.env.ADMIN_PORT ?? 8124);
phone.listen(port, '127.0.0.1'); admin.listen(adminPort, '127.0.0.1');
engine.start();
console.log(`Practice Tally is running with invented data.\nApp: http://localhost:${port}\nPairing code: ${auth.newCode().text}\nControl page: http://localhost:${adminPort}`);
