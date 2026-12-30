// The helper's end of the private link: one outgoing connection to the relay. Nothing on this PC is opened to the internet.
import http from 'node:http';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';

const PIECE = 512 * 1024, PASS = ['content-type', 'cache-control', 'set-cookie', 'content-security-policy', 'x-content-type-options', 'referrer-policy', 'cross-origin-opener-policy'];
const zip = promisify(gzip);

export class Relay {
  constructor({ url, key, port, log = () => {}, pingMs = 25e3 }) { Object.assign(this, { url, key, port, log, pingMs, status: 'Connecting', wait: 1000 }); }
  start() { this.#connect(); return this; }
  stop() { this.stopped = true; clearTimeout(this.again); clearInterval(this.beat); this.ws?.close(); }

  #connect() {
    if (this.stopped) return;
    let ended = false, heard = Date.now();
    const ws = this.ws = new WebSocket(this.url.replace(/^http/, 'ws') + '/__link', ['tally-mobile', this.key]);
    ws.binaryType = 'arraybuffer';
    const end = () => {
      if (ended) return;
      ended = true; clearInterval(this.beat);
      if (this.ws !== ws || this.stopped) return;
      this.status = 'Not connected. Trying again.';
      this.again = setTimeout(() => this.#connect(), this.wait);
      this.wait = Math.min(this.wait * 2, 30e3);
    };
    ws.onopen = () => {
      this.status = 'Connected'; this.wait = 1000; heard = Date.now();
      // After the PC wakes from sleep the old connection looks open but is dead, so silence means start again.
      this.beat = setInterval(() => { if (Date.now() - heard > this.pingMs * 2.5) { try { ws.close(); } catch { /* already gone */ } end(); } else ws.send('ping'); }, this.pingMs);
    };
    ws.onmessage = ({ data }) => { heard = Date.now(); if (typeof data === 'string' && data !== 'pong') this.#answer(ws, JSON.parse(data)).catch(this.log); };
    ws.onclose = end; ws.onerror = end;
  }

  async #answer(ws, { id, method, path, host, headers, body }) {
    const send = async (status, head, buf) => {
      const small = buf.length < 1400, data = small ? buf : await zip(buf, { level: 5 }), parts = Math.ceil(data.length / PIECE);
      if (ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify({ id, status, headers: head, gzip: !small, parts }));
      for (let i = 0; i < parts; i++) { const piece = data.subarray(i * PIECE, (i + 1) * PIECE), frame = Buffer.alloc(4 + piece.length); frame.writeUInt32BE(id); piece.copy(frame, 4); ws.send(frame); }
    };
    await new Promise((resolve) => {
      // Only the phone app's own port is ever reached, never the control page.
      const req = http.request({ host: '127.0.0.1', port: this.port, method, path, headers: { ...headers, 'x-forwarded-proto': 'https', 'x-forwarded-host': host, 'x-forwarded-for': 'relay', ...(body ? { 'content-length': Buffer.byteLength(body) } : {}) } }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c)).on('end', () => resolve(send(res.statusCode, Object.fromEntries(PASS.filter((h) => res.headers[h]).map((h) => [h, String(res.headers[h])])), Buffer.concat(chunks))));
      });
      req.on('error', () => resolve(send(503, { 'content-type': 'application/json' }, Buffer.from('{"error":"The Tally computer cannot be reached right now."}'))));
      req.end(body);
    });
  }
}
