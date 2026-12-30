// Puts the private link on the owner's own free Cloudflare account. Run by Install.bat; safe to run again.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { Store } from '../server/store.js';

const WRANGLER = 'wrangler@4.173.1'; // Cloudflare's own tool, fixed to one version
const here = path.dirname(fileURLToPath(import.meta.url));

export function relayConfig(name, key) {
  return { name, main: 'worker.js', compatibility_date: '2026-11-01', workers_dev: true, preview_urls: false, vars: { LINK_HASH: createHash('sha256').update(key).digest('hex') },
    durable_objects: { bindings: [{ name: 'LINK', class_name: 'Link' }] }, migrations: [{ tag: 'v1', new_sqlite_classes: ['Link'] }] };
}
/** The address, from the report wrangler writes: one JSON object per line. */
export function addressFrom(report, name) {
  const targets = report.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.type === 'deploy').flatMap((e) => e.targets ?? []);
  const found = targets.map((t) => String(t).match(new RegExp(`(?:https://)?(${name}\\.[a-z0-9.-]+\\.workers\\.dev)`, 'i'))?.[1]).find(Boolean);
  return found ? `https://${found}` : null;
}

async function main() {
  const store = new Store(), config = store.read('config.json', {}), old = config.relay ?? {};
  // The address and key stay the same on every later run, so a paired phone keeps working.
  const name = old.name ?? `tally-${randomBytes(6).toString('hex')}`, key = old.key ?? randomBytes(32).toString('base64url');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'tally-link-')), report = path.join(work, 'report.ndjson');
  fs.copyFileSync(path.join(here, 'worker.js'), path.join(work, 'worker.js'));
  fs.writeFileSync(path.join(work, 'wrangler.json'), JSON.stringify(relayConfig(name, key)));
  const bin = path.dirname(process.execPath), npx = [path.join(bin, 'node_modules/npm/bin/npx-cli.js'), path.join(bin, '../lib/node_modules/npm/bin/npx-cli.js')].find((f) => fs.existsSync(f));
  if (!npx) throw new Error('npm was not found next to Node.js. Install Node.js again from https://nodejs.org.');
  const wrangler = (args, quiet) => spawnSync(process.execPath, [npx, '--yes', WRANGLER, ...args], { cwd: work, stdio: quiet ? 'pipe' : 'inherit', encoding: 'utf8', env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', WRANGLER_OUTPUT_FILE_PATH: report } });
  // Opened only while asking: Cloudflare's tool needs the keyboard for its own questions.
  const ask = async (question) => { const rl = createInterface({ input: process.stdin, output: process.stdout }); try { return await rl.question(question); } finally { rl.close(); } };
  try {
    console.log('\nGetting the tool that makes the private link. The first time takes a minute or two.');
    const who = wrangler(['whoami', '--json'], true);
    if (who.status !== 0 || !/"loggedIn":\s*true/.test(who.stdout)) {
      console.log('\nYour browser will open. Sign in to Cloudflare, or create a free account there, and then choose Allow.\nNo card and no website are needed.\n');
      if (wrangler(['login']).status !== 0) throw new Error('Cloudflare sign-in was not finished.');
    }
    for (;;) {
      console.log('\nMaking the private link. If it asks to register a workers.dev subdomain, answer y and type any short name.\n');
      if (wrangler(['deploy']).status === 0) break;
      console.log('\nCloudflare did not accept it yet. If your account is new, open the email from Cloudflare and confirm your address first.');
      if (/^n/i.test(await ask('Press Enter to try again, or type n to stop: '))) throw new Error('The private link was not made.');
    }
    const url = addressFrom(fs.readFileSync(report, 'utf8'), name);
    if (!url) throw new Error('The link was made, but its address could not be read.');
    store.write('config.json', { ...store.read('config.json', {}), address: url, relay: { name, key, url } });
    console.log(`\nThe private link is ready: ${url}`);
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(`\n${e.message}`); process.exit(1); });
