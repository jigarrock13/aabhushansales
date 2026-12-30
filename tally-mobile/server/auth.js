// Only paired phones get in. A phone is paired with a one-time code that is shown only on this PC.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

const hash = (s) => createHash('sha256').update(s).digest('hex');
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const CODE_MS = 10 * 60e3, MAX_TRIES = 5;
export const COOKIE = 'tm_device';

export class Auth {
  constructor(store) { this.store = store; this.devices = store.read('devices.json', []); this.code = null; }
  #save() { this.store.write('devices.json', this.devices); }

  newCode() { this.code = { text: String(randomInt(1e7, 1e8)), until: Date.now() + CODE_MS, tries: 0 }; return this.code; }
  liveCode() { return this.code && this.code.until > Date.now() ? this.code : null; }

  pair(text, name) {
    if (this.devices.length) return { error: 'A phone is already paired. Remove it on the Tally computer first, then pair this one.' };
    const code = this.liveCode();
    if (!code) return { error: 'This code has expired. Make a new one on the Tally computer.' };
    if (!same(hash(String(text ?? '').replace(/\D/g, '')), hash(code.text))) {
      if (++code.tries >= MAX_TRIES) { this.code = null; return { error: 'Too many wrong codes. Make a new one on the Tally computer.' }; }
      return { error: 'That code is not right. Check it and try again.' };
    }
    this.code = null;
    const token = randomBytes(32).toString('base64url');
    this.devices.push({ id: randomBytes(6).toString('hex'), name: String(name || 'Phone').slice(0, 60), token: hash(token), pairedAt: Date.now(), seenAt: Date.now() });
    this.#save();
    return { token };
  }
  check(cookieHeader) {
    const token = (cookieHeader ?? '').split(/;\s*/).find((c) => c.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
    if (!token) return null;
    const h = hash(token), device = this.devices.find((d) => same(d.token, h));
    if (device && Date.now() - device.seenAt > 60e3) { device.seenAt = Date.now(); this.#save(); }
    return device ?? null;
  }
  remove(id) { this.devices = this.devices.filter((d) => d.id !== id); this.#save(); }
}
