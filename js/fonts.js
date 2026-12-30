'use strict';
// Yazı tipleri dosyadan bir kez yüklenir; ekran ve PDF aynı dosyayı kullanır.
const Fonts = (() => {
  const IDS = ['arial', 'times', 'daktilo', 'elyazisi']; // '' = DejaVu Sans
  const shown = new Map();

  // { normal, bold }: base64 TTF
  async function load(id) {
    if (!id) {
      await loadScript('vendor/fonts.js');
      return window.FOTONOT_FONTS;
    }
    await loadScript(`vendor/font-${id}.js`);
    return window.FOTONOT_FACES[id];
  }

  const css = (id) => (id ? `"FN ${id}", "DejaVu Sans"` : '"DejaVu Sans"');
  const idOf = (family) => family.match(/FN (\w+)/)?.[1] || '';

  // Yazı tipini sayfada kullanılabilir yapar.
  function show(id) {
    if (!shown.has(id)) {
      shown.set(id, load(id).then((files) => Promise.all(['normal', 'bold'].map(async (weight) => {
        const bytes = Uint8Array.from(atob(files[weight]), (c) => c.charCodeAt(0));
        document.fonts.add(await new FontFace(id ? `FN ${id}` : 'DejaVu Sans', bytes, { weight }).load());
      }))).catch((err) => { shown.delete(id); console.error(err); }));
    }
    return shown.get(id);
  }

  return { IDS, load, show, css, idOf };
})();