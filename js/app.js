'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const list = $('list');
  const settings = { fileName: '', content: 'text', orientation: 'portrait', perPage: 1, paper: 'a4', margin: 15, lead: 1.4, numbers: 'yes' };
  let pages = [];
  let busy = false;

  /* ---------- Bildirim ve kayıt ---------- */
  let toastTimer;
  function toast(message, undo) {
    const el = $('toast');
    const btn = el.querySelector('button');
    el.querySelector('span').textContent = message;
    btn.hidden = !undo;
    btn.onclick = () => { el.hidden = true; undo(); };
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, undo ? 8000 : 6000);
  }

  let pending = 0;
  async function persist(promise) {
    pending += 1;
    $('saveState').textContent = 'Kaydediliyor…';
    try {
      await promise;
      if (pending === 1) $('saveState').textContent = 'Kaydedildi';
      return true;
    } catch (err) {
      console.error(err);
      $('saveState').textContent = 'Kaydedilemedi';
      toast(err?.name === 'QuotaExceededError'
        ? 'Tarayıcının depolama alanı doldu. Son değişiklik kaydedilmedi, PDF\'ini şimdi indir.'
        : 'Bu tarayıcıda kayıt yapılamıyor. Sayfayı kapatmadan PDF\'ini indir.');
      return false;
    } finally {
      pending -= 1;
    }
  }
  const saveOrder = () => persist(DB.saveMeta('order', pages.map((p) => p.id)));
  const saveSettings = () => persist(DB.saveMeta('settings', { ...settings }));

  // Yazarken her tuşta değil, kısa bir duraklamada kaydeder.
  const waiting = new Map();
  function saveSoon(key, save) {
    clearTimeout(waiting.get(key)?.timer);
    const run = () => { waiting.delete(key); save(); };
    waiting.set(key, { run, timer: setTimeout(run, 350) });
  }
  function dropSave(key) {
    clearTimeout(waiting.get(key)?.timer);
    waiting.delete(key);
  }
  function flush() {
    for (const { run, timer } of [...waiting.values()]) { clearTimeout(timer); run(); }
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  window.addEventListener('pagehide', flush);

  /* ---------- Liste ---------- */
  function refresh() {
    [...list.children].forEach((li, i) => { li.querySelector('.num').textContent = i + 1; });
    const none = pages.length === 0;
    $('empty').hidden = !none;
    $('clearAll').hidden = none;
    $('download').disabled = none || busy;
    $('perPageField').hidden = settings.content === 'text';
    refreshReading();
  }

  /* ---------- Yazıya çevirme ---------- */
  const reading = new Set();
  let stopper = null;
  const cardOf = (page) => [...list.children].find((li) => li.dataset.id === page.id);
  const unread = () => pages.filter((p) => p.type === 'photo' && !p.text.trim());

  const written = () => pages.filter((p) => p.type === 'note' || p.text.trim());

  let viewed = []; // sayfa görünümünde açık olanlar
  const sideOf = (page) => page.orientation || settings.orientation;

  function openView(focusPage, only = false) {
    viewed = only ? [focusPage] : written();
    showSettings();
    Viewer.open(viewed, {
      sideOf,
      onChange(page) {
        const li = cardOf(page);
        li.querySelector('.title').value = page.title;
        li.querySelector('.note').value = page.text;
        saveSoon(page.id, () => persist(DB.savePage(page)));
      },
      onClose() {
        // Hiç yazılmadan çıkılan boş sayfa listede kalmasın.
        const [page] = viewed;
        if (only && page.type === 'note' && !page.title.trim() && !page.text.trim()) discard(cardOf(page));
        else refresh();
      },
    }, focusPage);
  }

  function refreshReading() {
    const all = $('readAll');
    all.hidden = !stopper && unread().length < 2;
    all.textContent = stopper ? 'Okumayı durdur' : `Tümünü oku (${unread().length})`;
    $('openView').hidden = Boolean(stopper) || !written().length;
    for (const page of pages) {
      const li = cardOf(page);
      if (!li) continue;
      li.querySelector('[data-act="open"]').hidden = reading.has(page.id) || (page.type === 'photo' && !page.text.trim());
      if (page.type !== 'photo') continue;
      const active = reading.has(page.id);
      li.classList.toggle('reading', active);
      li.querySelector('.note').readOnly = active;
      li.querySelector('.title').readOnly = active;
      li.querySelectorAll('[data-act="rotate"], [data-act="crop"]').forEach((b) => { b.disabled = active; });
      const btn = li.querySelector('[data-act="read"]');
      btn.disabled = Boolean(stopper);
      btn.classList.toggle('primary', !page.text.trim());
      btn.textContent = active ? 'Okunuyor…' : page.text.trim() ? 'Yeniden oku' : 'Oku';
    }
  }

  async function readPages(queue) {
    if (stopper || !queue.length) return;
    const apiKey = Key.get() || await Key.ask();
    if (!apiKey || stopper) return;
    stopper = new AbortController();
    const { signal } = stopper;
    const total = queue.length;
    let done = 0;
    let backups = 0;
    let doubts = 0;
    let failure = null;
    let firstRead = null;

    async function worker() {
      for (let page; !signal.aborted && (page = queue.shift());) {
        if (!pages.includes(page)) continue; // sıradayken silinmiş
        reading.add(page.id);
        refreshReading();
        try {
          const result = await Reader.read(page, apiKey, signal);
          // Kullanıcının kendi yazdığı başlık korunur.
          if (!page.title.trim()) {
            page.title = result.title.slice(0, 120);
            page.titleAlign = result.titleAlign;
          }
          page.orientation = result.orientation;
          page.text = result.text;
          page.figures = result.figures;
          if (result.backup) backups += 1;
          doubts += (result.text.match(/\[\?\]|\[okunamadı\]/g) || []).length;
          done += 1;
          firstRead = firstRead || page;
          const li = cardOf(page);
          if (li) {
            li.querySelector('.title').value = page.title;
            li.querySelector('.note').value = page.text;
            persist(DB.savePage(page));
          }
        } catch (err) {
          failure = failure || err;
          if (err.stop) stopper.abort();
        } finally {
          reading.delete(page.id);
          refreshReading();
        }
      }
    }
    // Ücretsiz katmanın dakikalık sınırına takılmamak için sırayla okunur.
    await worker();
    stopper = null;
    refresh();

    const parts = [];
    if (done) {
      parts.push(total > 1 ? `${done} / ${total} fotoğraf yazıya çevrildi.` : 'Yazıya çevrildi.');
      if (doubts) parts.push(`Emin olunamayan ${doubts} yer [?] veya [okunamadı] ile işaretli.`);
      if (backups) parts.push(`${backups} fotoğraf yedek modelle okundu, daha dikkatli kontrol et.`);
    }
    if (failure) parts.push(failure.message);
    toast(parts.join(' '));
    if (firstRead && pages.includes(firstRead)) openView(firstRead);
  }

  $('readAll').addEventListener('click', () => (stopper ? stopper.abort() : readPages(unread())));
  $('openView').addEventListener('click', () => openView());
  $('keyBtn').addEventListener('click', () => Key.ask());

  async function updateThumb(page, li) {
    const img = li.querySelector('img');
    try {
      const canvas = await Img.render(page, 480);
      img.src = canvas.toDataURL('image/jpeg', 0.8);
      img.alt = page.title || 'Eklenen fotoğraf';
    } catch (err) {
      console.error(err);
      img.alt = 'Fotoğraf gösterilemedi';
    }
  }

  function createCard(page) {
    const li = $('cardTpl').content.firstElementChild.cloneNode(true);
    li.dataset.id = page.id;
    const title = li.querySelector('.title');
    const note = li.querySelector('.note');
    title.value = page.title;
    note.value = page.text;
    const save = () => saveSoon(page.id, () => persist(DB.savePage(page)));
    title.addEventListener('input', () => { page.title = title.value; save(); });
    note.addEventListener('input', () => { page.text = note.value; save(); refreshReading(); });
    if (page.type === 'note') li.classList.add('note-page');
    else updateThumb(page, li);
    return li;
  }

  function insert(page, index = pages.length) {
    pages.splice(index, 0, page);
    const li = createCard(page);
    list.insertBefore(li, list.children[index] || null);
    refresh();
    return li;
  }

  const newPage = (type, blob) => ({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 10),
    type, title: '', text: '', figures: [], rotation: 0, crop: null, blob,
  });

  async function addFiles(files) {
    const failed = [];
    let added = 0;
    let order = 0;
    let reason = '';
    for (const file of files) {
      order += 1;
      if (files.length > 1 || Import.isPdf(file)) $('saveState').textContent = `Ekleniyor: ${order} / ${files.length}`;
      try {
        const images = Import.images(file, (n, total) => { $('saveState').textContent = `PDF sayfası ekleniyor: ${n} / ${total}`; });
        for await (const blob of images) {
          const page = newPage('photo', blob);
          insert(page);
          added += 1;
          // Kayıt yeri dolduysa kalan sayfaları eklemeyi sürdürme.
          if (!await persist(DB.addPage(page)) && Import.isPdf(file)) break;
        }
      } catch (err) {
        console.warn(file.name, err);
        failed.push(file);
        reason = reason || err?.reason;
      }
    }
    if (!added) $('saveState').textContent = '';
    if (added) {
      saveOrder();
      navigator.storage?.persist?.().catch(() => {});
    }
    if (failed.length) {
      const heic = failed.some((f) => /\.(heic|heif)$/i.test(f.name) || /hei[cf]/.test(f.type));
      const names = failed.length === 1 ? failed[0].name : `${failed.length} dosya`;
      toast(reason ? `${names} açılamadı. ${reason}` : heic
        ? `${names} açılamadı. Bu tarayıcı HEIC desteklemiyor; fotoğrafı JPEG olarak kaydedip yeniden ekle.`
        : `${names} açılamadı. JPG, PNG, WebP veya PDF dosyası seç.`);
    }
  }

  function discard(li) {
    const index = pages.findIndex((p) => p.id === li.dataset.id);
    const [page] = pages.splice(index, 1);
    dropSave(page.id);
    li.remove();
    refresh();
    persist(DB.deletePage(page.id));
    saveOrder();
    return { page, index };
  }

  function remove(li) {
    const { page, index } = discard(li);
    toast('Sayfa silindi', () => {
      insert(page, Math.min(index, pages.length));
      persist(DB.addPage(page));
      saveOrder();
    });
  }

  function syncOrder() {
    const byId = new Map(pages.map((p) => [p.id, p]));
    pages = [...list.children].map((li) => byId.get(li.dataset.id));
    refresh();
    saveOrder();
  }

  list.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    const li = e.target.closest('.card');
    const page = act && pages.find((p) => p.id === li.dataset.id);
    if (!page) return;
    if (act === 'delete') remove(li);
    if (act === 'open') openView(page, true);
    if (act === 'read' && (!page.text.trim() || confirm('Buradaki yazı silinip fotoğraftan yeniden okunsun mu?'))) readPages([page]);
    if (act === 'rotate') {
      Img.rotateRight(page);
      persist(DB.savePage(page));
      updateThumb(page, li);
    }
    if (act === 'crop') {
      const result = await Crop.open(page);
      if (!result) return;
      page.crop = result.crop;
      persist(DB.savePage(page));
      updateThumb(page, li);
    }
  });

  /* ---------- Sıralama ---------- */
  list.addEventListener('keydown', (e) => {
    if (!e.target.closest('.handle') || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const li = e.target.closest('.card');
    // Odak kaybolmasın diye kartın kendisi değil komşusu taşınır.
    if (e.key === 'ArrowUp' && li.previousElementSibling) li.after(li.previousElementSibling);
    else if (e.key === 'ArrowDown' && li.nextElementSibling) li.before(li.nextElementSibling);
    else return;
    li.scrollIntoView({ block: 'nearest' });
    syncOrder();
  });

  list.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('.handle');
    if (!handle || e.button) return;
    e.preventDefault();
    handle.focus();
    handle.setPointerCapture(e.pointerId);
    const li = handle.closest('.card');
    li.classList.add('dragging');
    let y = e.clientY;
    let moved = false;
    let frame;

    // Sürüklenen kart DOM'dan çıkarsa dokunma takibi kopar; bu yüzden komşular taşınır.
    function place() {
      for (let prev; (prev = li.previousElementSibling);) {
        const r = prev.getBoundingClientRect();
        if (y >= r.top + r.height / 2) break;
        li.after(prev);
        moved = true;
      }
      for (let next; (next = li.nextElementSibling);) {
        const r = next.getBoundingClientRect();
        if (y <= r.top + r.height / 2) break;
        li.before(next);
        moved = true;
      }
    }
    function tick() {
      const edge = 80;
      if (y < edge) window.scrollBy(0, (y - edge) / 5);
      else if (y > window.innerHeight - edge) window.scrollBy(0, (y - window.innerHeight + edge) / 5);
      place();
      frame = requestAnimationFrame(tick);
    }
    const move = (ev) => { if (ev.pointerId === e.pointerId) y = ev.clientY; };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('lostpointercapture', () => {
      cancelAnimationFrame(frame);
      place();
      handle.removeEventListener('pointermove', move);
      li.classList.remove('dragging');
      if (moved) syncOrder();
    }, { once: true });
    frame = requestAnimationFrame(tick);
  });

  /* ---------- Ekleme ---------- */
  const pick = () => $('fileInput').click();
  $('addPhotos').addEventListener('click', pick);
  $('empty').addEventListener('click', pick);
  $('takePhoto').addEventListener('click', () => $('cameraInput').click());
  for (const id of ['fileInput', 'cameraInput']) {
    $(id).addEventListener('change', (e) => {
      const files = [...e.target.files];
      e.target.value = '';
      addFiles(files);
    });
  }
  $('addNote').addEventListener('click', () => {
    const page = newPage('note');
    insert(page);
    persist(DB.addPage(page));
    saveOrder();
    openView(page, true);
  });
  $('clearAll').addEventListener('click', async () => {
    if (!confirm(`${pages.length} sayfanın tamamı silinsin mi? Bu işlem geri alınamaz.`)) return;
    pages.forEach((p) => dropSave(p.id));
    pages = [];
    list.replaceChildren();
    $('toast').hidden = true;
    refresh();
    await persist(DB.clearPages());
    saveOrder();
  });

  const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
  let dragDepth = 0;
  const veil = (on) => { $('dropVeil').hidden = !on; };
  window.addEventListener('dragenter', (e) => { if (hasFiles(e)) { dragDepth += 1; veil(true); } });
  window.addEventListener('dragleave', (e) => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; veil(false); } });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    veil(false);
    addFiles([...e.dataTransfer.files]);
  });
  document.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/') || Import.isPdf(f));
    if (!files.length) return;
    e.preventDefault();
    addFiles(files);
  });

  /* ---------- PDF ---------- */
  $('fileName').addEventListener('input', (e) => {
    settings.fileName = e.target.value;
    saveSoon('settings', saveSettings);
  });
  const NUMERIC = ['perPage', 'margin', 'lead'];
  const PAPERS = { a4: [210, 297], a5: [148, 210], letter: [216, 279] }; // mm

  // Ayarları düğmelere ve ekrandaki kağıda yansıtır.
  function showSettings() {
    for (const name of ['content', 'orientation', 'perPage']) {
      const input = document.querySelector(`[name="${name}"][value="${settings[name]}"]`);
      if (input) input.checked = true;
    }
    document.querySelectorAll('[data-setting]').forEach((select) => { select.value = settings[select.dataset.setting]; });
    if (viewed.length) document.querySelector('[data-setting="orientation"]').value = sideOf(viewed[0]);
    [...$('sheets').children].forEach((sheet, i) => { if (viewed[i]) sheet.dataset.side = sideOf(viewed[i]); });
    const [short, long] = PAPERS[settings.paper] || PAPERS.a4;
    const { style } = $('sheets');
    style.setProperty('--short', `${short}mm`);
    style.setProperty('--long', `${long}mm`);
    style.setProperty('--sheet-m', `${settings.margin}mm`);
    style.setProperty('--lead', settings.lead);
  }

  function change(name, value) {
    // Elle seçilen yön, fotoğraflardan okunan yönlerin yerine geçer.
    if (name === 'orientation') {
      for (const page of pages.filter((p) => p.orientation)) {
        delete page.orientation;
        persist(DB.savePage(page));
      }
    }
    settings[name] = NUMERIC.includes(name) ? Number(value) : value;
    showSettings();
    refresh();
    saveSettings();
  }
  for (const name of ['content', 'orientation', 'perPage']) {
    document.querySelectorAll(`[name="${name}"]`).forEach((input) => input.addEventListener('change', () => change(name, input.value)));
  }
  document.querySelectorAll('[data-setting]').forEach((select) => {
    select.addEventListener('change', () => change(select.dataset.setting, select.value));
  });

  function safeName() {
    const name = settings.fileName.replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim().replace(/\.+$/, '');
    return `${name || 'FotoNot'}.pdf`;
  }

  async function download(btn, content, from = pages) {
    if (busy) return;
    const textOnly = content === 'text';
    const chosen = from.filter((p) => !textOnly || p.type === 'note' || p.text.trim());
    const skipped = from.length - chosen.length;
    if (!chosen.length) {
      toast('Henüz yazı yok. Önce fotoğrafları oku ya da içerik olarak "Fotoğraf + yazı"yı seç.');
      return;
    }
    busy = true;
    btn.disabled = true;
    refresh();
    btn.textContent = 'Hazırlanıyor…';
    try {
      const snapshot = chosen.map((p) => ({ ...p }));
      const { blob, pageCount, emojiRemoved } = await Pdf.build(snapshot, { ...settings, content }, (n, total) => {
        btn.textContent = `Hazırlanıyor: ${n} / ${total}`;
      });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = safeName();
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      toast(`${pageCount} sayfalık PDF hazır.${emojiRemoved ? ' Emojiler PDF\'e eklenmedi.' : ''}${skipped ? ` Okunmamış ${skipped} fotoğraf eklenmedi.` : ''}`);
    } catch (err) {
      console.error(err);
      toast('PDF oluşturulamadı. Fotoğraf sayısını azaltıp yeniden dene.');
    } finally {
      busy = false;
      btn.disabled = false;
      btn.textContent = 'PDF indir';
      refresh();
    }
  }
  $('download').addEventListener('click', () => download($('download'), settings.content));
  // Sayfa görünümünden inen PDF, ekranda görülenle aynı içeriktedir.
  $('viewDownload').addEventListener('click', () => download($('viewDownload'), 'text', viewed));

  /* ---------- Açılış ---------- */
  (async () => {
    try {
      const saved = await DB.load();
      Object.assign(settings, saved.settings);
      $('fileName').value = settings.fileName;
      saved.pages.forEach((p) => insert(p));
    } catch (err) {
      console.error(err);
      toast('Bu tarayıcıda kayıt yapılamıyor. Sayfayı kapatmadan PDF\'ini indir.');
    }
    showSettings();
    refresh();
  })();
})();
