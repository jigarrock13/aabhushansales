// The private link between the iPhone and the office PC. It runs on the owner's own free Cloudflare account.
// The helper on the PC keeps one connection open to it; the phone's requests are passed down that connection
// and the answers passed back. Nothing is stored here.
import { DurableObject } from 'cloudflare:workers';

const reply = (status, body, headers = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
const offline = (request) => (request.headers.get('Accept') ?? '').includes('text/html')
  ? reply(503, '<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Tally</title><body style="font:17px/1.5 system-ui;margin:3rem 1.5rem">The office computer is off or not connected. Turn it on, then open this page again.', { 'Content-Type': 'text/html; charset=utf-8' })
  : reply(503, { error: 'The Tally computer cannot be reached right now.' });

async function isHelper(request, env) {
  const key = (request.headers.get('Sec-WebSocket-Protocol') ?? '').split(',').map((s) => s.trim())[1] ?? '';
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  let different = hash.length ^ env.LINK_HASH.length;
  for (let i = 0; i < hash.length; i++) different |= hash.charCodeAt(i) ^ env.LINK_HASH.charCodeAt(i);
  return different === 0;
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/__link') {
      if (request.headers.get('Upgrade') !== 'websocket' || !(await isHelper(request, env))) return reply(403, { error: 'Not allowed.' });
    } else if (pathname.startsWith('/api/') && pathname !== '/api/pair' && !/(^|;\s*)tm_device=/.test(request.headers.get('Cookie') ?? '')) {
      return reply(401, { error: 'This phone is not paired.' }); // strangers never reach the office PC
    }
    return env.LINK.get(env.LINK.idFromName('office'), { locationHint: 'apac' }).fetch(request);
  },
};

export class Link extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.waiting = new Map();
    this.nextId = 1;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/__link') {
      for (const old of this.ctx.getWebSockets()) old.close(4000, 'Replaced by a newer connection');
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'tally-mobile' } });
    }
    const helper = this.ctx.getWebSockets().findLast((ws) => ws.readyState === WebSocket.OPEN);
    if (!helper) return offline(request);
    if (Number(request.headers.get('Content-Length') ?? 0) > 1e6) return reply(413, { error: 'This entry is too large.' });
    const id = this.nextId++, headers = {};
    for (const name of ['cookie', 'content-type', 'origin']) if (request.headers.has(name)) headers[name] = request.headers.get(name);
    const body = ['GET', 'HEAD'].includes(request.method) ? undefined : await request.text();
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.finish(id, offline(request)), 90e3);
      this.waiting.set(id, { resolve, timer, helper, offline: () => offline(request), parts: [] });
      try { helper.send(JSON.stringify({ id, method: request.method, path: url.pathname + url.search, host: url.host, headers, body })); } catch { this.finish(id, offline(request)); }
    });
  }

  finish(id, response) {
    const w = this.waiting.get(id);
    if (!w) return;
    clearTimeout(w.timer); this.waiting.delete(id); w.resolve(response);
  }

  // The helper answers with a JSON head, then the body in numbered binary pieces.
  webSocketMessage(ws, message) {
    if (typeof message === 'string') {
      const head = JSON.parse(message), w = this.waiting.get(head.id);
      if (w?.helper === ws) { w.head = head; this.complete(head.id); }
    } else {
      const id = new DataView(message).getUint32(0), w = this.waiting.get(id);
      if (w?.helper === ws) { w.parts.push(message.slice(4)); this.complete(id); }
    }
  }
  complete(id) {
    const { head, parts } = this.waiting.get(id);
    if (!head || parts.length < head.parts) return;
    const body = new Blob(parts).stream();
    this.finish(id, new Response(head.parts ? (head.gzip ? body.pipeThrough(new DecompressionStream('gzip')) : body) : null, { status: head.status, headers: head.headers }));
  }
  webSocketClose(ws) { this.lost(ws); }
  webSocketError(ws) { this.lost(ws); }
  lost(ws) { for (const [id, w] of this.waiting) if (w.helper === ws) this.finish(id, w.offline()); }
}
