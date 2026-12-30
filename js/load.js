'use strict';
// Büyük kütüphaneleri ilk ihtiyaç anında bir kez yükler.
const loadScript = (() => {
  const scripts = new Map();
  return (src) => {
    if (!scripts.has(src)) {
      scripts.set(src, new Promise((resolve, reject) => {
        const el = document.createElement('script');
        el.src = src;
        el.onload = resolve;
        el.onerror = () => { scripts.delete(src); el.remove(); reject(new Error(`${src} yüklenemedi`)); };
        document.head.append(el);
      }));
    }
    return scripts.get(src);
  };
})();
