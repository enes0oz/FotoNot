'use strict';
// Okunan yazıyı PDF sayfası gibi gösterir; yazı sayfanın üzerinde, üstteki şeritle düzenlenir.
const Viewer = (() => {
  const $ = (id) => document.getElementById(id);
  const view = $('viewer');
  const sheets = $('sheets');
  const bar = $('formatBar');
  let onChange = () => {};
  let onClose = () => {};
  let lastBlock = null; // imlecin bulunduğu son satır
  let saved = null; // sayfadaki son seçim; menüye tıklanınca kaybolmasın
  let picked = null; // tıklanarak seçilen resim, çizgi veya sayfa sonu
  let currentSize = 11;
  let wantedSize = ''; // uygulanmakta olan yazı boyutu, '' = normal
  const pageOf = new WeakMap(); // sayfa gövdesi → sayfa kaydı
  const INK = '#191919';
  const NOTE = '#fff3c4'; // not kutusunun zemini
  let marker = Format.MARK; // fosforlu kalemin seçili rengi
  const LINE = '.sheet-body > div, td, th, figcaption';
  const BLOCK = '.sheet-body > div';
  const TOGGLES = {
    bold: 'fmtBold', italic: 'fmtItalic', underline: 'fmtUnderline', strikeThrough: 'fmtStrike', superscript: 'fmtSup', subscript: 'fmtSub',
  };

  const elementOf = (node) => (node?.nodeType === Node.TEXT_NODE ? node.parentElement : node);
  const isSolid = (el) => el.contentEditable === 'false';
  // --k: üst ve alt simge küçültmesi
  const cssSize = (pt) => `calc(var(--pt) * ${pt} * var(--k, 1))`;

  function toHex(color) {
    const rgb = color.match(/^rgb\((\d+), (\d+), (\d+)\)$/);
    return rgb ? `#${rgb.slice(1).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}` : color.toLowerCase();
  }

  /* ---------- Metin ↔ sayfa ---------- */
  // Metni biçimleriyle birlikte öğenin içine yazar.
  function fill(el, text) {
    for (const run of Format.runs(text)) {
      const span = document.createElement('span');
      const { style } = span;
      if (run.bold !== undefined) style.fontWeight = run.bold ? 'bold' : 'normal';
      if (run.italic) style.fontStyle = 'italic';
      if (run.underline || run.strike) {
        style.textDecorationLine = [run.underline && 'underline', run.strike && 'line-through'].filter(Boolean).join(' ');
      }
      if (run.rise) style.verticalAlign = run.rise;
      if (run.mark) style.backgroundColor = run.mark;
      if (run.color) style.color = run.color;
      if (run.size) style.fontSize = cssSize(run.size);
      if (run.font) {
        style.fontFamily = Fonts.css(run.font);
        Fonts.show(run.font);
      }
      span.textContent = run.text;
      el.append(span.getAttribute('style') ? span : run.text);
    }
  }

  const isStrong = (line) => Boolean(line?.matches('th, [data-kind="heading"]'));
  // Biçim verilmemiş yazının PDF'teki boyutu
  function normalSize(line) {
    if (line.matches('figcaption')) return 9;
    if (line.closest('[data-plain]')) return 11;
    if (line.matches('td, th')) {
      const cols = line.parentElement.cells.length;
      return cols > 7 ? 7.5 : cols > 4 ? 9 : 10;
    }
    return line.dataset.kind === 'heading' ? 12.5 : 11;
  }

  // Öğeden satıra kadar olan biçimler; içteki dıştakini ezer.
  function styleAt(el) {
    const run = {};
    const line = el.closest(LINE);
    for (let n = el; n && n !== line; n = n.parentElement) {
      const { style, tagName } = n;
      const weight = style.fontWeight || (/^(B|STRONG)$/.test(tagName) ? 'bold' : '');
      if (weight && run.bold === undefined) run.bold = weight === 'bold' || Number(weight) >= 600;
      const slant = style.fontStyle || (/^(I|EM)$/.test(tagName) ? 'italic' : '');
      if (slant && run.italic === undefined) run.italic = slant === 'italic';
      const deco = style.textDecorationLine || style.textDecoration;
      if (/underline/.test(deco) || tagName === 'U') run.underline = true;
      if (/line-through/.test(deco) || /^(S|STRIKE)$/.test(tagName)) run.strike = true;
      const rise = style.verticalAlign || { SUP: 'super', SUB: 'sub' }[tagName];
      if (rise && run.rise === undefined) run.rise = rise;
      if (style.color && !run.color) run.color = toHex(style.color);
      if (style.backgroundColor && run.mark === undefined) run.mark = toHex(style.backgroundColor);
      const size = style.fontSize.match(/--pt\) \* (\d+)/);
      if (size && !run.size) run.size = Number(size[1]);
      if (style.fontFamily && run.font === undefined) run.font = Fonts.idOf(style.fontFamily);
    }
    if (!run.font) delete run.font;
    if (!run.italic) delete run.italic;
    if (!/^(super|sub)$/.test(run.rise)) delete run.rise;
    // Satırlar birleşince tarayıcının kopyaladığı not zemini fosforlu kalem sayılmaz.
    if (run.mark === NOTE || !/^#[0-9a-f]{6}$/.test(run.mark)) delete run.mark;
    if (run.bold === isStrong(line)) delete run.bold;
    if (run.color === INK || !/^#[0-9a-f]{6}$/.test(run.color)) delete run.color;
    return run;
  }

  // Öğedeki yazıyı satır satır, biçim işaretleriyle döndürür. keepEmpty: aradaki boş satırlar kalır.
  function readLines(root, keepEmpty = false) {
    const lines = [[]];
    let afterImage = false; // resim satırda tek başına durur
    (function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.data.replace(/\s+/g, ' ');
        const el = node.parentElement;
        if (text && afterImage) lines.push([]);
        if (text) afterImage = false;
        if (text) lines.at(-1).push({ ...(el.closest(LINE) ? styleAt(el) : {}), text });
      } else if (node.nodeName === 'BR') {
        lines.push([]);
        afterImage = false;
      } else if (node.nodeName === 'IMG' && node.dataset.index) {
        if (lines.at(-1).length) lines.push([]);
        lines.at(-1).push({ text: `![](${node.dataset.index})` });
        afterImage = true;
      } else {
        const inner = node !== root && /^(DIV|P)$/.test(node.nodeName);
        if (inner && lines.at(-1).length) lines.push([]);
        node.childNodes.forEach(walk);
        if (inner) lines.push([]);
      }
    })(root);
    const hasText = (l) => l.some((r) => r.text.trim());
    const kept = keepEmpty ? lines.slice(0, lines.findLastIndex(hasText) + 1) : lines.filter(hasText);
    return kept.map((l) => (hasText(l) ? Format.markup(l).trim() : ''));
  }

  function setAttrs(el, { gap, align, indent }) {
    if (gap) el.dataset.gap = '';
    if (align) el.dataset.align = align;
    if (indent) el.dataset.indent = indent;
    return el;
  }

  function block(kind, text, attrs = {}) {
    const div = document.createElement('div');
    div.dataset.kind = kind;
    if (text) fill(div, text);
    else div.append(document.createElement('br')); // boş satıra da imleç konabilsin
    return setAttrs(div, attrs);
  }

  // Tablo, resim ve çizgi tek parça durur; yalnızca hücre ve açıklama içleri düzenlenir.
  function solid(kind, child, attrs = {}) {
    const div = document.createElement('div');
    div.dataset.kind = kind;
    div.contentEditable = 'false';
    div.append(child);
    return setAttrs(div, attrs);
  }

  // Hücrede birden çok satır ve resim bulunabilir.
  function fillCell(cell, text, figures) {
    Format.cellLines(text).forEach((line, i) => {
      if (i) cell.append(document.createElement('br'));
      const figure = figures?.[line.image - 1];
      if (figure) {
        const img = document.createElement('img');
        img.src = figure.src;
        img.alt = '';
        img.dataset.index = line.image;
        cell.append(img);
      } else if (line.text) {
        fill(cell, line.text);
      }
    });
  }

  function tableBlock({ rows, header, full, plain, widths, gap }, figures) {
    const table = document.createElement('table');
    if (widths) {
      const total = widths.reduce((a, b) => a + b, 0);
      const group = document.createElement('colgroup');
      for (const width of widths) {
        const col = document.createElement('col');
        col.style.width = `${(width / total) * 100}%`;
        group.append(col);
      }
      table.append(group);
    }
    rows.forEach((row, r) => {
      const tr = table.insertRow();
      for (const source of row) {
        const { text, align } = Format.lineAttrs(source);
        const cell = document.createElement(header && r === 0 ? 'th' : 'td');
        cell.contentEditable = 'true';
        setAttrs(cell, { align });
        fillCell(cell, text, figures);
        tr.append(cell);
      }
    });
    const div = solid('table', table, { gap });
    if (full) div.dataset.full = '';
    if (plain) div.dataset.plain = '';
    if (widths) div.dataset.widths = widths.join();
    return div;
  }

  function readTable(div) {
    const table = div.querySelector('table');
    return {
      kind: 'table',
      rows: [...table.rows].map((tr) => [...tr.cells].map((c) => Format.prefix({ align: c.dataset.align }) + readLines(c, true).join(Format.NEWLINE))),
      header: Boolean(table.querySelector('th')),
      full: div.dataset.full !== undefined,
      plain: div.dataset.plain !== undefined,
      widths: div.dataset.widths?.split(',').map(Number),
    };
  }

  function figureBlock({ text, index, width, gap, align }, figures) {
    const figure = figures?.[index - 1];
    if (!figure) return block('text', `[Şekil: ${text}]`, { gap });
    const el = document.createElement('figure');
    const img = document.createElement('img');
    img.src = figure.src;
    img.alt = Format.plain(text);
    img.draggable = false;
    if (width) img.style.width = `${width}%`;
    const caption = document.createElement('figcaption');
    caption.contentEditable = 'true';
    fill(caption, text);
    el.append(img, caption);
    const div = solid('figure', el, { gap, align });
    div.dataset.index = index;
    if (width) div.dataset.width = width;
    return div;
  }

  function markBlock(kind, attrs) {
    const el = document.createElement(kind === 'rule' ? 'hr' : 'span');
    if (kind === 'break') el.textContent = 'Sayfa sonu';
    return solid(kind, el, attrs);
  }

  function toBlocks(page) {
    const toBlock = (item) => {
      if (item.kind === 'table') return tableBlock(item, page.figures);
      if (item.kind === 'figure') return figureBlock(item, page.figures);
      if (item.kind === 'rule' || item.kind === 'break') return markBlock(item.kind, item);
      return block(item.kind, item.text, item);
    };
    // İlk boş satır aralık olarak, fazlası gerçek boş satır olarak gösterilir.
    const out = Format.parse(page.text).flatMap((item) => [
      ...Array.from({ length: Math.max(0, item.gap - 1) }, () => block('text', '')),
      toBlock(item),
    ]);
    // Sonda her zaman yazılabilir bir satır olsun.
    if (!out.length || isSolid(out.at(-1))) out.push(block('text', '', { gap: out.length > 0 }));
    return out;
  }

  function toText(body) {
    const items = [];
    let empty = 0; // yazısız satırlar
    for (const node of body.childNodes) {
      const { kind = 'text', index, width, align, indent } = node.dataset || {};
      const gap = items.length ? empty + (node.dataset?.gap !== undefined ? 1 : 0) : 0;
      const before = items.length;
      if (kind === 'table') {
        const item = readTable(node);
        if (item.rows.length) items.push({ ...item, gap });
      } else if (kind === 'figure') {
        items.push({ kind, text: readLines(node.querySelector('figcaption')).join(' '), index, width, align, gap });
      } else if (kind === 'rule' || kind === 'break') {
        items.push({ kind, gap });
      } else {
        readLines(node).forEach((text, i) => items.push({ kind, text, align, indent, gap: i === 0 ? gap : 0 }));
      }
      empty = items.length > before ? 0 : empty + 1;
    }
    return Format.serialize(items);
  }

  /* ---------- Yazarken ---------- */
  const lineAtCaret = () => elementOf(document.getSelection().anchorNode)?.closest?.(BLOCK);

  // Tarayıcı Enter'da önceki satırın özelliklerini kopyalar: başlıktan sonra düz yazıya
  // geçilir, diğer satırlar araya boşluk girmeden sürer.
  function afterEnter() {
    const line = lineAtCaret();
    if (!line) return;
    if (line.dataset.kind === 'heading') {
      if (!line.textContent) line.dataset.kind = 'text';
    } else {
      delete line.dataset.gap;
    }
  }

  // Satır başında "- " maddeyi, "1. " numaralı listeyi başlatır.
  function autoList() {
    const line = lineAtCaret();
    if (line?.dataset.kind !== 'text') return false;
    const { anchorNode: node, anchorOffset } = document.getSelection();
    const start = line.textContent.match(/^(?:([-*•])|1[.)])\s/);
    if (!start || node.nodeType !== Node.TEXT_NODE || anchorOffset !== start[0].length || !node.data.startsWith(start[0])) return false;
    node.deleteData(0, start[0].length);
    line.dataset.kind = start[1] ? 'bullet' : 'number';
    if (!line.textContent) {
      line.replaceChildren(document.createElement('br'));
      document.getSelection().collapse(line, 0);
    }
    return true;
  }

  function renumber(body) {
    const next = Format.numberer();
    for (const line of body.children) {
      const { kind, indent } = line.dataset;
      const blank = !line.textContent.trim();
      if (isSolid(line) || (blank && kind !== 'number')) continue;
      const no = next(kind, Number(indent || 0), blank);
      if (no) line.dataset.no = no;
      else delete line.dataset.no;
    }
  }

  // Her şey silinince tarayıcı yazıyı satır öğesi olmadan ekler; yeniden satıra alınır.
  function wrapLoose(body) {
    const loose = [...body.childNodes].filter((n) => n.nodeName !== 'DIV');
    if (!loose.length && body.firstChild) return;
    const selection = document.getSelection();
    const { anchorNode, anchorOffset } = selection;
    const line = block('text', '');
    if (loose.length) loose[0].before(line);
    else body.append(line);
    if (loose.some((n) => n.textContent)) line.replaceChildren(...loose);
    else loose.forEach((n) => n.remove());
    if (anchorNode !== body && line.contains(anchorNode)) selection.collapse(anchorNode, anchorOffset);
    else if (document.activeElement === body) {
      selection.selectAllChildren(line);
      selection.collapseToEnd();
    }
  }

  // execCommand yalnızca 7 hazır boyut bilir; en büyüğü işaret olarak kullanılıp burada
  // gerçek boyuta çevrilir. Seçimsiz uygulanınca işaret, ilk harf yazılınca oluşur.
  function fixSizes(body) {
    for (const el of body.querySelectorAll('[style*="xxx-large"]')) {
      el.style.fontSize = wantedSize ? cssSize(wantedSize) : '';
    }
  }

  function countWords() {
    let words = 0;
    for (const el of sheets.querySelectorAll(`${BLOCK}:not([contenteditable="false"]), td, th, figcaption`)) {
      words += el.textContent.match(/[\p{L}\p{N}]+(?:['’.,-][\p{L}\p{N}]+)*/gu)?.length || 0;
    }
    $('viewCount').textContent = `${words.toLocaleString('tr-TR')} kelime`;
  }

  // Sayfadaki her değişiklikten sonra çalışır.
  function changed(body, type) {
    if (type === 'insertParagraph') afterEnter();
    if (type === 'insertSpace' && autoList()) type = 'list';
    wrapLoose(body);
    fixSizes(body);
    renumber(body);
    save(body);
    record(body, type);
  }

  function save(body) {
    const page = pageOf.get(body);
    page.text = toText(body);
    onChange(page);
    countWords();
  }

  const commit = (body, type) => body.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: type }));

  /* ---------- Geri alma ---------- */
  // Tarayıcının geri alması tablo ve satır türü işlemlerini bilmez; her adımın kopyası tutulur.
  const histories = new WeakMap();
  const MAX_STEPS = 100;

  function pathOf(body, node, offset) {
    const path = [offset];
    for (let n = node; n !== body; n = n.parentNode) path.unshift([...n.parentNode.childNodes].indexOf(n));
    return path;
  }

  function snapshot(body) {
    const { anchorNode, anchorOffset } = document.getSelection();
    return { copy: body.cloneNode(true), caret: body.contains(anchorNode) ? pathOf(body, anchorNode, anchorOffset) : null };
  }

  function record(body, type) {
    const history = histories.get(body);
    const now = Date.now();
    const typing = /^(insertText|insertSpace|insertCompositionText|deleteContentBackward)$/.test(type);
    if (typing && history.type === type && now - history.time < 1000 && history.at > 0) {
      history.steps[history.at] = snapshot(body);
    } else {
      history.steps.splice(history.at + 1, Infinity, snapshot(body));
      if (history.steps.length > MAX_STEPS) history.steps.shift();
      history.at = history.steps.length - 1;
    }
    // Boşluktan sonra yeni adım başlar; geri alma kelime kelime ilerler.
    history.type = type === 'insertSpace' ? '' : type;
    history.time = now;
    showHistory(body);
  }

  function showHistory(body) {
    const history = body && histories.get(body);
    $('undo').disabled = !history || history.at === 0;
    $('redo').disabled = !history || history.at === history.steps.length - 1;
  }

  function travel(step) {
    const body = activeBody();
    const history = body && histories.get(body);
    if (!history?.steps[history.at + step]) return;
    history.at += step;
    history.type = '';
    const { copy, caret } = history.steps[history.at];
    body.replaceChildren(...copy.cloneNode(true).childNodes);
    lastBlock = null;
    pick(null);
    let node = body;
    if (caret) for (const i of caret.slice(0, -1)) node = node?.childNodes[i];
    if (caret && node && node !== body) setCaret(node, caret.at(-1));
    else setCaret(body.querySelector(':scope > div:not([contenteditable="false"])') || body, 0);
    save(body);
    showHistory(body);
  }

  /* ---------- Seçim ---------- */
  // Tarayıcı seçim değişikliğini gecikmeli bildirir; işlemden önce güncel seçim alınır.
  function syncSaved() {
    const selection = document.getSelection();
    const found = elementOf(selection.anchorNode)?.closest(BLOCK);
    if (!found) return;
    lastBlock = found;
    saved = selection.getRangeAt(0).cloneRange();
  }

  const isReady = () => Boolean(saved?.startContainer.isConnected);
  const savedIn = (selector) => (isReady() ? elementOf(saved.startContainer).closest(selector) : null);

  // En çok görünen sayfa: imleç hiçbir yerde değilken eklenenler oraya gider.
  function currentBody() {
    const middle = window.innerHeight / 2;
    const all = [...sheets.children];
    const sheet = all.find((s) => s.getBoundingClientRect().bottom >= middle) || all.at(-1);
    return sheet?.querySelector('.sheet-body');
  }
  const activeBody = () => savedIn('.sheet-body') || currentBody();

  const hostOf = (el) => el.closest('td, th, figcaption') || el.closest('.sheet-body');

  function setCaret(node, offset = 0) {
    hostOf(elementOf(node)).focus({ preventScroll: true });
    document.getSelection().collapse(node, Math.min(offset, node.length ?? node.childNodes.length));
    syncSaved();
    showState();
  }

  // Menüye tıklanınca sayfadan çıkan seçimi geri getirir.
  function restore() {
    syncSaved();
    if (!isReady()) return false;
    const selection = document.getSelection();
    if (!elementOf(selection.anchorNode)?.closest('.sheet-body') || !document.activeElement?.isContentEditable) {
      const range = saved;
      hostOf(elementOf(range.startContainer)).focus({ preventScroll: true });
      selection.removeAllRanges();
      selection.addRange(range);
    }
    return true;
  }

  let pickedAt = null; // nesne seçildiği andaki imleç; imleç gerçekten taşınınca seçim kalkar
  function pick(el) {
    picked?.classList.remove('picked');
    picked = el;
    picked?.classList.add('picked');
    const { anchorNode, anchorOffset } = document.getSelection();
    pickedAt = { anchorNode, anchorOffset };
  }

  // Seçimin geçtiği yazılı öğeler; seçim yoksa imlecin bulunduğu öğe.
  function selectedElements(range) {
    const root = range.commonAncestorContainer;
    const found = [];
    if (!range.collapsed && root.nodeType !== Node.TEXT_NODE) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!range.intersectsNode(node)) continue;
        const from = node === range.startContainer ? range.startOffset : 0;
        const to = node === range.endContainer ? range.endOffset : node.length;
        if (node.data.slice(from, to).trim()) found.push(node.parentElement);
      }
    }
    return (found.length ? found : [elementOf(range.startContainer)]).filter((el) => el.closest(LINE));
  }

  function selectedBlocks() {
    if (!isReady()) return [];
    return [...(savedIn('.sheet-body')?.children || [])].filter((el) => saved.intersectsNode(el));
  }

  // Hizalamanın uygulanacağı öğeler: resim, hücre veya satırlar
  function alignTargets() {
    if (picked) return picked.dataset.kind === 'figure' ? [picked] : [];
    const cell = savedIn('td, th');
    return cell ? [cell] : selectedBlocks().filter((el) => !isSolid(el) || el.dataset.kind === 'figure');
  }

  document.addEventListener('selectionchange', () => {
    const selection = document.getSelection();
    const found = elementOf(selection.anchorNode)?.closest?.(BLOCK);
    if (!found) return;
    if (picked && (pickedAt.anchorNode !== selection.anchorNode || pickedAt.anchorOffset !== selection.anchorOffset)) pick(null);
    syncSaved();
    showState();
  });

  /* ---------- Şeridin durumu ---------- */
  // value listede yoksa veya seçim karışıksa gizli seçenek gösterilir.
  function setSelect(select, value, label) {
    select.value = value;
    if (select.selectedIndex >= 0 && value !== 'other') return;
    select.querySelector('[value="other"]').textContent = label;
    select.value = 'other';
  }

  const press = (id, on) => $(id).setAttribute('aria-pressed', Boolean(on));

  function showMarker(color) {
    $('fmtMark').style.setProperty('--marker-color', color);
    $('fmtMarkColor').value = color;
  }

  function showTab(name) {
    for (const tab of view.querySelectorAll('[data-tab]')) tab.setAttribute('aria-selected', tab.dataset.tab === name);
    for (const panel of bar.querySelectorAll('[data-panel]')) panel.hidden = panel.dataset.panel !== name;
  }

  // Tablo ve Resim sekmeleri yalnızca ilgili öğe seçiliyken görünür.
  function showContext() {
    const table = savedIn('td, th')?.closest(BLOCK);
    const figure = picked?.dataset.kind === 'figure' ? picked : savedIn('figcaption')?.closest(BLOCK);
    for (const [name, el] of [['tablo', !picked && table], ['resim', figure]]) {
      const tab = view.querySelector(`[data-tab="${name}"]`);
      tab.hidden = !el;
      if (!el && tab.getAttribute('aria-selected') === 'true') showTab('giris');
    }
    if (table) {
      press('tblHeader', table.querySelector('th'));
      press('tblFull', table.dataset.full !== undefined);
      press('tblBorder', table.dataset.plain === undefined);
    }
    for (const btn of bar.querySelectorAll('[data-width]')) btn.setAttribute('aria-pressed', figure?.dataset.width === btn.dataset.width);
  }

  // Şerit, seçili yazının biçimini gösterir.
  function showState() {
    if (!isReady()) return;
    bar.disabled = false;
    showContext();
    showHistory(activeBody());
    const styles = selectedElements(saved).map((el) => {
      const line = el.closest(LINE);
      const run = styleAt(el);
      const normal = normalSize(line);
      return {
        bold: run.bold ?? isStrong(line),
        italic: run.italic,
        underline: run.underline,
        strike: run.strike,
        rise: run.rise,
        mark: run.mark || '',
        color: run.color || INK,
        size: run.size || normal,
        font: run.font || '',
        normal,
        plain: !run.size,
      };
    });
    const top = selectedBlocks();
    const kinds = new Set(top.map((el) => el.dataset.kind));
    $('fmtKind').disabled = top.every(isSolid);
    setSelect($('fmtKind'), kinds.size === 1 && !$('fmtKind').disabled ? [...kinds][0] : 'other', kinds.size > 1 ? 'Karışık' : 'Nesne');
    press('fmtBullet', kinds.size === 1 && kinds.has('bullet'));
    press('fmtNumber', kinds.size === 1 && kinds.has('number'));
    const align = alignTargets()[0]?.dataset.align || 'left';
    for (const btn of bar.querySelectorAll('[data-set-align]')) btn.setAttribute('aria-pressed', btn.dataset.setAlign === align);
    if (!styles.length) return;
    const first = styles[0];
    const same = (key) => styles.every((s) => s[key] === first[key]);
    press('fmtBold', styles.every((s) => s.bold));
    press('fmtItalic', styles.every((s) => s.italic));
    press('fmtUnderline', styles.every((s) => s.underline));
    press('fmtStrike', styles.every((s) => s.strike));
    press('fmtSup', styles.every((s) => s.rise === 'super'));
    press('fmtSub', styles.every((s) => s.rise === 'sub'));
    press('fmtMark', styles.every((s) => s.mark));
    showMarker(first.mark && same('mark') ? first.mark : marker);
    currentSize = first.size;
    $('fmtSize').options[0].textContent = same('normal') ? `${String(first.normal).replace('.', ',')} (normal)` : 'Normal';
    if (!same('size')) setSelect($('fmtSize'), 'other', 'Karışık');
    else setSelect($('fmtSize'), styles.some((s) => s.plain) ? '' : String(first.size), String(first.size));
    setSelect($('fmtFont'), same('font') ? first.font : 'other', 'Karışık');
    const color = same('color') ? first.color : '';
    for (const btn of bar.querySelectorAll('[data-color]')) {
      btn.setAttribute('aria-pressed', btn.dataset.color === color);
    }
    $('fmtColor').value = color || INK;
  }

  /* ---------- Yazı biçimi ---------- */
  // Seçim yoksa imlecin içinde bulunduğu kelimeyi seçer.
  function selectWord(selection) {
    const { anchorNode: node, anchorOffset: at } = selection;
    if (!selection.isCollapsed || node?.nodeType !== Node.TEXT_NODE) return;
    const start = node.data.slice(0, at).search(/[\p{L}\p{N}]+$/u);
    const rest = node.data.slice(at).match(/^[\p{L}\p{N}]+/u);
    if (start >= 0 && rest) selection.setBaseAndExtent(node, start, node, at + rest[0].length);
  }

  function apply(command, value) {
    if (!restore()) return;
    const selection = document.getSelection();
    selectWord(selection);
    document.execCommand('styleWithCSS', false, true);
    document.execCommand(command, false, value);
    syncSaved();
    showState();
    // Seçim yokken biçim, yazılacak ilk harfte geçerli olur; düğme bunu şimdiden gösterir.
    if (selection.isCollapsed) {
      if (TOGGLES[command]) press(TOGGLES[command], document.queryCommandState(command));
      if (command === 'fontSize') setSelect($('fmtSize'), wantedSize, wantedSize);
      if (command === 'fontName') $('fmtFont').value = Fonts.idOf(value);
    }
  }

  function applySize(size) {
    wantedSize = size;
    apply('fontSize', 7);
  }

  function stepSize(step) {
    const sizes = [...$('fmtSize').options].map((o) => Number(o.value)).filter(Boolean);
    const next = step > 0 ? sizes.find((s) => s > currentSize) : sizes.findLast((s) => s < currentSize);
    if (next) applySize(String(next));
    currentSize = next || currentSize;
  }

  function insertText(text) {
    if (!restore()) startWriting(currentBody());
    document.execCommand('insertText', false, text);
  }

  /* ---------- Satırlar ---------- */
  function changeLines(lines, change) {
    if (!lines.length) return;
    const body = lines[0].closest('.sheet-body');
    if (!picked) restore();
    lines.forEach(change);
    commit(body, 'lines');
    showState();
  }

  const textLines = () => selectedBlocks().filter((el) => !isSolid(el));

  // Seçimin geçtiği satırların türünü değiştirir (tablo ve resimler hariç).
  function setKind(kind) {
    syncSaved();
    changeLines(textLines(), (el) => { el.dataset.kind = kind; });
  }

  function toggleList(kind) {
    syncSaved();
    setKind(textLines().every((el) => el.dataset.kind === kind) ? 'text' : kind);
  }

  function setAlign(align) {
    const title = document.activeElement;
    if (title.matches('.sheet-title')) {
      const page = pageOf.get(title);
      page.titleAlign = align === 'justify' ? 'left' : align;
      title.dataset.align = page.titleAlign;
      onChange(page);
      return;
    }
    syncSaved();
    changeLines(alignTargets(), (el) => {
      if (align === 'left') delete el.dataset.align;
      else el.dataset.align = align;
    });
  }

  function shiftIndent(step) {
    syncSaved();
    changeLines(textLines(), (el) => {
      const indent = Math.min(8, Math.max(0, Number(el.dataset.indent || 0) + step));
      if (indent) el.dataset.indent = indent;
      else delete el.dataset.indent;
    });
  }

  /* ---------- Ekleme ---------- */
  function insertBlock(el) {
    syncSaved();
    if (picked) lastBlock = picked;
    const at = lastBlock?.isConnected ? lastBlock : null;
    const body = at?.parentElement || currentBody();
    const spot = at || body.lastElementChild;
    if (spot && spot.dataset.kind === 'text' && !isSolid(spot) && !spot.textContent.trim()) spot.replaceWith(el);
    else if (spot) spot.after(el);
    else body.append(el);
    // Eklenenden sonra yazmaya devam edilebilsin.
    const next = el.nextElementSibling;
    if (isSolid(el) && (!next || isSolid(next))) el.after(block('text', ''));
    return body;
  }

  function addNote() {
    const note = block('note', '', { gap: true });
    const body = insertBlock(note);
    if (note.nextElementSibling) note.nextElementSibling.dataset.gap = '';
    setCaret(note);
    commit(body, 'note');
    note.scrollIntoView({ block: 'center' });
  }

  function addMark(kind) {
    const el = markBlock(kind);
    const body = insertBlock(el);
    setCaret(el.nextElementSibling);
    commit(body, kind);
    el.scrollIntoView({ block: 'nearest' });
  }

  function addTable(rows, cols) {
    const el = tableBlock({ rows: Array.from({ length: rows }, () => Array(cols).fill('')), header: false, full: true, gap: true });
    const body = insertBlock(el);
    setCaret(el.querySelector('td'));
    commit(body, 'table');
    showTab('tablo');
    el.scrollIntoView({ block: 'nearest' });
  }

  async function addImage(file) {
    const body = activeBody();
    try {
      const canvas = await Img.render({ blob: await Img.importFile(file), rotation: 0, crop: null }, 1400);
      if (!body?.isConnected) return;
      const page = pageOf.get(body);
      page.figures = [...(page.figures || []), { src: canvas.toDataURL('image/jpeg', 0.88), w: canvas.width, h: canvas.height, added: true }];
      const el = figureBlock({ text: '', index: page.figures.length, width: 50, gap: true }, page.figures);
      insertBlock(el);
      setCaret(el.nextElementSibling);
      pick(el);
      commit(body, 'image');
      showState();
      showTab('resim');
      el.scrollIntoView({ block: 'nearest' });
    } catch (err) {
      console.error(err);
      $('imageError').showPopover();
    }
  }

  function removeBlock(el) {
    const body = el.parentElement;
    let next = el.nextElementSibling || el.previousElementSibling;
    if (!next || isSolid(next)) {
      next = block('text', '');
      el.after(next);
    }
    pick(null);
    el.remove();
    setCaret(next);
    commit(body, 'remove');
  }

  /* ---------- Tablo ---------- */
  // Tablo okunur, değiştirilir ve yeniden çizilir; imleç at(satır, sütun) hücresine konur.
  function editTable(change) {
    syncSaved();
    const cell = savedIn('td, th');
    if (!cell) return;
    const old = cell.closest(BLOCK);
    const at = { row: cell.parentElement.rowIndex, col: cell.cellIndex };
    const table = readTable(old);
    change(table, at);
    if (!table.rows.length || !table.rows[0].length) {
      removeBlock(old);
      return;
    }
    if (table.widths?.length !== table.rows[0].length) delete table.widths;
    const body = old.parentElement;
    const el = tableBlock({ ...table, gap: old.dataset.gap !== undefined }, pageOf.get(body).figures);
    old.replaceWith(el);
    const row = el.querySelector('table').rows[Math.min(at.row, table.rows.length - 1)];
    setCaret(row.cells[Math.min(at.col, row.cells.length - 1)]);
    commit(body, 'table');
    showState();
  }

  const TABLE = {
    rowAbove(t, at) { t.rows.splice(at.row, 0, t.rows[0].map(() => '')); },
    rowBelow(t, at) { at.row += 1; t.rows.splice(at.row, 0, t.rows[0].map(() => '')); },
    colLeft(t, at) { t.rows.forEach((row) => row.splice(at.col, 0, '')); },
    colRight(t, at) { at.col += 1; t.rows.forEach((row) => row.splice(at.col, 0, '')); },
    rowDelete(t, at) {
      t.rows.splice(at.row, 1);
      if (at.row === 0) t.header = false;
    },
    colDelete(t, at) { t.rows.forEach((row) => row.splice(at.col, 1)); },
    header(t) { t.header = !t.header; },
    full(t) { t.full = !t.full; },
    plain(t) { t.plain = !t.plain; },
    remove(t) { t.rows = []; },
  };

  function nextCell(cell, step) {
    const cells = [...cell.closest('table').querySelectorAll('td, th')];
    const next = cells[cells.indexOf(cell) + step];
    if (next) {
      next.focus();
      document.getSelection().selectAllChildren(next);
    } else if (step > 0) {
      editTable((t, at) => { TABLE.rowBelow(t, at); at.col = 0; });
    }
  }

  /* ---------- Sayfa ---------- */
  function onKey(e) {
    const body = e.currentTarget;
    const cell = e.target.closest('td, th, figcaption');
    const key = e.key.toLowerCase();
    const handled = (run) => { e.preventDefault(); run(); };
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      if (key === 'z') handled(() => travel(e.shiftKey ? 1 : -1));
      if (key === 'y') handled(() => travel(1));
      return;
    }
    if (e.isComposing) return;
    if (picked && !cell && (key === 'delete' || key === 'backspace')) {
      handled(() => removeBlock(picked));
    } else if (key === 'tab' && !e.altKey) {
      if (cell?.matches('td, th')) handled(() => nextCell(cell, e.shiftKey ? -1 : 1));
      else if (!cell) handled(() => shiftIndent(e.shiftKey ? -1 : 1));
    } else if (key === 'enter' && cell?.matches('td, th') && (e.shiftKey || cell.closest('[data-plain]'))) {
      // Kenarlıksız bölümde Enter, tabloda Shift+Enter hücre içinde alt satıra geçer.
      handled(() => document.execCommand('insertLineBreak'));
    } else if (key === 'enter' && cell) {
      // Enter alttaki hücreye geçer.
      handled(() => cell.closest('tr')?.nextElementSibling?.cells[cell.cellIndex]?.focus());
    } else if (key === 'enter' && e.target === body) {
      // Boş maddede Enter listeyi bitirir.
      const line = lineAtCaret();
      if (line && line.dataset.kind !== 'text' && !line.textContent.trim()) handled(() => setKind('text'));
    }
  }

  function onPaste(e) {
    e.preventDefault();
    e.stopPropagation();
    const image = [...e.clipboardData.files].find((f) => f.type.startsWith('image/'));
    const text = e.clipboardData.getData('text/plain');
    const inside = e.target.closest?.('td, th, figcaption');
    if (text) document.execCommand('insertText', false, inside ? text.replace(/\s*\n\s*/g, ' ').trim() : text);
    else if (image) addImage(image);
  }

  function createSheet(page, side) {
    const sheet = document.createElement('article');
    sheet.className = 'sheet';
    sheet.dataset.side = side;
    const title = document.createElement('input');
    title.className = 'sheet-title';
    title.maxLength = 120;
    title.placeholder = 'Başlık';
    title.setAttribute('aria-label', 'Başlık');
    title.value = page.title;
    title.dataset.align = page.titleAlign || 'left';
    pageOf.set(title, page);
    const body = document.createElement('div');
    body.className = 'sheet-body';
    body.contentEditable = 'true';
    body.setAttribute('role', 'textbox');
    body.setAttribute('aria-multiline', 'true');
    body.setAttribute('aria-label', 'Sayfa yazısı');
    body.append(...toBlocks(page));
    renumber(body);
    pageOf.set(body, page);
    histories.set(body, { steps: [{ copy: body.cloneNode(true), caret: null }], at: 0, type: '', time: 0 });

    title.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      startWriting(body);
    });
    title.addEventListener('input', () => { page.title = title.value; onChange(page); });
    body.addEventListener('input', (e) => changed(body, e.inputType === 'insertText' && e.data === ' ' ? 'insertSpace' : e.inputType));
    body.addEventListener('beforeinput', (e) => {
      if (e.inputType !== 'historyUndo' && e.inputType !== 'historyRedo') return;
      e.preventDefault();
      travel(e.inputType === 'historyUndo' ? -1 : 1);
    });
    body.addEventListener('keydown', onKey);
    body.addEventListener('paste', onPaste);
    body.addEventListener('click', (e) => {
      const el = e.target.closest(BLOCK);
      if (!el || !isSolid(el) || el.dataset.kind === 'table' || e.target.closest('figcaption')) return;
      body.focus({ preventScroll: true });
      pick(el);
      lastBlock = el;
      showState();
      if (el.dataset.kind === 'figure') showTab('resim');
    });
    sheet.append(title, body);
    return sheet;
  }

  function startWriting(body) {
    setCaret(body.querySelector(':scope > div:not([contenteditable="false"])') || body.firstElementChild);
  }

  function close() {
    if (view.hidden) return;
    view.hidden = true;
    document.body.classList.remove('viewing');
    sheets.replaceChildren();
    lastBlock = null;
    saved = null;
    picked = null;
    onClose();
  }

  // focusPage verilirse o sayfadan başlar.
  function open(pages, handlers, focusPage) {
    onChange = handlers.onChange;
    onClose = handlers.onClose;
    Fonts.show('');
    lastBlock = null;
    saved = null;
    picked = null;
    bar.disabled = true;
    sheets.replaceChildren(...pages.map((page) => createSheet(page, handlers.sideOf(page))));
    view.hidden = false;
    document.body.classList.add('viewing');
    showTab('giris');
    countWords();
    window.scrollTo(0, 0);
    const index = Math.max(0, pages.indexOf(focusPage));
    if (index > 0) sheets.children[index].scrollIntoView();
    const body = sheets.children[index]?.querySelector('.sheet-body');
    if (!body) return;
    if (focusPage && !focusPage.title && !focusPage.text) {
      startWriting(body);
      return;
    }
    // Şerit, sayfaya tıklanmadan da kullanılabilsin.
    const first = body.querySelector(':scope > div:not([contenteditable="false"])');
    saved = document.createRange();
    saved.setStart(first, 0);
    showState();
    $('viewClose').focus({ preventScroll: true });
  }

  /* ---------- Şerit ---------- */
  const onClick = (id, run) => $(id).addEventListener('click', run);

  // Düğmeye basınca imleç sayfadan çıkmasın.
  view.addEventListener('mousedown', (e) => {
    if (e.target.closest('.view-bar button, [popover] button')) e.preventDefault();
  });
  for (const tab of view.querySelectorAll('[data-tab]')) tab.addEventListener('click', () => showTab(tab.dataset.tab));

  onClick('undo', () => travel(-1));
  onClick('redo', () => travel(1));
  for (const [command, id] of Object.entries(TOGGLES)) onClick(id, () => apply(command));
  onClick('fmtMark', () => apply('hiliteColor', $('fmtMark').getAttribute('aria-pressed') === 'true' ? 'transparent' : marker));
  $('fmtMarkColor').addEventListener('change', () => {
    marker = $('fmtMarkColor').value;
    apply('hiliteColor', marker);
  });
  $('fmtSize').addEventListener('change', () => applySize($('fmtSize').value));
  onClick('sizeUp', () => stepSize(1));
  onClick('sizeDown', () => stepSize(-1));
  $('fmtFont').addEventListener('change', () => {
    const id = $('fmtFont').value;
    Fonts.show(id);
    apply('fontName', Fonts.css(id));
  });
  $('fmtColor').addEventListener('change', () => apply('foreColor', $('fmtColor').value));
  for (const btn of bar.querySelectorAll('[data-color]')) {
    btn.style.setProperty('--swatch', btn.dataset.color);
    btn.addEventListener('click', () => apply('foreColor', btn.dataset.color));
  }
  onClick('fmtClear', () => apply('removeFormat'));

  $('fmtKind').addEventListener('change', () => setKind($('fmtKind').value));
  onClick('fmtBullet', () => toggleList('bullet'));
  onClick('fmtNumber', () => toggleList('number'));
  onClick('indentMore', () => shiftIndent(1));
  onClick('indentLess', () => shiftIndent(-1));
  for (const btn of bar.querySelectorAll('[data-set-align]')) btn.addEventListener('click', () => setAlign(btn.dataset.setAlign));

  // Açılan kutuyu düğmenin altına yerleştirir.
  function openPopover(pop, button) {
    pop.togglePopover();
    if (!pop.matches(':popover-open')) return;
    const at = button.getBoundingClientRect();
    pop.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - pop.offsetWidth - 8))}px`;
    pop.style.top = `${at.bottom + 6}px`;
  }

  const grid = $('tableGrid');
  for (let r = 1; r <= 8; r++) {
    for (let c = 1; c <= 8; c++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.size = `${r},${c}`;
      btn.setAttribute('aria-label', `${r} satır, ${c} sütun`);
      grid.append(btn);
    }
  }
  function showSize(target) {
    const [rows, cols] = (target?.dataset.size || '0,0').split(',').map(Number);
    for (const btn of grid.children) {
      const [r, c] = btn.dataset.size.split(',').map(Number);
      btn.classList.toggle('on', r <= rows && c <= cols);
    }
    $('tableSize').textContent = rows ? `${rows} satır × ${cols} sütun` : 'Boyutu seç';
  }
  grid.addEventListener('pointerover', (e) => showSize(e.target.closest('button')));
  grid.addEventListener('focusin', (e) => showSize(e.target.closest('button')));
  grid.addEventListener('click', (e) => {
    const size = e.target.closest('button')?.dataset.size;
    if (!size) return;
    $('tablePop').hidePopover();
    addTable(...size.split(',').map(Number));
  });
  onClick('insTable', () => { showSize(null); openPopover($('tablePop'), $('insTable')); });

  for (const symbol of '→←↑↓↔⇒⇔≤≥≠≈±×÷√∞∑∫∂Δπαβγθλμσφω°²³½¼•…–—«»€₺©✓✗★') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = symbol;
    btn.addEventListener('click', () => insertText(symbol));
    $('symbolPop').append(btn);
  }
  onClick('insSymbol', () => openPopover($('symbolPop'), $('insSymbol')));
  onClick('insDate', () => insertText(new Date().toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })));
  onClick('insRule', () => addMark('rule'));
  onClick('insBreak', () => addMark('break'));
  onClick('insNote', addNote);
  onClick('viewNote', addNote);
  onClick('insImage', () => { syncSaved(); $('imageInput').click(); });
  $('imageInput').addEventListener('change', () => {
    const [file] = $('imageInput').files;
    $('imageInput').value = '';
    if (file) addImage(file);
  });

  for (const btn of bar.querySelectorAll('[data-table]')) btn.addEventListener('click', () => editTable(TABLE[btn.dataset.table]));
  const activeFigure = () => (picked?.dataset.kind === 'figure' ? picked : savedIn('figcaption')?.closest(BLOCK));
  for (const btn of bar.querySelectorAll('[data-width]')) {
    btn.addEventListener('click', () => {
      const figure = activeFigure();
      if (!figure) return;
      figure.dataset.width = btn.dataset.width;
      figure.querySelector('img').style.width = `${btn.dataset.width}%`;
      commit(figure.parentElement, 'width');
      showState();
    });
  }
  onClick('figDelete', () => { const figure = activeFigure(); if (figure) removeBlock(figure); });

  onClick('viewClose', close);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.querySelector(':popover-open')) close();
  });

  return { open, close };
})();
