// Website storage: IndexedDB, because full solve recordings would soon outgrow localStorage.
const OLD = 'cube-timer-site-solves'; // where the first website version kept solves
const done = (request) => new Promise((ok, fail) => { request.onsuccess = () => ok(request.result); request.onerror = () => fail(request.error); });
let opening = null;

function open() {
  opening ??= (async () => {
    const request = indexedDB.open('cube-timer', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('solves', { keyPath: 'date' });
    const db = await done(request);
    db.onversionchange = () => { db.close(); opening = null; };
    return db;
  })().catch((err) => { opening = null; throw err; });
  return opening;
}

/** Applies changes and returns every solve, oldest first. Rejects if they could not be saved. */
export async function exchange({ upsert, remove }) {
  const db = await open();
  const old = JSON.parse(localStorage.getItem(OLD) ?? '[]');
  const tx = db.transaction('solves', 'readwrite', { durability: 'strict' });
  const finished = new Promise((ok, fail) => { tx.oncomplete = ok; tx.onabort = () => fail(tx.error ?? new Error('Saving was stopped')); });
  const store = tx.objectStore('solves');
  for (const s of [...old, ...upsert]) store.put(s);
  for (const d of remove) store.delete(d);
  const all = store.getAll(); // comes back sorted by date, the key
  await finished;
  if (old.length) localStorage.removeItem(OLD);
  return all.result;
}
