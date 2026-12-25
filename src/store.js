// 読み込んだライドをブラウザの中（IndexedDB）に保存する。使えない環境ではページを開いている間だけ保持する
const Store = (() => {
  let db = null; const mem = {rides: new Map(), tracks: new Map()};
  const req = r => new Promise((ok, ng) => { r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error); });
  async function open() {
    try {
      const r = indexedDB.open('velo-ride-lab', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('rides', {keyPath: 'id'}); r.result.createObjectStore('tracks', {keyPath: 'id'}); };
      db = await req(r); return true;
    } catch (e) { console.warn(e); return false; }
  }
  const os = (s, m) => db.transaction(s, m).objectStore(s);
  return {
    open,
    all: async () => db ? req(os('rides').getAll()) : [...mem.rides.values()],
    track: async id => db ? req(os('tracks').get(id)) : mem.tracks.get(id),
    async put(meta, track) {
      if (!db) { mem.rides.set(meta.id, meta); if (track) mem.tracks.set(meta.id, track); return; }
      const tx = db.transaction(['rides', 'tracks'], 'readwrite'); tx.objectStore('rides').put(meta); if (track) tx.objectStore('tracks').put(track);
      await new Promise((ok, ng) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => ng(tx.error); });
    },
    async remove(ids) {
      if (!db) { for (const i of ids) { mem.rides.delete(i); mem.tracks.delete(i); } return; }
      const tx = db.transaction(['rides', 'tracks'], 'readwrite'); for (const i of ids) { tx.objectStore('rides').delete(i); tx.objectStore('tracks').delete(i); }
      await new Promise((ok, ng) => { tx.oncomplete = ok; tx.onerror = () => ng(tx.error); });
    }
  };
})();
