'use strict';
// API anahtarı: varsayılan olarak yalnızca açık sekmede, istenirse bu tarayıcıda saklanır.
const Key = (() => {
  const NAME = 'fotonot-api-anahtari';
  const $ = (id) => document.getElementById(id);
  const dialog = $('keyDialog');
  const input = $('keyInput');
  let memory = '';
  let finish = () => {};

  const attempt = (fn) => { try { return fn(); } catch { return null; } };
  function get() {
    const value = memory
      || attempt(() => sessionStorage.getItem(NAME))
      || attempt(() => localStorage.getItem(NAME))
      || '';
    // Önceki sürümden kalan Claude anahtarı Google'a gönderilmesin.
    if (!value.startsWith('sk-ant-')) return value;
    clear();
    return '';
  }

  function clear() {
    memory = '';
    attempt(() => sessionStorage.removeItem(NAME));
    attempt(() => localStorage.removeItem(NAME));
  }

  function save() {
    const value = input.value.trim();
    if (!/^[\w.\-]{20,}$/.test(value) || value.startsWith('sk-')) {
      $('keyError').textContent = 'Bu bir Gemini anahtarına benzemiyor. AI Studio\'dan tamamını kopyaladığından emin ol.';
      input.focus();
      return;
    }
    clear();
    memory = value;
    attempt(() => ($('keyRemember').checked ? localStorage : sessionStorage).setItem(NAME, value));
    finish(value);
    dialog.close();
  }

  $('keySave').addEventListener('click', save);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  $('keyCancel').addEventListener('click', () => dialog.close());
  $('keyDelete').addEventListener('click', () => { clear(); dialog.close(); });
  dialog.addEventListener('close', () => { input.value = ''; finish(''); });

  // Kaydedilen anahtarı, vazgeçilirse boş metin döndürür.
  function ask() {
    const known = get();
    input.value = '';
    input.placeholder = known ? 'Kayıtlı anahtarı değiştirmek için yenisini yapıştır' : 'Anahtarını yapıştır';
    $('keyRemember').checked = Boolean(attempt(() => localStorage.getItem(NAME)));
    $('keyDelete').hidden = !known;
    $('keyError').textContent = '';
    return new Promise((resolve) => {
      finish = resolve;
      dialog.showModal();
    });
  }

  return { get, ask };
})();
