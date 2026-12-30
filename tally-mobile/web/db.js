// The phone's own storage: the last copy of each company, and bills not yet handed over.
const open = () => new Promise((resolve, reject) => {
  const r = indexedDB.open('tally-mobile', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
});
let db;
const run = async (mode, fn) => {
  db ??= open();
  const d = await db;
  return new Promise((resolve, reject) => {
    const t = d.transaction('kv', mode, mode === 'readwrite' ? { durability: 'strict' } : undefined), r = fn(t.objectStore('kv'));
    t.oncomplete = () => resolve(r.result); t.onerror = t.onabort = () => reject(t.error);
  });
};
export const get = (key) => run('readonly', (s) => s.get(key));
export const set = (key, value) => run('readwrite', (s) => (value === undefined ? s.delete(key) : s.put(value, key)));
