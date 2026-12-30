// Talks to the helper on the Tally computer.
export class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }

async function call(method, url, body, signal) {
  let res;
  const stop = signal ?? AbortSignal.timeout?.(url.includes('/voucher/') ? 70000 : 25000);
  try { res = await fetch(url, { method, signal: stop, credentials: 'same-origin', cache: 'no-store', ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) }); } catch { throw new ApiError(0, 'The Tally computer cannot be reached right now.'); }
  let data = null;
  try { data = await res.json(); } catch { /* a proxy's own error page */ }
  if (!res.ok || !data) throw new ApiError(data ? res.status : 0, data?.error ?? 'The Tally computer cannot be reached right now.');
  return data;
}
export const api = {
  pair: (code, name) => call('POST', '/api/pair', { code, name }),
  /** With `seen`, the computer answers as soon as something changes, or after 20 seconds. */
  pulse: (seen, signal) => call('GET', seen ? `/api/pulse?seen=${encodeURIComponent(seen)}` : '/api/pulse', undefined, signal),
  refresh: () => call('POST', '/api/refresh', {}),
  allowEntries: (on) => call('PUT', '/api/allow-entries', { on }),
  company: (id) => call('GET', `/api/company/${id}`),
  voucher: (id, voucherId) => call('GET', `/api/company/${id}/voucher/${voucherId}`),
  saveSettings: (id, settings) => call('PUT', `/api/company/${id}/settings`, settings),
  addEntry: (entry) => call('POST', '/api/entries', entry),
  retryEntry: (id) => call('POST', `/api/entries/${id}`, {}),
  removeEntry: (id) => call('DELETE', `/api/entries/${id}`),
};
