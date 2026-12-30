'use strict';
// Sayfa yazısının sade biçimi. Okuyucu, sayfa görünümü ve PDF aynı kuralları kullanır:
//   # başlık    - madde    #. numaralı    > not    | hücre | hücre |
//   ![açıklama](şekil no 50% orta)    --- (çizgi)    [sayfa sonu]
// Satır ve hücre başı: [hiza=orta|sağ|iki] [girinti=1-8]
// Tablonun ilk hücresi: [tablo=tam] tam genişlik, [tablo=yan] kenarlıksız, [tablo=yan:60:40] sütun yüzdeleri
// Hücre içinde satır sonu [/], hücredeki resim ![](şekil no)
const Format = (() => {
  const KINDS = { '#': 'heading', '-': 'bullet', '•': 'bullet', '>': 'note', '#.': 'number' };
  const MARKS = { heading: '# ', bullet: '- ', note: '> ', number: '#. ', text: '' };
  const ALIGNS = { orta: 'center', sağ: 'right', iki: 'justify' };
  const alignName = (align) => Object.keys(ALIGNS).find((name) => ALIGNS[name] === align);
  const BREAK = '[sayfa sonu]';
  const oneLine = (s) => String(s ?? '').replace(/\s*\n\s*/g, ' ').trim();

  const NEWLINE = '[/]'; // hücre içinde satır sonu

  // Satır başındaki özellikleri yazıdan ayırır: { text, align, indent, full, plain, widths }
  const ATTR = /^\[(?:hiza=(orta|sağ|iki)|girinti=([1-8])|tablo=(tam|yan)((?::\d{1,3})*))\]/;
  function lineAttrs(text) {
    const out = { text };
    for (let m; (m = out.text.match(ATTR));) {
      if (m[1]) out.align = ALIGNS[m[1]];
      if (m[2]) out.indent = Number(m[2]);
      if (m[3] === 'tam') out.full = true;
      if (m[3] === 'yan') out.plain = true;
      if (m[4]) out.widths = m[4].slice(1).split(':').map(Number);
      out.text = out.text.slice(m[0].length);
    }
    return out;
  }
  const prefix = ({ align, indent }) => (alignName(align) ? `[hiza=${alignName(align)}]` : '')
    + (Number(indent) ? `[girinti=${indent}]` : '');

  // Numaralı listenin sıradaki numarasını verir; girintili düzeyler ayrı sayılır (1. a. 1. …).
  // peek: numara gösterilir ama sayılmaz (yazısız satır).
  function numberer() {
    const counts = [];
    return (kind, indent = 0, peek = false) => {
      if (kind !== 'number') {
        counts.length = Math.min(counts.length, indent);
        return '';
      }
      counts.length = Math.min(counts.length, indent + 1);
      const n = (counts[indent] || 0) + 1;
      if (!peek) counts[indent] = n;
      return `${indent % 2 ? String.fromCharCode(97 + ((n - 1) % 26)) : n}.`;
    };
  }

  function splitRow(line) {
    return line.trim().slice(1, -1).replace(/\\\|/g, '\u0001').split('|')
      .map((cell) => cell.replace(/\u0001/g, '|').trim());
  }
  const joinRow = (cells) => `| ${cells.map((c) => oneLine(c).replace(/\|/g, '\\|')).join(' | ')} |`;

  function finishTable(item) {
    const isRule = (row) => row.every((cell) => /^:?-{2,}:?$/.test(cell));
    item.header = item.rows.length > 1 && isRule(item.rows[1]);
    if (item.header) item.rows.splice(1, 1);
    const cols = Math.max(...item.rows.map((r) => r.length));
    for (const row of item.rows) while (row.length < cols) row.push('');
    const first = lineAttrs(item.rows[0][0]);
    item.full = first.full;
    item.plain = first.plain;
    if (first.widths?.length === cols && first.widths.every(Boolean)) item.widths = first.widths;
    item.rows[0][0] = prefix(first) + first.text;
  }

  // gap: öncesindeki boş satır sayısı
  function parse(text) {
    const items = [];
    let gap = 0;
    for (const line of text.split('\n')) {
      if (!line.trim()) { if (items.length) gap += 1; continue; }
      const last = items.at(-1);
      const figure = line.match(/^\s*!\[(.*)\]\((\d+)(?:\s+(\d{1,3})%)?(?:\s+(orta|sağ))?\)\s*$/);
      if (/^\s*\|.*\|\s*$/.test(line)) {
        if (last?.kind === 'table' && !gap) last.rows.push(splitRow(line));
        else items.push({ kind: 'table', rows: [splitRow(line)], gap });
      } else if (figure) {
        const [, caption, index, width, align] = figure;
        items.push({ kind: 'figure', text: caption, index: Number(index), width: Number(width) || undefined, align: ALIGNS[align], gap });
      } else if (/^\s*-{3,}\s*$/.test(line)) {
        items.push({ kind: 'rule', text: '', gap });
      } else if (line.trim() === BREAK) {
        items.push({ kind: 'break', text: '', gap });
      } else {
        const [, mark, body] = line.match(/^\s*(?:(#\.|[#\-•>])\s+)?(.*)$/);
        items.push({ kind: KINDS[mark] || 'text', ...lineAttrs(body), gap });
      }
      gap = 0;
    }
    items.filter((i) => i.kind === 'table').forEach(finishTable);
    return items;
  }

  function serialize(items) {
    let out = '';
    let lastKind = '';
    for (const item of items) {
      let part;
      let gap = Number(item.gap || 0);
      if (item.kind === 'table') {
        const rows = item.rows.map((row) => [...row]);
        const widths = item.widths ? `:${item.widths.join(':')}` : '';
        if (item.plain) rows[0][0] = `[tablo=yan${item.full ? '' : widths}]${rows[0][0]}`;
        if (item.full) rows[0][0] = `[tablo=tam${widths}]${rows[0][0]}`;
        const lines = rows.map(joinRow);
        if (item.header) lines.splice(1, 0, joinRow(rows[0].map(() => '---')));
        part = lines.join('\n');
        if (lastKind === 'table') gap = Math.max(1, gap); // art arda iki tablo birleşmesin
      } else if (item.kind === 'figure') {
        const width = item.width ? ` ${item.width}%` : '';
        const align = alignName(item.align) ? ` ${alignName(item.align)}` : '';
        part = `![${oneLine(item.text)}](${item.index}${width}${align})`;
      } else if (item.kind === 'rule') {
        part = '---';
      } else if (item.kind === 'break') {
        part = BREAK;
      } else {
        if (!item.text.trim()) continue;
        part = MARKS[item.kind] + prefix(item) + (item.kind === 'text' ? item.text.trim() : oneLine(item.text));
      }
      if (out) out += '\n'.repeat(1 + gap);
      out += part;
      lastKind = item.kind;
    }
    return out;
  }

  // Satır içi biçimler: [kalın] [ince] [italik] [altçizgi] [üstçizgi] [üst] [alt] [vurgu] [vurgu=#b9f6ca]
  // [renk=#c0392b] [boyut=16] [yazı=times] … [/renk]
  const MARK = '#ffe96b'; // renksiz [vurgu]
  const TAG = /\[(\/?)(kalın|ince|italik|altçizgi|üstçizgi|üst|alt|vurgu|renk|boyut|yazı)(?:=(#[0-9a-f]{6}|\d{1,2}|[a-z]+))?\]/g;

  // Metni aynı biçimdeki parçalara ayırır: { text, bold, italic, underline, strike, rise, mark, color, size, font }
  function runs(text) {
    const out = [];
    const open = [];
    let from = 0;
    const push = (part) => {
      if (!part) return;
      const run = { text: part };
      for (const { name, value } of open) {
        if (name === 'kalın') run.bold = true;
        if (name === 'ince') run.bold = false;
        if (name === 'italik') run.italic = true;
        if (name === 'altçizgi') run.underline = true;
        if (name === 'üstçizgi') run.strike = true;
        if (name === 'üst') run.rise = 'super';
        if (name === 'alt') run.rise = 'sub';
        if (name === 'vurgu') run.mark = value?.startsWith('#') ? value : MARK;
        if (name === 'renk' && value) run.color = value;
        if (name === 'boyut' && Number(value)) run.size = Number(value);
        if (name === 'yazı' && Fonts.IDS.includes(value)) run.font = value;
      }
      out.push(run);
    };
    for (const m of text.matchAll(TAG)) {
      push(text.slice(from, m.index));
      from = m.index + m[0].length;
      if (!m[1]) open.push({ name: m[2], value: m[3] });
      else {
        const at = open.findLastIndex((tag) => tag.name === m[2]);
        if (at >= 0) open.splice(at, 1);
      }
    }
    push(text.slice(from));
    return out;
  }

  function markup(list) {
    const tagsOf = (run) => [
      run.bold === true && ['kalın', ''],
      run.bold === false && ['ince', ''],
      run.italic && ['italik', ''],
      run.underline && ['altçizgi', ''],
      run.strike && ['üstçizgi', ''],
      run.rise && [run.rise === 'super' ? 'üst' : 'alt', ''],
      run.mark && ['vurgu', run.mark === MARK ? '' : `=${run.mark}`],
      run.color && ['renk', `=${run.color}`],
      run.size && ['boyut', `=${run.size}`],
      run.font && ['yazı', `=${run.font}`],
    ].filter(Boolean);
    const merged = [];
    for (const run of list) {
      const tags = tagsOf(run);
      const key = tags.join();
      if (merged.at(-1)?.key === key) merged.at(-1).text += run.text;
      else merged.push({ key, tags, text: run.text });
    }
    return merged.map(({ tags, text }) => tags.map(([n, v]) => `[${n}${v}]`).join('')
      + text + tags.map(([n]) => `[/${n}]`).reverse().join('')).join('');
  }

  const plain = (text) => lineAttrs(text).text.replaceAll(NEWLINE, ' ').replace(TAG, '');

  // Hücrenin satırları: { text } veya { image: şekil no }
  const cellLines = (text) => text.split(NEWLINE).map((line) => {
    const image = line.match(/^!\[\]\((\d+)\)$/);
    return image ? { image: Number(image[1]) } : { text: line };
  });

  return { NEWLINE, cellLines, parse, serialize, lineAttrs, prefix, numberer, runs, markup, plain, MARK };
})();
