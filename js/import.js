'use strict';
// Eklenen dosyayı sayfa görüntülerine çevirir: fotoğraf tek görüntü,
// PDF ise her sayfası için bir görüntü verir.
const Import = (() => {
  const MAX_SIDE = 2400; // küçük yazılar da okunabilsin
  const MANY_PAGES = 20;

  const isPdf = (file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

  async function openPdf(file) {
    await loadScript('vendor/pdfjs.min.js');
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs.worker.min.js';
    // isEvalSupported kapalı olmalı: bu sürümde kötü niyetli bir PDF kod çalıştırabilir (CVE-2024-4367).
    const task = pdfjsLib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false });
    try {
      return await task.promise;
    } catch (err) {
      task.destroy();
      if (err?.name === 'PasswordException') err.reason = 'PDF şifreli. Şifresini kaldırıp yeniden ekle.';
      throw err;
    }
  }

  async function* pdfPages(file, onProgress) {
    const doc = await openPdf(file);
    try {
      if (doc.numPages > MANY_PAGES
        && !confirm(`"${file.name}" ${doc.numPages} sayfa. Hepsi ayrı ayrı eklensin mi?`)) return;
      for (let n = 1; n <= doc.numPages; n += 1) {
        onProgress(n, doc.numPages);
        const page = await doc.getPage(n);
        const size = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: MAX_SIDE / Math.max(size.width, size.height) });
        const { canvas, ctx } = Img.newCanvas(viewport.width, viewport.height);
        await page.render({ canvasContext: ctx, viewport }).promise;
        const blob = await Img.toBlob(canvas, 0.9);
        canvas.width = canvas.height = 0; // telefonda bellek dolmasın
        page.cleanup();
        yield blob;
      }
    } finally {
      doc.loadingTask.destroy();
    }
  }

  async function* images(file, onProgress) {
    if (isPdf(file)) yield* pdfPages(file, onProgress);
    else yield await Img.importFile(file);
  }

  return { isPdf, images };
})();
