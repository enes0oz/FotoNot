'use strict';
// Fotoğraf okuma, döndürme ve kırpma. Kaynak görüntü değişmez;
// döndürme ve kırpma yalnızca çizim sırasında uygulanır.
const Img = (() => {
  const MAX_STORED = 2600;
  const FULL = { x: 0, y: 0, w: 1, h: 1 };

  async function decode(blob) {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function toBlob(canvas, quality) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Görüntü oluşturulamadı'))), 'image/jpeg', quality);
    });
  }

  function newCanvas(w, h) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w));
    canvas.height = Math.max(1, Math.round(h));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; // saydam PNG'ler siyah çıkmasın
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = 'high';
    return { canvas, ctx };
  }

  // Yüklenen dosyayı makul boyutta JPEG'e çevirir (EXIF yönünü tarayıcı uygular).
  async function importFile(file) {
    const img = await decode(file);
    if (!img.naturalWidth) throw new Error('Boyutsuz görüntü');
    const s = Math.min(1, MAX_STORED / Math.max(img.naturalWidth, img.naturalHeight));
    const { canvas, ctx } = newCanvas(img.naturalWidth * s, img.naturalHeight * s);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return toBlob(canvas, 0.9);
  }

  // crop, döndürülmüş görüntüye göre 0-1 arası orandır.
  async function render(page, maxSide, crop = page.crop) {
    const img = await decode(page.blob);
    const c = crop || FULL;
    const turned = page.rotation % 180 !== 0;
    const rw = turned ? img.naturalHeight : img.naturalWidth;
    const rh = turned ? img.naturalWidth : img.naturalHeight;
    const s = Math.min(1, maxSide / Math.max(rw * c.w, rh * c.h));
    const { canvas, ctx } = newCanvas(rw * c.w * s, rh * c.h * s);
    ctx.scale(s, s);
    ctx.translate(-rw * c.x + rw / 2, -rh * c.y + rh / 2);
    ctx.rotate((page.rotation * Math.PI) / 180);
    ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    return canvas;
  }

  function rotateRight(page) {
    page.rotation = (page.rotation + 90) % 360;
    const c = page.crop;
    if (c) page.crop = { x: 1 - c.y - c.h, y: c.x, w: c.h, h: c.w };
  }

  return { FULL, importFile, newCanvas, render, rotateRight, toBlob };
})();
