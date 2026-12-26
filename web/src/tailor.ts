// A worker that sews fine figures away from the page, and keeps what it made in the browser for next time.
import { sew, type Order, type Sewn } from './person.ts';
import a from './person.ts?raw';
import b from './anatomy.ts?raw';
import c from './sculpt.ts?raw';

// Changed code makes different figures: then nothing old fits any more.
let version = 5381;
for (const s of [a, b, c]) for (let i = 0; i < s.length; i++) version = (version * 33 + s.charCodeAt(i)) | 0;

const LIMIT = 500;
const store = new Promise<IDBDatabase | null>(ok => {
  try {
    const r = indexedDB.open('film-set-figures', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('sewn');
    r.onsuccess = () => { const db = r.result, all = db.transaction('sewn', 'readwrite').objectStore('sewn'), n = all.count(); n.onsuccess = () => { if (n.result > LIMIT) all.clear(); }; ok(db); };
    r.onerror = r.onblocked = () => ok(null);
  } catch { ok(null); }
});
const read = (db: IDBDatabase | null, key: string) => new Promise<Sewn[] | undefined>(ok => { if (!db) return ok(undefined); const r = db.transaction('sewn').objectStore('sewn').get(key); r.onsuccess = () => ok(r.result); r.onerror = () => ok(undefined); });

self.onmessage = async (e: MessageEvent<{ id: number; key: string; order: Order }>) => {
  const { id, key, order } = e.data, name = `${version}|${key}`;
  try {
    const db = await store; let lots = await read(db, name);
    if (!lots) { lots = sew(order); try { db?.transaction('sewn', 'readwrite').objectStore('sewn').put(lots, name); } catch { /* no room: it is made again next time */ } }
    self.postMessage({ id, lots }, { transfer: lots.flatMap(l => [l.pos.buffer, l.nor.buffer, l.index.buffer, l.bone.buffer, l.weight.buffer, ...(l.color ? [l.color.buffer] : [])]) as ArrayBuffer[] });
  } catch (x) { self.postMessage({ id, error: String((x as Error).stack ?? x) }); }
};
