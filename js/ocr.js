// Some statements (SBI Life's Smart Care PDF is one) hold only pictures of pages. This reads them with text
// recognition on the phone: the engine is served with the app, and neither the file nor its text goes anywhere.
const at = (f) => new URL(`../vendor/tesseract/${f}`, import.meta.url).href;
const MAX_PAGES = 8;

/** Common misreadings inside figures: letters for digits, a comma for the decimal point, table borders. */
export function cleanWord(t) {
  let s = String(t).replace(/[|¦_~{}\[\]]/g, '').replace(/[—–]/g, '-').trim();
  if (/\d/.test(s) && /^[\dOoIlS.,()₹/-]+$/.test(s)) s = s.replace(/[Oo]/g, '0').replace(/[Il]/g, '1').replace(/S/g, '5');
  if (/^\(?-?\d{1,3}(,\d{2,3})+,\d{2}\)?$/.test(s) || /^\d{1,3}\.\d{2,3}(\.\d{3})*\.\d{2}$/.test(s)) { // 96,439,55 and 96.439.55
    const i = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
    if (!/^\d{1,2}[.]\d{1,2}[.]\d{2,4}$/.test(s)) s = `${s.slice(0, i).replace(/\./g, ',')}.${s.slice(i + 1)}`;
  }
  return s;
}

/** A lost decimal point ("225825" or "22 5825" for 22.5825) is put back only where units x NAV = value proves it. */
export function mend(words) {
  const num = (t) => (/^-?[\d,]+\.\d+$/.test(t) ? Math.abs(+t.replace(/,/g, '')) : null);
  const good = words.map((w) => num(w.text)).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    for (const n of [1, 2]) {
      const part = words.slice(i, i + n), digits = part.map((w) => w.text).join('');
      if (part.length < n || !/^\d{4,}$/.test(digits)) continue;
      for (const v of good) for (const u of good) {
        if (v <= u) continue;
        const want = v / u, d = String(Math.floor(want)).length, x = +`${digits.slice(0, d)}.${digits.slice(d)}`;
        if (digits.length > d + 1 && Math.abs(x * u - v) <= Math.max(0.02, v * 0.0001)) return [...words.slice(0, i), { ...part[0], text: `${digits.slice(0, d)}.${digits.slice(d)}`, x1: part[n - 1].x1 }, ...words.slice(i + n)];
      }
    }
  }
  return words;
}

/** Recognised words -> the same positioned lines the PDF text gives, so every reader works on them unchanged. */
export function linesFromWords(words, scale) {
  const ws = words.map((w) => ({ text: cleanWord(w.text), x0: w.bbox.x0 / scale, x1: w.bbox.x1 / scale, y0: w.bbox.y0 / scale, y1: w.bbox.y1 / scale }))
    .filter((w) => w.text && !/^[-.,:;'"`*]+$/.test(w.text.replace(/^-$/, 'x')));
  if (!ws.length) return [];
  const hs = ws.map((w) => w.y1 - w.y0).sort((a, b) => a - b), h = hs[Math.floor(hs.length / 2)] || 7;
  const rows = [];
  for (const w of ws.sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1))) {
    const y = (w.y0 + w.y1) / 2, r = rows[rows.length - 1];
    if (r && y - r.y < h * 0.55) { r.words.push(w); r.y += (y - r.y) / r.words.length; } else rows.push({ y, words: [w] });
  }
  return rows.map((r) => ({ baseline: -r.y, chars: mend(r.words.sort((a, b) => a.x0 - b.x0)).map((w) => ({ text: w.text, x0: w.x0, x1: w.x1, h })) }));
}

export async function readPictures(pdfjs, bytes, password, say = () => {}) {
  const { createWorker } = (await import('../vendor/tesseract/tesseract.esm.min.js')).default;
  const doc = await pdfjs.getDocument({ data: bytes.slice(), password, verbosity: 0, isEvalSupported: false }).promise;
  const worker = await createWorker('eng', 1, { workerPath: at('worker.min.js'), corePath: at('tesseract-core-simd-lstm.wasm.js'), langPath: at('').replace(/\/$/, ''), workerBlobURL: false, cacheMethod: 'none', gzip: true });
  const pages = [];
  try {
    await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' }); // one block: keeps table rows whole
    const n = Math.min(doc.numPages, MAX_PAGES);
    for (let p = 1; p <= n; p++) {
      say(p, n);
      const page = await doc.getPage(p), base = page.getViewport({ scale: 1 });
      const scale = Math.min(2400 / base.width, 3400 / base.height), view = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(view.width); canvas.height = Math.round(view.height);
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: view }).promise;
      const { data } = await worker.recognize(canvas, {}, { blocks: true, text: false });
      const words = (data.blocks || []).flatMap((b) => b.paragraphs.flatMap((x) => x.lines.flatMap((l) => l.words)));
      pages.push({ lines: linesFromWords(words.filter((w) => w.confidence > 25), scale) });
      canvas.width = canvas.height = 0; page.cleanup();
    }
  } finally { await worker.terminate(); await (doc.destroy ? doc.destroy() : doc.loadingTask?.destroy?.()); }
  return pages;
}
