'use strict';
// Tarayıcı içi kayıt (IndexedDB). Fotoğraflar ayrı depoda durur ki
// her not değişikliğinde büyük dosyalar yeniden yazılmasın.
const DB = (() => {
  let opening;

  function open() {
    opening ??= new Promise((resolve, reject) => {
      const req = indexedDB.open('fotonot', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('pages', { keyPath: 'id' });
        req.result.createObjectStore('images');
        req.result.createObjectStore('meta');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return opening;
  }

  async function write(stores, work) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error);
      work(tx);
    });
  }

  // titleAlign ve orientation fotoğraftan okunur; orientation yoksa genel ayar geçerlidir.
  const record = ({ id, type, title, titleAlign, orientation, text, figures, rotation, crop }) => (
    { id, type, title, titleAlign, orientation, text, figures, rotation, crop });

  return {
    savePage: (page) => write(['pages'], (tx) => tx.objectStore('pages').put(record(page))),
    // Yeni sayfayı fotoğrafıyla birlikte tek işlemde yazar.
    addPage: (page) => write(['pages', 'images'], (tx) => {
      tx.objectStore('pages').put(record(page));
      if (page.blob) tx.objectStore('images').put(page.blob, page.id);
    }),
    deletePage: (id) => write(['pages', 'images'], (tx) => {
      tx.objectStore('pages').delete(id);
      tx.objectStore('images').delete(id);
    }),
    clearPages: () => write(['pages', 'images'], (tx) => {
      tx.objectStore('pages').clear();
      tx.objectStore('images').clear();
    }),
    saveMeta: (key, value) => write(['meta'], (tx) => tx.objectStore('meta').put(value, key)),

    async load() {
      const db = await open();
      const tx = db.transaction(['pages', 'images', 'meta']);
      const get = (req) => new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const [pages, ids, blobs, order, settings] = await Promise.all([
        get(tx.objectStore('pages').getAll()),
        get(tx.objectStore('images').getAllKeys()),
        get(tx.objectStore('images').getAll()),
        get(tx.objectStore('meta').get('order')),
        get(tx.objectStore('meta').get('settings')),
      ]);
      const images = new Map(ids.map((id, i) => [id, blobs[i]]));
      for (const p of pages) p.blob = images.get(p.id);
      // Sırada olmayan sayfa (ör. ikinci sekmede eklenen) kaybolmasın, sona gelsin.
      const rank = new Map((order || []).map((id, i) => [id, i]));
      pages.sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || 0);
      return { pages: pages.filter((p) => p.type === 'note' || p.blob), settings: settings || {} };
    },
  };
})();
