'use strict';
const Crop = (() => {
  const $ = (id) => document.getElementById(id);
  const MIN = 0.05;
  const dialog = $('cropDialog');
  const wrap = $('cropWrap');
  const box = $('cropBox');
  let rect;
  let finish;

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function paint() {
    box.style.left = `${rect.x * 100}%`;
    box.style.top = `${rect.y * 100}%`;
    box.style.width = `${rect.w * 100}%`;
    box.style.height = `${rect.h * 100}%`;
  }

  // handle yoksa kutu taşınır, varsa o köşe çekilir.
  function adjust(from, handle, dx, dy) {
    if (!handle) {
      rect = { ...from, x: clamp(from.x + dx, 0, 1 - from.w), y: clamp(from.y + dy, 0, 1 - from.h) };
    } else {
      let { x, y } = from;
      let right = from.x + from.w;
      let bottom = from.y + from.h;
      if (handle.includes('w')) x = clamp(x + dx, 0, right - MIN);
      else right = clamp(right + dx, x + MIN, 1);
      if (handle.includes('n')) y = clamp(y + dy, 0, bottom - MIN);
      else bottom = clamp(bottom + dy, y + MIN, 1);
      rect = { x, y, w: right - x, h: bottom - y };
    }
    paint();
  }

  box.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    e.preventDefault();
    const handle = e.target.dataset.h;
    (handle ? e.target : box).focus();
    box.setPointerCapture(e.pointerId);
    const from = { ...rect };
    const area = wrap.getBoundingClientRect();
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      adjust(from, handle, (ev.clientX - e.clientX) / area.width, (ev.clientY - e.clientY) / area.height);
    };
    box.addEventListener('pointermove', move);
    box.addEventListener('lostpointercapture', () => box.removeEventListener('pointermove', move), { once: true });
  });

  box.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!step) return;
    e.preventDefault();
    adjust(rect, e.target.dataset.h, step[0] * 0.02, step[1] * 0.02);
  });

  $('cropReset').addEventListener('click', () => { rect = { ...Img.FULL }; paint(); });
  $('cropCancel').addEventListener('click', () => dialog.close());
  $('cropApply').addEventListener('click', () => {
    const full = rect.w > 0.999 && rect.h > 0.999;
    finish({ crop: full ? null : rect });
    dialog.close();
  });
  dialog.addEventListener('close', () => finish(null));

  // Uygulanırsa { crop }, vazgeçilirse null döner.
  async function open(page) {
    const maxW = Math.min(832, window.innerWidth - 92);
    const maxH = window.innerHeight - 240;
    const source = await Img.render(page, 1600, Img.FULL);
    const canvas = $('cropCanvas');
    canvas.width = source.width;
    canvas.height = source.height;
    canvas.getContext('2d').drawImage(source, 0, 0);
    const s = Math.min(maxW / source.width, Math.max(160, maxH) / source.height);
    canvas.style.width = `${source.width * s}px`;
    canvas.style.height = `${source.height * s}px`;
    rect = { ...(page.crop || Img.FULL) };
    paint();
    return new Promise((resolve) => {
      finish = resolve;
      dialog.showModal();
    });
  }

  return { open };
})();
