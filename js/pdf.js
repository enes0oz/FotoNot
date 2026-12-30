'use strict';
const Pdf = (() => {
  const GAP = 8;
  const PT = 0.3528; // 1 punto = 0.3528 mm
  const PIXELS = { 1: 2200, 2: 1700, 4: 1300 };
  const SLANT = 0.21; // eğik yazının yatıklığı
  const RISE = { super: { scale: 0.65, up: 0.36 }, sub: { scale: 0.65, up: -0.14 } }; // üst ve alt simge
  const INDENT = 10; // mm, bir girinti düzeyi

  async function build(pages, { orientation, perPage, content, paper = 'a4', margin = 15, lead = 1.4, numbers = 'yes' }, onProgress = () => {}) {
    await Promise.all([loadScript('vendor/jspdf.umd.min.js'), loadScript('vendor/fonts.js')]);
    // Yazı sayfası fotoğrafından okunan yönü, fotoğraflı sayfa genel ayarı kullanır.
    const sideOf = (page) => ((content === 'text' || page.type === 'note') && page.orientation) || orientation;
    const doc = new window.jspdf.jsPDF({ orientation: sideOf(pages[0]), unit: 'mm', format: paper, compress: true });
    for (const style of ['normal', 'bold']) {
      doc.addFileToVFS(`DejaVu-${style}.ttf`, window.FOTONOT_FONTS[style]);
      doc.addFont(`DejaVu-${style}.ttf`, 'DejaVu', style);
    }
    // Yalnızca kullanılan yazı tipleri eklenir.
    const used = new Set(pages.flatMap((page) => Format.runs(page.text).map((run) => run.font)).filter(Boolean));
    for (const id of used) {
      const files = await Fonts.load(id);
      for (const style of ['normal', 'bold']) {
        doc.addFileToVFS(`FN-${id}-${style}.ttf`, files[style]);
        doc.addFont(`FN-${id}-${style}.ttf`, id, style);
      }
    }

    const edges = [doc.internal.pageSize.getWidth(), doc.internal.pageSize.getHeight()].sort((a, b) => a - b);
    let side;
    let W;
    let H;
    let innerW;
    let innerH;
    // Bundan sonraki sayfaların yönünü belirler.
    function turn(to) {
      side = to;
      [W, H] = to === 'landscape' ? [edges[1], edges[0]] : edges;
      innerW = W - 2 * margin;
      innerH = H - 2 * margin;
    }
    turn(orientation);
    const sizes = []; // sayfaların [genişlik, yükseklik] değerleri
    let emojiRemoved = false;

    const newPage = () => {
      if (sizes.length) doc.addPage(paper, side);
      sizes.push([W, H]);
    };

    // Fontta karşılığı olmayan emojiler bozuk karakter basmasın.
    function clean(text) {
      const src = (text || '').normalize('NFC').replace(/\r/g, '').replace(/\t/g, '    ');
      const out = src.replace(/[\u{10000}-\u{10FFFF}\uFE0F\u200D]/gu, '');
      if (out !== src) emojiRemoved = true;
      return out.trimEnd();
    }
    function font(style, size) {
      doc.setFont('DejaVu', style);
      doc.setFontSize(size);
    }
    function wrap(text, style, size, width) {
      if (!text) return [];
      font(style, size);
      return text.split('\n').flatMap((line) => (line ? doc.splitTextToSize(line, width) : ['']));
    }
    const lineH = (size) => size * PT * lead;
    function drawLines(lines, style, size, x, y, align = 'left') {
      font(style, size);
      doc.setTextColor(25);
      lines.forEach((line, i) => { if (line) doc.text(line, x, y + i * lineH(size) + size * PT, { align }); });
      return y + lines.length * lineH(size);
    }

    function pieceFont(p) {
      doc.setFont(p.font || 'DejaVu', p.bold ? 'bold' : 'normal');
      doc.setFontSize(p.size * (RISE[p.rise]?.scale || 1));
    }
    // Yazı tipinde olmayan işaretler (→, Σ gibi) DejaVu ile basılır.
    function splitMissing(piece) {
      if (!piece.font) return [piece];
      pieceFont(piece);
      const { metadata } = doc.getFont();
      const out = [];
      for (const ch of piece.text) {
        const family = ch.trim() && !metadata.characterToGlyph(ch.codePointAt(0)) ? undefined : piece.font;
        if (out.length && out.at(-1).font === family) out.at(-1).text += ch;
        else out.push({ ...piece, font: family, text: ch });
      }
      return out;
    }
    function widthOf(piece) {
      pieceFont(piece);
      return doc.getTextWidth(piece.text);
    }

    // Biçimli metni boşluklara ve kelimelere ayırır; kelime birden çok biçim içerebilir.
    function toWords(text, bold, size) {
      const words = [];
      for (const run of Format.runs(text)) {
        for (const part of run.text.split(/(\s+)/)) {
          if (!part) continue;
          const space = !part.trim();
          if (space || !words.length || words.at(-1).space) words.push({ space, pieces: [], w: 0 });
          for (const piece of splitMissing({ ...run, text: part, bold: run.bold ?? bold, size: run.size || size })) {
            piece.w = widthOf(piece);
            words.at(-1).pieces.push(piece);
            words.at(-1).w += piece.w;
          }
        }
      }
      return words;
    }

    // Biçimli metni verilen genişlikte satırlara böler.
    function wrapRich(text, bold, size, width) {
      const lines = [];
      let line = [];
      let used = 0;
      const end = (last = false) => {
        while (line.length && !line.at(-1).text.trim()) line.pop();
        if (line.length) lines.push({ last, pieces: line, size: Math.max(...line.map((p) => p.size)) });
        line = [];
        used = 0;
      };
      const put = (piece) => { line.push(piece); used += piece.w; };
      for (const word of toWords(text, bold, size)) {
        if (used + word.w <= width) {
          if (!word.space || line.length) word.pieces.forEach(put);
        } else if (word.space) {
          end();
        } else {
          end();
          if (word.w <= width) word.pieces.forEach(put);
          else {
            // Satıra sığmayan kelime harf harf bölünür.
            for (const piece of word.pieces) {
              let part = { ...piece, text: '', w: 0 };
              for (const ch of piece.text) {
                const longer = { ...piece, text: part.text + ch };
                longer.w = widthOf(longer);
                if (used + longer.w > width && (part.text || used)) {
                  if (part.text) put(part);
                  end();
                  part = { ...piece, text: ch };
                  part.w = widthOf(part);
                } else part = longer;
              }
              put(part);
            }
          }
        }
      }
      end(true);
      return lines;
    }
    const heightOf = (lines) => lines.reduce((sum, line) => sum + (line.h || lineH(line.size)), 0);

    // Hücre: birden çok satır ve resim içerebilir.
    function wrapCell(text, bold, size, width, figures) {
      return Format.cellLines(text).flatMap((line) => {
        const figure = figures?.[line.image - 1];
        if (figure) {
          const k = Math.min(width / figure.w, (innerH * 0.4) / figure.h, 25.4 / 150);
          return [{ pieces: [], size, figure, w: figure.w * k, h: figure.h * k + 1 }];
        }
        const lines = wrapRich(line.text || '', bold, size, width);
        return lines.length ? lines : [{ pieces: [], size }];
      });
    }

    // Satırı verilen genişlikte hizalar: { pieces, shift }
    function alignLine(line, width, align) {
      const free = width - line.pieces.reduce((sum, p) => sum + p.w, 0);
      const spaces = line.pieces.filter((p) => !p.text.trim()).length;
      if (free <= 0 || !align) return { pieces: line.pieces, shift: 0 };
      if (align !== 'justify') return { pieces: line.pieces, shift: align === 'center' ? free / 2 : free };
      if (line.last || !spaces) return { pieces: line.pieces, shift: 0 };
      return { pieces: line.pieces.map((p) => (p.text.trim() ? p : { ...p, w: p.w + free / spaces })), shift: 0 };
    }

    function drawRich(lines, x, y, width = 0, align = '') {
      for (const line of lines) {
        if (line.figure) {
          doc.addImage(line.figure.src, 'JPEG', x + (width - line.w) * ({ center: 0.5, right: 1 }[align] || 0), y, line.w, line.h - 1);
          y += line.h;
          continue;
        }
        const base = y + line.size * PT;
        const { pieces, shift } = alignLine(line, width, align);
        let at = x + shift;
        for (const p of pieces) {
          if (p.mark) {
            doc.setFillColor(p.mark);
            doc.rect(at, base - p.size * PT * 0.95, p.w, p.size * PT * 1.22, 'F');
          }
          at += p.w;
        }
        at = x + shift;
        for (const p of pieces) {
          pieceFont(p);
          doc.setTextColor(p.color || '#191919');
          const rise = (RISE[p.rise]?.up || 0) * p.size * PT;
          if (p.italic && p.text.trim()) {
            // Matris sayfanın sol alt köşesine göre yatırır; kayan miktar baştan geri alınır.
            doc.text(p.text, at - SLANT * (H - base + rise), base - rise, { angle: doc.Matrix(1, 0, SLANT, 1, 0, 0) });
          } else if (p.text.trim()) doc.text(p.text, at, base - rise);
          const rule = (dy) => {
            doc.setDrawColor(p.color || '#191919');
            doc.setLineWidth(p.size * PT * (p.bold ? 0.09 : 0.06));
            doc.line(at, base + dy * p.size * PT, at + p.w, base + dy * p.size * PT);
          };
          if (p.underline) rule(0.14);
          if (p.strike) rule(-0.27);
          at += p.w;
        }
        y += lineH(line.size);
      }
      return y;
    }

    // Yazıyı sayfaya sırayla dizilecek parçalara çevirir: satır, tablo satırı veya şekil.
    function toUnits(text, figures) {
      const units = [];
      const next = Format.numberer();
      for (const item of Format.parse(text)) {
        const gap = Number(item.gap) * lineH(11);
        if (item.kind === 'table') units.push(...tableUnits(item, figures, gap));
        else if (item.kind === 'figure') units.push(...figureUnits(item, figures, gap));
        else if (item.kind === 'break') units.push({ pageBreak: true });
        else if (item.kind === 'rule') {
          units.push({
            h: 4,
            before: gap,
            keep: 0,
            draw(y) {
              doc.setDrawColor(130);
              doc.setLineWidth(0.3);
              doc.line(margin, y + 2, W - margin, y + 2);
            },
          });
        } else units.push(...lineUnits({ ...item, no: next(item.kind, item.indent) }, gap));
      }
      return units;
    }

    function lineUnits({ kind, text, align, indent: level = 0, no }, gap) {
      const heading = kind === 'heading';
      const note = kind === 'note';
      const size = heading ? 12.5 : 11;
      const left = margin + level * INDENT;
      const indent = { bullet: 6, number: 8, note: 4 }[kind] || 0;
      const width = innerW - level * INDENT - indent - (note ? 3 : 0);
      return wrapRich(text, heading, size, width).map((line, i) => ({
        h: lineH(line.size),
        before: i === 0 ? gap + (heading ? 2 : 0) : 0,
        keep: heading ? 2 * lineH(11) : 0, // başlık sayfa sonunda tek başına kalmasın
        draw(y) {
          if (note) {
            doc.setFillColor(255, 243, 196);
            doc.rect(left, y - 0.4, innerW - level * INDENT, lineH(line.size) + 0.1, 'F');
            doc.setFillColor(224, 177, 0);
            doc.rect(left, y - 0.4, 1.1, lineH(line.size) + 0.1, 'F');
          }
          const label = kind === 'bullet' ? '•' : no;
          if (label && i === 0) drawLines([label], 'normal', size, left + (kind === 'bullet' ? 1.5 : 0.5), y + (line.size - size) * PT);
          drawRich([line], left + indent, y, width, align);
        },
      }));
    }

    // Sütunlara içeriğine göre yer verir; sığmazsa en uzun kelimeyi bölmeden daraltır.
    function columnWidths(rows, header, full, size, pad, widths) {
      const sum = (a) => a.reduce((x, y) => x + y, 0);
      if (widths) return widths.map((w) => (w * innerW) / sum(widths));
      const cols = rows[0].length;
      const natural = Array(cols).fill(8);
      const least = Array(cols).fill(8);
      rows.forEach((row, r) => {
        row.forEach((cell, c) => {
          for (const line of Format.cellLines(cell.text)) {
            if (line.image) natural[c] = Math.max(natural[c], 60);
            const words = toWords(line.text || '', header && r === 0, size);
            natural[c] = Math.max(natural[c], sum(words.map((word) => word.w)) + 2 * pad + 0.5);
            for (const word of words) least[c] = Math.max(least[c], word.w + 2 * pad + 0.5);
          }
        });
      });
      if (sum(natural) <= innerW) return full ? natural.map((w) => (w * innerW) / sum(natural)) : natural;
      if (sum(least) >= innerW) return least.map((w) => (w * innerW) / sum(least));
      const share = (innerW - sum(least)) / (sum(natural) - sum(least));
      return least.map((w, c) => w + (natural[c] - w) * share);
    }

    function tableUnits({ rows: source, header, full, plain, widths: shares }, figures, gap) {
      const rows = source.map((row) => row.map(Format.lineAttrs));
      const size = plain ? 11 : rows[0].length > 7 ? 7.5 : rows[0].length > 4 ? 9 : 10;
      const pad = 1.6;
      const widths = columnWidths(rows, header, full, size, pad, shares);
      // Çok uzun hücre, sayfaya sığacak parçalara bölünür.
      const split = (lines) => {
        const parts = [[]];
        for (const line of lines) {
          if (parts.at(-1).length && heightOf([...parts.at(-1), line]) > innerH / 2) parts.push([]);
          parts.at(-1).push(line);
        }
        return parts;
      };
      const units = [];
      rows.forEach((row, r) => {
        const head = header && r === 0;
        const cells = row.map((cell, c) => split(wrapCell(cell.text, head, size, widths[c] - 2 * pad, figures)));
        const count = Math.max(...cells.map((parts) => parts.length));
        for (let n = 0; n < count; n++) {
          const part = cells.map((parts) => parts[n] || []);
          const h = Math.max(lineH(size), ...part.map(heightOf)) + 2 * pad;
          units.push({
            h,
            before: units.length ? 0 : gap,
            keep: head ? lineH(size) + 2 * pad : 0,
            repeat: header && r > 0 ? units[0] : null, // başlık satırı yeni sayfada yinelenir
            draw(y) {
              let x = margin;
              part.forEach((lines, c) => {
                doc.setDrawColor(130);
                doc.setLineWidth(0.2);
                doc.setFillColor(...(head ? [232, 238, 235] : [255, 255, 255]));
                if (!plain) doc.rect(x, y, widths[c], h, 'FD');
                drawRich(lines, x + pad, y + pad, widths[c] - 2 * pad, row[c].align);
                x += widths[c];
              });
            },
          });
        }
      });
      return units;
    }

    function figureUnits({ text, index, width, align }, figures, gap) {
      const figure = figures?.[index - 1];
      if (!figure) return text ? lineUnits({ kind: 'text', text: `[Şekil: ${text}]` }, gap) : [];
      const k = width
        ? Math.min((innerW * width) / 100 / figure.w, (innerH - 30) / figure.h)
        : Math.min(innerW / figure.w, (innerH * 0.5) / figure.h, 25.4 / 150);
      const w = figure.w * k;
      const h = figure.h * k;
      const caption = wrapRich(text, false, 9, innerW);
      return [{
        h: h + (caption.length ? 1.5 : 0) + heightOf(caption) + 1,
        before: gap,
        keep: 0,
        draw(y) {
          doc.addImage(figure.src, 'JPEG', margin + (innerW - w) * ({ center: 0.5, right: 1 }[align] || 0), y, w, h);
          drawRich(caption, margin, y + h + 1.5, innerW, align);
        },
      }];
    }

    // Uzun içeriği gerektiği kadar sayfaya yayar.
    function flow(title, text, { figures, titleAlign }, first = true) {
      const units = toUnits(text, figures);
      let next = 0;
      do {
        newPage();
        let y = margin;
        if (title) {
          const heading = wrap(first ? title : `${title} (devamı)`, 'bold', 15, innerW);
          const x = { center: W / 2, right: W - margin }[titleAlign] || margin;
          y = drawLines(heading, 'bold', 15, x, y, titleAlign) + 3;
        }
        const top = y;
        while (next < units.length) {
          const unit = units[next];
          if (unit.pageBreak) {
            next += 1;
            break;
          }
          const before = y === top ? 0 : unit.before;
          if (y > top && y + before + unit.h + unit.keep > H - margin + 0.01) break;
          y += before;
          if (y === top && unit.repeat) {
            unit.repeat.draw(y);
            y += unit.repeat.h;
          }
          unit.draw(y);
          y += unit.h;
          next += 1;
        }
        first = false;
      } while (next < units.length);
    }

    const landscape = orientation === 'landscape';
    const cols = perPage === 4 || (perPage === 2 && landscape) ? 2 : 1;
    const rows = perPage === 4 || (perPage === 2 && !landscape) ? 2 : 1;
    const cellW = (innerW - (cols - 1) * GAP) / cols;
    const cellH = (innerH - (rows - 1) * GAP) / rows;
    const titleSize = perPage === 1 ? 14 : 10.5;
    const noteSize = perPage === 1 ? 11 : 9;

    // Hücreye sığmayan not metnini döndürür.
    async function drawPhoto(page, x, y) {
      const canvas = await Img.render(page, PIXELS[perPage]);
      const bytes = new Uint8Array(await (await Img.toBlob(canvas, 0.85)).arrayBuffer());
      const bottom = y + cellH;
      const title = wrap(clean(page.title), 'bold', titleSize, cellW);
      if (title.length) y = drawLines(title, 'bold', titleSize, x, y) + 2;

      // Okunan şekiller fotoğrafta zaten var. Tablo ve sonradan eklenen resim ise hücreye
      // sığmaz; yazı sonraki sayfada verilir.
      const items = Format.parse(clean(page.text))
        .filter((item) => item.kind !== 'figure' || page.figures?.[item.index - 1]?.added);
      const separate = items.some((item) => item.kind === 'table' || item.kind === 'figure');
      const next = Format.numberer();
      const note = separate ? '' : items.filter((item) => item.kind !== 'rule' && item.kind !== 'break').map((item, i) => {
        const no = next(item.kind, item.indent);
        const label = { bullet: '• ', note: 'Not: ', number: `${no} ` }[item.kind] || '';
        return (i ? '\n'.repeat(1 + item.gap) : '') + label + Format.plain(item.text);
      }).join('');
      const paragraphs = note.split('\n').map((p) => wrap(p, 'normal', noteSize, cellW));
      const lines = note ? paragraphs.flatMap((p) => (p.length ? p : [''])) : [];
      const pad = lines.length ? 3 : 0;
      const noteH = Math.min(lines.length * lineH(noteSize), cellH * 0.4);
      const k = Math.min(cellW / canvas.width, (bottom - y - noteH - pad) / canvas.height);
      const w = canvas.width * k;
      const h = canvas.height * k;
      doc.addImage(bytes, 'JPEG', x + (cellW - w) / 2, y, w, h);
      y += h + pad;

      const fit = Math.floor((bottom - y) / lineH(noteSize) + 0.001);
      drawLines(lines.slice(0, fit), 'normal', noteSize, x, y);
      if (separate) return Format.serialize(items);
      if (lines.length <= fit) return '';
      // Satırları paragraf olarak birleştir ki devam sayfasında tam genişliğe yayılsın.
      let skip = fit;
      const rest = [];
      for (const p of paragraphs) {
        const count = Math.max(1, p.length);
        if (skip < count) rest.push(p.slice(skip).join(' '));
        skip = Math.max(0, skip - count);
      }
      return rest.join('\n');
    }

    let done = 0;
    for (let i = 0; i < pages.length;) {
      if (content === 'text' || pages[i].type === 'note') {
        turn(sideOf(pages[i]));
        flow(clean(pages[i].title), clean(pages[i].text), pages[i]);
        i += 1;
        onProgress(++done, pages.length);
        continue;
      }
      turn(orientation);
      newPage();
      const rest = [];
      for (let cell = 0; cell < perPage && i < pages.length && pages[i].type === 'photo'; cell++, i++) {
        const x = margin + (cell % cols) * (cellW + GAP);
        const y = margin + Math.floor(cell / cols) * (cellH + GAP);
        const left = await drawPhoto(pages[i], x, y);
        if (left) rest.push([pages[i], left]);
        onProgress(++done, pages.length);
      }
      // Kesilen notlar kaybolmaz: kalan kısım hemen sonraki sayfada, tam genişlikte.
      for (const [page, left] of rest) {
        flow(clean(page.title) || 'Not', left, page, false);
      }
    }

    const total = doc.getNumberOfPages();
    for (let n = 1; numbers === 'yes' && n <= total; n++) {
      doc.setPage(n);
      font('normal', 8);
      doc.setTextColor(110);
      const [w, h] = sizes[n - 1];
      doc.text(`${n} / ${total}`, w / 2, h - 7, { align: 'center' });
    }
    return { blob: doc.output('blob'), pageCount: total, emojiRemoved };
  }

  return { build };
})();
