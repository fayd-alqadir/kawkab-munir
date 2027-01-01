'use strict';
const FA = (n) => String(n).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
const LS_KEY = 'kawkab.key.v1';
const LS_MARKS = 'kawkab.marks.v1';
const LS_DONE = 'kawkab.done.v1';
const LS_VIEW = 'kawkab.view.v1';

const el = (id) => document.getElementById(id);
const state = { hadiths: null, th: null, src: 'n', q: '', i: 0, zoom: 1, rot: 0, night: false, bright: 100, contrast: 100, mode: 'asl', marks: [], done: [], leaves: 0, index: [], buf: null, key: null, cache: new Map(), draft: null };

function b64uToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function keyFromUrl() {
  const h = location.hash || '';
  const m = h.match(/k=([A-Za-z0-9\-_]+)/);
  return m ? m[1] : null;
}

async function importKey(b64u) {
  const raw = b64uToBytes(b64u);
  if (raw.length !== 32) throw new Error('bad key');
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['decrypt']);
}

function ivFor(base, k) {
  const iv = new Uint8Array(base);
  new DataView(iv.buffer).setUint32(8, k);
  return iv;
}

async function loadData() {
  let meta;
  try { meta = await (await fetch('meta.json', { cache: 'reload' })).json(); }
  catch (e) { meta = await (await fetch('meta.json', { cache: 'force-cache' })).json(); }
  state.meta = meta;
  return meta;
}

async function fetchChunk(k) {
  const res = await fetch(`${state.src === 'n' ? 'n' : 'c'}${k}.enc`);
  if (!res.ok) throw new Error('chunk ' + k);
  return new Uint8Array(await res.arrayBuffer());
}

async function plainChunk(k) {
  if (state.cache.has(k)) return state.cache.get(k);
  const ct = await fetchChunk(k);
  const pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ivFor(b64uToBytes(state.src === 'n' ? state.meta.n_iv : state.meta.iv), k) }, state.key, ct));
  state.cache.set(k, pt);
  if (state.cache.size > 4) { const first = state.cache.keys().next().value; state.cache.delete(first); }
  return pt;
}

async function bytesAt(off, len) {
  const cs = state.src === 'n' ? state.meta.n_chunkSize : state.meta.chunkSize;
  const out = new Uint8Array(len);
  let written = 0;
  while (written < len) {
    const abs = off + written;
    const k = Math.floor(abs / cs);
    const pt = await plainChunk(k);
    const inChunk = abs - k * cs;
    const take = Math.min(len - written, pt.length - inChunk);
    out.set(pt.subarray(inChunk, inChunk + take), written);
    written += take;
  }
  return out;
}

const normAr = (s) => (s || '').replace(/[\u064b-\u0652\u0670\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');

async function loadHadiths() {
  if (!state.meta.h_iv) return;
  try {
    const ct = new Uint8Array(await (await fetch('h.enc')).arrayBuffer());
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64uToBytes(state.meta.h_iv) }, state.key, ct);
    const stream = new Blob([pt]).stream().pipeThrough(new DecompressionStream('gzip'));
    const data = JSON.parse(await new Response(stream).text());
    state.hadiths = data.h.map((r) => ({ n: r.n, m: r.m, v: r.v, k: normAr(r.m) }));
  } catch (e) { state.hadiths = null; }
}

async function loadTahqiq() {
  if (!state.meta.t_iv) return;
  try {
    const ct = new Uint8Array(await (await fetch('t0.enc?v=' + (state.meta.t_count || 0))).arrayBuffer());
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64uToBytes(state.meta.t_iv) }, state.key, ct);
    const data = JSON.parse(await new Response(new Blob([pt]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
    state.th = data.t.map((r) => ({ ...r, k: normAr(r.x) }));
    state.thSrc = data.sources;
  } catch (e) { state.th = null; }
}

function tsearch(q) {
  const list = el('tresults'); list.innerHTML = ''; el('tview').hidden = true;
  const info = el('tqinfo');
  if (!state.th) { info.textContent = 'طبقة النص المحقَّق غير متاحة.'; return; }
  const k = normAr(q).trim();
  if (k.length < 2) { info.textContent = `${FA(state.th.length)} حديثًا في النص المحقَّق.`; return; }
  const hits = state.th.filter((r) => r.k.includes(k)).slice(0, 40);
  info.textContent = hits.length ? `${FA(hits.length)} نتيجة` : 'لا نتيجة.';
  for (const r of hits) {
    const li = document.createElement('li');
    li.innerHTML = `<b>${FA(r.n)}</b> ${r.x.slice(0, 110)}…`;
    li.onclick = () => tshow(r);
    list.appendChild(li);
  }
}

function tshow(r) {
  const v = el('tview'); const src = state.thSrc[r.s] || {};
  v.innerHTML = '';
  const h = document.createElement('h4');
  h.textContent = `الحديث ${FA(r.n)}` + (r.f ? ` · ورقة ${r.f}` : '');
  const meta = document.createElement('p');
  meta.className = 'hint';
  meta.textContent = [src.name, src.uni, src.range].filter(Boolean).join(' · ');
  const body = document.createElement('div');
  body.className = 'ttext';
  body.textContent = r.x;
  v.append(h, meta, body);
  v.hidden = false;
}

function search(q) {
  const list = el('results'); list.innerHTML = '';
  const info = el('qinfo');
  if (!state.hadiths) { info.textContent = 'الفهرس غير محمّل.'; return; }
  const k = normAr(q).trim();
  if (k.length < 2) { info.textContent = `${FA(state.hadiths.length)} حديثًا في الفهرس. اكتب كلمتين على الأقل.`; return; }
  const hits = [];
  for (const h of state.hadiths) { if (h.k.includes(k)) { hits.push(h); if (hits.length >= 60) break; } }
  info.textContent = hits.length ? `${FA(hits.length)} نتيجة` : 'لا نتيجة.';
  for (const h of hits) {
    const li = document.createElement('li');
    li.innerHTML = `<b>${FA(h.n)}</b> ${h.m} <span class="vol">· ج ${h.v}</span>`;
    list.appendChild(li);
  }
}

async function readIndex() {
  const head = await bytesAt(0, 4);
  const n = new DataView(head.buffer).getUint32(0);
  const json = new TextDecoder().decode(await bytesAt(4, n));
  const idx = JSON.parse(json);
  state.index = idx.leaves; state.leaves = idx.leaves.length; state.book = idx.book;
}

async function leafUrl(n) {
  const rec = state.index[n - 1];
  const bytes = await bytesAt(4 + new DataView((await bytesAt(0, 4)).buffer).getUint32(0) + rec.off, rec.len);
  return URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
}

const DEF_AIDS = { red:0, inv:0, eq:0, flat:0, bin:0, sharp:0, bright:100, contrast:100, gamma:100 };
const LS_AIDS = 'kawkab.aids.v1';
const LS_TEXT = 'kawkab.text.v1';
const LS_LINES = 'kawkab.lines.v1';
const LS_ST = 'kawkab.status.v1';
const ST_LABEL = { none:'لم تبدأ', draft:'متنقلة', query:'فيها مشكوك', unread:'غير مقروء', done:'تمّت' };

function needsWork(a) {
  return a.red>0||a.inv||a.eq>0||a.flat>0||a.bin>0||a.sharp>0||a.bright!==100||a.contrast!==100||a.gamma!==100;
}

function curAids() {
  const store = state.aidsStore || { g: { ...DEF_AIDS }, p: {} };
  return (store.p && store.p[state.i + 1]) || store.g || { ...DEF_AIDS };
}

function saveAids(scope) {
  if (!state.aidsStore) state.aidsStore = { g: { ...DEF_AIDS }, p: {} };
  const a = { ...curAids() };
  if (scope === 'all') state.aidsStore.g = a;
  state.aidsStore.p[state.i + 1] = a;
  try { localStorage.setItem(LS_AIDS, JSON.stringify(state.aidsStore)); } catch (e) {}
  syncAidsUI();
}

function lutBuild(fn) {
  const t = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) t[i] = fn(i);
  return t;
}

function paint(canvas, img) {
  const swap = state.rot === 90 || state.rot === 270;
  const w = img.naturalWidth, h = img.naturalHeight;
  canvas.width = swap ? h : w;
  canvas.height = swap ? w : h;
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((state.rot * Math.PI) / 180);
  ctx.drawImage(img, -w / 2, -h / 2);
  ctx.restore();

  const a = state.compare ? DEF_AIDS : curAids();
  if (!needsWork(a)) return;

  const W = canvas.width, H = canvas.height, N = W * H;
  const data = ctx.getImageData(0, 0, W, H);
  const px = data.data;
  const L = new Uint8ClampedArray(N);
  for (let i = 0, j = 0; i < N; i++, j += 4) L[i] = (px[j] * 299 + px[j + 1] * 587 + px[j + 2] * 114) / 1000;

  if (a.red > 0) {
    const t = a.red;
    for (let i = 0, j = 0; i < N; i++, j += 4) L[i] = L[i] * (1 - t) + px[j] * t;
  }

  let bg = null;
  if (a.flat > 0 || a.bin > 0) {
    const sw = Math.max(1, Math.round(W / 12)), sh = Math.max(1, Math.round(H / 12));
    const small = document.createElement('canvas'); small.width = sw; small.height = sh;
    const sctx = small.getContext('2d');
    sctx.drawImage(canvas, 0, 0, sw, sh);
    const sd = sctx.getImageData(0, 0, sw, sh).data;
    bg = new Float32Array(N);
    for (let y = 0; y < H; y++) {
      const sy = Math.min(sh - 1, Math.floor((y * sh) / H));
      for (let x = 0; x < W; x++) {
        const sx = Math.min(sw - 1, Math.floor((x * sw) / W));
        const si = (sy * sw + sx) * 4;
        bg[y * W + x] = Math.max(40, (sd[si] * 299 + sd[si + 1] * 587 + sd[si + 2] * 114) / 1000);
      }
    }
  }

  if (a.flat > 0 && bg) {
    const t = a.flat;
    for (let i = 0; i < N; i++) {
      const v = Math.min(255, (L[i] / bg[i]) * 190);
      L[i] = L[i] * (1 - t) + v * t;
    }
  }

  if (a.eq > 0) {
    const hist = new Float64Array(256);
    for (let i = 0; i < N; i++) hist[L[i]]++;
    const cdf = new Float64Array(256);
    let acc = 0;
    for (let i = 0; i < 256; i++) { acc += hist[i]; cdf[i] = acc; }
    const lut = lutBuild((v) => (cdf[v] / N) * 255);
    const t = a.eq;
    for (let i = 0; i < N; i++) L[i] = L[i] * (1 - t) + lut[L[i]] * t;
  }

  if (a.bright !== 100 || a.contrast !== 100 || a.gamma !== 100) {
    const b = a.bright / 100, c = a.contrast / 100, g = a.gamma / 100;
    const lut = lutBuild((v) => {
      let x = Math.min(255, v * b);
      x = (x - 128) * c + 128;
      x = Math.max(0, Math.min(255, x));
      return 255 * Math.pow(x / 255, 1 / Math.max(0.1, g));
    });
    for (let i = 0; i < N; i++) L[i] = lut[L[i]];
  }

  if (a.sharp > 0) {
    const blur = new Uint8ClampedArray(N);
    const sw = Math.max(1, Math.round(W / 6)), sh = Math.max(1, Math.round(H / 6));
    const small = document.createElement('canvas'); small.width = sw; small.height = sh;
    const sctx = small.getContext('2d');
    const tmp = ctx.getImageData(0, 0, W, H);
    const tc = document.createElement('canvas'); tc.width = W; tc.height = H;
    tc.getContext('2d').putImageData(tmp, 0, 0);
    sctx.drawImage(tc, 0, 0, sw, sh);
    const back = document.createElement('canvas'); back.width = W; back.height = H;
    const bctx = back.getContext('2d'); bctx.imageSmoothingEnabled = true; bctx.drawImage(small, 0, 0, W, H);
    const bd = bctx.getImageData(0, 0, W, H).data;
    for (let i = 0, j = 0; i < N; i++, j += 4) blur[i] = (bd[j] * 299 + bd[j + 1] * 587 + bd[j + 2] * 114) / 1000;
    const t = a.sharp;
    for (let i = 0; i < N; i++) L[i] = L[i] + t * (L[i] - blur[i]);
  }

  if (a.bin > 0 && bg) {
    const t = a.bin;
    for (let i = 0; i < N; i++) {
      const thr = bg[i] * 0.82;
      const v = L[i] > thr ? 255 : 0;
      L[i] = L[i] * (1 - t) + v * t;
    }
  }

  if (a.inv) for (let i = 0; i < N; i++) L[i] = 255 - L[i];

  for (let i = 0, j = 0; i < N; i++, j += 4) { const v = L[i]; px[j] = px[j + 1] = px[j + 2] = v; px[j + 3] = 255; }
  ctx.putImageData(data, 0, 0);
}

function loadText() {
  try { state.texts = JSON.parse(localStorage.getItem(LS_TEXT) || '{}') || {}; } catch (e) { state.texts = {}; }
  try { state.st = JSON.parse(localStorage.getItem(LS_ST) || '{}') || {}; } catch (e) { state.st = {}; }
}
function saveText() {
  try { localStorage.setItem(LS_TEXT, JSON.stringify(state.texts)); localStorage.setItem(LS_ST, JSON.stringify(state.st)); } catch (e) {}
}
function leafText(n) { return (state.texts && state.texts[n]) || ''; }
function leafStatus(n) { return (state.st && state.st[n]) || (leafText(n) ? 'draft' : 'none'); }

function syncTextPane() {
  const n = state.i + 1;
  const ta = el('tr'); if (!ta) return;
  ta.value = leafText(n);
  const sel = el('st'); if (sel) sel.value = leafStatus(n);
  const wc = el('wc'); if (wc) { const st = leafLines(n); const words = Object.values(st).map((r) => (r.t || '').trim()).join(' ').split(/\s+/).filter(Boolean).length; wc.textContent = `${FA(words)} كلمة`; }
  const sh = el('saveHint'); if (sh) sh.textContent = leafText(n) ? 'محفوظ على هذا الجهاز' : 'يُحفظ تلقائيًا وأنت بتكتب';
}

let saveTimer = null;
function onTextInput() {
  const n = state.i + 1;
  const v = el('tr').value;
  if (!state.texts) state.texts = {};
  if (!state.st) state.st = {};
  state.texts[n] = v;
  if (!state.st[n] || state.st[n] === 'none') state.st[n] = v.trim() ? 'draft' : 'none';
  const sel = el('st'); if (sel) sel.value = state.st[n];
  const wc = el('wc'); if (wc) wc.textContent = `${FA(v.split(/\s+/).filter(Boolean).length)} كلمة`;
  const sh = el('saveHint'); if (sh) sh.textContent = 'جارٍ الحفظ…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { saveText(); const h = el('saveHint'); if (h) h.textContent = 'محفوظ على هذا الجهاز'; }, 350);
}

function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

function buildExportHtml() {
  const all = {}; for (let n = 1; n <= (state.leaves || 0); n++) { const t = leafFinalText(n); if (t && t.trim()) all[n] = t; }
  const keys = Object.keys(all).map(Number).sort((a, b) => a - b);
  const rows = keys.map((n) => {
    const body = esc(all[n]).replace(/\n/g, '<br>');
    return `<section><h3>الورقة ${n} <span class="st">(${ST_LABEL[leafStatus(n)] || ''})</span></h3><div class="body">${body}</div></section>`;
  }).join('');
  const had = (state.hadiths || []).length;
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<title>نقل الكوكب المنير بشرح الجامع الصغير</title>
<style>body{font-family:"Noto Naskh Arabic",Tahoma,serif;line-height:2;margin:2.5cm;color:#111}
h1{font-size:22px;text-align:center;margin-bottom:4px}
.meta{text-align:center;color:#555;font-size:13px;margin-bottom:22px}
h3{font-size:15px;border-bottom:1px solid #ccc;padding-bottom:3px;margin:22px 0 8px}
.st{color:#777;font-weight:400;font-size:12px}
.body{font-size:17px;text-align:justify}
@media print{body{margin:1.5cm}}</style></head><body>
<h1>الكوكب المنير بشرح الجامع الصغير — العلقمي (ت ٩٦٩هـ)</h1>
<div class="meta">نقل من نسخة جامعة الإمام محمد بن سعود (مصوّرة عن مكتبة عارف حكمت) — ${FA(keys.length)} ورقة — فهرس الأحاديث ${FA(had)} حديثًا</div>
${rows || '<p>لا يوجد نقل بعد.</p>'}
</body></html>`;
}


/* ---- كاتب .docx حقيقي (بدون مكتبات): OOXML داخل ZIP غير مضغوط ---- */
let _CRC = null;
function crc32(u8) {
  if (!_CRC) { _CRC = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; _CRC[i] = c >>> 0; } }
  let c = 0xFFFFFFFF;
  for (let i = 0; i < u8.length; i++) c = _CRC[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function zipStore(files) {
  const te = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const nb = te.encode(f.name);
    const data = typeof f.data === 'string' ? te.encode(f.data) : f.data;
    const crc = crc32(data);
    const lh = new Uint8Array(30 + nb.length), dv = new DataView(lh.buffer);
    dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 0x0800, true);
    dv.setUint32(14, crc, true); dv.setUint32(18, data.length, true); dv.setUint32(22, data.length, true);
    dv.setUint16(26, nb.length, true);
    lh.set(nb, 30);
    parts.push(lh, data);
    const ch = new Uint8Array(46 + nb.length), cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true);
    cv.setUint16(28, nb.length, true); cv.setUint32(42, offset, true);
    ch.set(nb, 46);
    central.push(ch);
    offset += lh.length + data.length;
  }
  let cdSize = 0; for (const c of central) cdSize += c.length;
  const end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true);
  const all = [...parts, ...central, end];
  let total = 0; for (const p of all) total += p.length;
  const out = new Uint8Array(total); let p = 0;
  for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}
function xesc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function wPara(text, o) {
  o = o || {};
  const sz = o.size || 28, font = o.font || 'Traditional Arabic', b = o.bold ? '<w:b/>' : '';
  const jc = o.align ? `<w:jc w:val="${o.align}"/>` : '';
  const sp = o.space ? `<w:spacing w:before="${o.space}" w:after="${o.space}" w:line="360" w:lineRule="auto"/>` : '';
  const runs = String(text).split('\n').map((t) => `<w:r><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}"/><w:rtl/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>${b}</w:rPr><w:t xml:space="preserve">${xesc(t)}</w:t></w:r>`).join('<w:r><w:br/></w:r>');
  return `<w:p><w:pPr><w:bidi/>${jc}${sp}<w:rPr><w:rtl/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr></w:pPr>${runs}</w:p>`;
}
function buildDocx(pages, title, subtitle) {
  let body = wPara(title, { size: 40, bold: true, align: 'center', space: 120 });
  if (subtitle) body += wPara(subtitle, { size: 24, align: 'center', space: 60 });
  for (const pg of pages) {
    body += wPara(pg.heading, { size: 30, bold: true, space: 200 });
    for (const ln of pg.lines) body += wPara(ln, { size: 28, space: 40 });
  }
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}
<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/><w:bidi/><w:cols w:space="708"/><w:docGrid w:linePitch="360"/></w:sectPr></w:body></w:document>`;
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Traditional Arabic" w:hAnsi="Traditional Arabic" w:cs="Traditional Arabic"/><w:sz w:val="28"/><w:szCs w:val="28"/><w:lang w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:bidi/><w:spacing w:line="360" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;
  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xesc(title)}</dc:title><dc:creator>Tahqiq al-Turath</dc:creator></cp:coreProperties>`;
  return zipStore([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels },
    { name: 'word/document.xml', data: documentXml },
    { name: 'word/styles.xml', data: stylesXml },
    { name: 'word/_rels/document.xml.rels', data: docRels },
    { name: 'docProps/core.xml', data: core }
  ]);
}
function exportPages() {
  const all = {};
  for (let n = 1; n <= (state.leaves || 0); n++) { const t = leafFinalText(n); if (t && t.trim()) all[n] = t; }
  return Object.keys(all).map(Number).sort((a, b) => a - b).map((n) => ({
    n,
    heading: `الورقة ${FA(n)}` + (ST_LABEL[leafStatus(n)] ? ` — ${ST_LABEL[leafStatus(n)]}` : ''),
    lines: String(all[n]).split('\n').map((x) => x.trim()).filter(Boolean)
  }));
}

function exportWord() {
  const pages = exportPages();
  if (!pages.length) { alert('مفيش نص محفوظ بعد. اكتب سطرًا واحدًا على الأقل ثم صدّر.'); return; }
  const u8 = buildDocx(pages, 'الكوكب المنير بشرح الجامع الصغير — العلقمي (ت ٩٦٩هـ)',
    'نقل من نسخة جامعة الإمام محمد بن سعود الإسلامية (مصوّرة عن مكتبة عارف حكمت) — تحقيق التراث');
  const blob = new Blob([u8], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'نقل-الكوكب-المنير.docx';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 8000);
}

function exportPdf() {
  const html = buildExportHtml();
  const w = window.open('', '_blank');
  if (!w) { alert('المتصفح منع فتح نافذة الطباعة. اسمح بالنوافذ المنبثقة ثم أعد المحاولة.'); return; }
  w.document.write(html);
  w.document.close();
  setTimeout(() => { try { w.focus(); w.print(); } catch (e) {} }, 600);
}

const PRESETS = {
  asl:    { ...DEF_AIDS },
  faded:  { ...DEF_AIDS, red: 0.9, flat: 0.55, sharp: 0.45, bright: 105, contrast: 130, gamma: 90 },
  dark:   { ...DEF_AIDS, eq: 1, flat: 0.6, bright: 110, contrast: 115 },
  clean:  { ...DEF_AIDS, flat: 0.7, bin: 0.85, sharp: 0.3 },
  night:  { ...DEF_AIDS, inv: 1, eq: 0.6, flat: 0.4 }
};

function applyPreset(name) {
  const a = { ...(PRESETS[name] || DEF_AIDS) };
  state.aidsStore = state.aidsStore || { g: { ...DEF_AIDS }, p: {} };
  state.aidsStore.p[state.i + 1] = a;
  try { localStorage.setItem(LS_AIDS, JSON.stringify(state.aidsStore)); } catch (e) {}
  syncAidsUI(); show();
}

function syncAidsUI() {
  const a = curAids();
  const set = (id, v) => { const e = el(id); if (e) { if (e.type === 'checkbox') e.checked = !!v; else e.value = v; const o = el(id + 'V'); if (o) o.textContent = e.type === 'checkbox' ? (v ? 'مفعّل' : 'مطفأ') : FA(Math.round(v)); } };
  set('aRed', a.red > 0 ? Math.round(a.red * 100) : 0);
  set('aEq', Math.round(a.eq * 100));
  set('aFlat', Math.round(a.flat * 100));
  set('aBin', Math.round(a.bin * 100));
  set('aSharp', Math.round(a.sharp * 100));
  set('aBright', a.bright);
  set('aContrast', a.contrast);
  set('aGamma', a.gamma);
  set('aInv', a.inv);
}

function segLines(img, rx0, rx1) {
  const W0 = img.naturalWidth, H0 = img.naturalHeight;
  const sw = 700, sh = Math.max(1, Math.round((H0 / W0) * sw));
  const c = document.createElement('canvas'); c.width = sw; c.height = sh;
  const cx = c.getContext('2d');
  cx.drawImage(img, 0, 0, sw, sh);
  const d = cx.getImageData(0, 0, sw, sh).data;
  const xa = Math.max(0, Math.round((rx0 || 0) * sw / W0));
  const xb = Math.min(sw, Math.round((rx1 || W0) * sw / W0));
  const lum = new Float32Array(sw * sh);
  for (let i = 0, j = 0; i < sw * sh; i++, j += 4) lum[i] = (d[j] * 299 + d[j + 1] * 587 + d[j + 2] * 114) / 1000;

  let sum = 0;
  for (let i = 0; i < lum.length; i++) sum += lum[i];
  const mean = sum / lum.length;
  const bright = Math.min(235, Math.max(120, mean * 1.18));

  const rowB = new Int32Array(sh), colB = new Int32Array(sw);
  for (let y = 0; y < sh; y++) for (let x = xa; x < xb; x++) {
    if (lum[y * sw + x] > bright) { rowB[y]++; colB[x]++; }
  }
  let top = 0, bot = sh - 1, left = 0, right = sw - 1;
  const wspan = Math.max(1, xb - xa);
  for (let y = 0; y < sh; y++) { if (rowB[y] > wspan * 0.25) { top = y; break; } }
  for (let y = sh - 1; y >= 0; y--) { if (rowB[y] > wspan * 0.25) { bot = y; break; } }
  for (let x = xa; x < xb; x++) { if (colB[x] > sh * 0.25) { left = x; break; } }
  for (let x = xb - 1; x >= xa; x--) { if (colB[x] > sh * 0.25) { right = x; break; } }
  if (right - left < wspan * 0.3 || bot - top < sh * 0.3) { top = 0; bot = sh - 1; left = xa; right = xb - 1; }

  const x0 = Math.round(left + (right - left) * 0.06), x1 = Math.round(right - (right - left) * 0.06);
  const prof = new Float64Array(sh);
  for (let y = top; y <= bot; y++) {
    let a = 0, n = 0;
    for (let x = x0; x <= x1; x++) { a += lum[y * sw + x]; n++; }
    prof[y] = n ? a / n : 0;
  }
  const sm = new Float64Array(sh);
  for (let y = top; y <= bot; y++) {
    let a = 0, n = 0;
    for (let k = -2; k <= 2; k++) { const yy = y + k; if (yy >= top && yy <= bot) { a += prof[yy]; n++; } }
    sm[y] = a / n;
  }
  const vals = Array.from(sm.slice(top, bot + 1)).sort((a, b) => a - b);
  const pq = (q) => vals[Math.floor(q * (vals.length - 1))];
  const base = pq(0.90), lo = pq(0.05);
  const thr = base - 0.65 * (base - lo);
  const boxes = [];
  let start = -1;
  for (let y = top; y <= bot; y++) {
    const on = sm[y] < thr;
    if (on && start < 0) start = y;
    if (!on && start >= 0) { if (y - start >= 3) boxes.push([start, y]); start = -1; }
  }
  if (start >= 0) boxes.push([start, bot + 1]);
  const merged = [];
  for (const b of boxes) {
    const last = merged[merged.length - 1];
    if (last && b[0] - last[1] <= 2) last[1] = b[1]; else merged.push([...b]);
  }
  const k = H0 / sh;
  return merged.filter((b) => (b[1] - b[0]) * k > 6)
    .map((b) => ({ y0: Math.max(0, Math.round(b[0] * k) - 2), y1: Math.min(H0, Math.round(b[1] * k) + 2), x0: Math.round(left * k), x1: Math.round(right * k) }));
}

function splitPages(img) {
  const W0 = img.naturalWidth, H0 = img.naturalHeight;
  if (W0 / H0 < 1.05) return [{ x0: 0, x1: W0 }];
  const sw = 600, sh = Math.max(1, Math.round((H0 / W0) * sw));
  const c = document.createElement('canvas'); c.width = sw; c.height = sh;
  const cx = c.getContext('2d'); cx.drawImage(img, 0, 0, sw, sh);
  const d = cx.getImageData(0, 0, sw, sh).data;
  const ink = new Float64Array(sw);
  for (let x = 0; x < sw; x++) {
    let k = 0;
    for (let y = 0; y < sh; y++) { const j = (y * sw + x) * 4; if ((d[j] * 299 + d[j + 1] * 587 + d[j + 2] * 114) / 1000 < 150) k++; }
    ink[x] = k / sh;
  }
  const a = Math.round(sw * 0.38), b = Math.round(sw * 0.62);
  let best = -1, bi = Math.round(sw / 2);
  for (let x = a; x < b; x++) { if (best < 0 || ink[x] < best) { best = ink[x]; bi = x; } }
  let avg = 0;
  for (let x = 0; x < sw; x++) avg += ink[x];
  avg /= sw;
  if (best > avg * 0.75) return [{ x0: 0, x1: W0 }];
  const k = W0 / sw;
  return [{ x0: 0, x1: Math.round(bi * k) }, { x0: Math.round(bi * k), x1: W0 }];
}

function lineStore() {
  if (!state.lines) { try { state.lines = JSON.parse(localStorage.getItem(LS_LINES) || '{}') || {}; } catch (e) { state.lines = {}; } }
  return state.lines;
}
function saveLines() { try { localStorage.setItem(LS_LINES, JSON.stringify(lineStore())); } catch (e) {} }

function loadOcr() {
  try { state.ocr = JSON.parse(localStorage.getItem('kawkab.ocr.v1') || '{}') || {}; } catch (e) { state.ocr = {}; }
}
async function fetchOcr() {
  if (!state.meta || !state.meta.o_iv) return;
  try {
    const ct = new Uint8Array(await (await fetch('o0.enc')).arrayBuffer());
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64uToBytes(state.meta.o_iv) }, state.key, ct);
    const data = JSON.parse(await new Response(new Blob([pt]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
    (data.pages || []).forEach((p) => { state.ocr[String(p.n)] = p.lines || []; });
    try { localStorage.setItem('kawkab.ocr.v1', JSON.stringify(state.ocr)); } catch (e) {}
  } catch (e) {}
}

function leafLines(n) {
  const L = lineStore();
  return L[n] || (L[n] = {});
}

function renderLines() {
  const box = el('lines');
  if (pageMode()) { if (box) box.innerHTML = ''; return; }
  if (!box || !state.img) return;
  const n = state.i + 1;
  const key = n + ':' + state.src;
  state.segCache = state.segCache || {};
  let seg = state.segCache[key];
  if (!seg) {
    const pages = splitPages(state.img);
    seg = [];
    pages.forEach((pg, pi) => {
      const part = segLines(state.img, pg.x0, pg.x1);
      part.forEach((b) => { b.page = pi + 1; b.pages = pages.length; seg.push(b); });
    });
    state.segCache[key] = seg;
  }
  const store = leafLines(n);
  box.innerHTML = '';
  const img = state.img;
  seg.forEach((b, i) => {
    const idx = i + 1;
    const row = document.createElement('div');
    row.className = 'lrow' + (store[idx] && store[idx].q ? ' q' : '');
    const cv = document.createElement('canvas');
    const pad = Math.round((b.y1 - b.y0) * 0.35);
    const y0p = Math.max(0, b.y0 - pad), y1p = Math.min(img.naturalHeight, b.y1 + pad);
    const h = y1p - y0p;
    const targetW = 620;
    const bw = (b.x1 || img.naturalWidth) - (b.x0 || 0);
    const scale = Math.min(1, targetW / bw);
    cv.width = Math.round(bw * scale);
    cv.height = Math.max(1, Math.round(h * scale));
    const cx2 = cv.getContext('2d');
    const bx0 = b.x0 || 0, bx1 = b.x1 || img.naturalWidth;
    cx2.drawImage(img, bx0, y0p, bx1 - bx0, h, 0, 0, cv.width, cv.height);
    const num = document.createElement('span');
    num.className = 'lnum';
    num.textContent = FA(idx);
    const ta = document.createElement('textarea');
    ta.className = 'ltext';
    ta.rows = 1;
    ta.placeholder = 'اكتب نص السطر كما تراه';
    ta.value = (store[idx] && store[idx].t) || '';
    ta.oninput = () => {
      const st = leafLines(n);
      st[idx] = { ...(st[idx] || {}), t: ta.value };
      saveLines();
      autoStatus(n);
    };
    const flag = document.createElement('button');
    flag.type = 'button';
    flag.className = 'lflag' + (store[idx] && store[idx].q ? ' on' : '');
    flag.title = 'علّم السطر كمشكوك';
    flag.textContent = '؟';
    flag.onclick = () => {
      const st = leafLines(n);
      const cur = !!(st[idx] && st[idx].q);
      st[idx] = { ...(st[idx] || {}), q: !cur };
      saveLines();
      row.classList.toggle('q', !cur);
      flag.classList.toggle('on', !cur);
      autoStatus(n);
    };
    const mach = (state.ocr && state.ocr[String(n)] && state.ocr[String(n)][i]) || null;
    if (mach) {
      const md = document.createElement('div');
      md.className = 'mtext';
      const conf = typeof mach.c === 'number' ? mach.c : null;
      const low = conf !== null && conf < 0.6;
      if (low) row.classList.add('low');
      md.innerHTML = '<span class="chip' + (low ? ' low' : '') + '">' + (conf !== null ? FA(Math.round(conf * 100)) + '٪' : 'آلي') + '</span> ' + esc(mach.t || '');
      md.title = 'النص الآلي — اضغط لتقتبسه في خانة التصحيح';
      md.onclick = () => { ta.value = (mach.t || ''); ta.dispatchEvent(new Event('input')); };
      row.appendChild(md);
      md.style.gridArea = 'mach';
      row.style.gridTemplateAreas = '"n img f" "n txt f" "n mach f"';
    }
    row.append(num, cv, flag, ta);
    box.appendChild(row);
  });
  const info = el('lineInfo');
  if (info) {
    const perPage = {};
    seg.forEach((b) => { const k = b.page || 1; perPage[k] = (perPage[k] || 0) + 1; });
    const nPages = Object.keys(perPage).length || 1;
    const parts = [];
    for (let k = 1; k <= nPages; k++) {
      const c = perPage[k] || 0;
      const nm = nPages > 1 ? (k === 1 ? 'الصفحة اليمنى' : 'الصفحة اليسرى') : 'الصفحة';
      const short = c < 18;
      parts.push(`${nm}: ${FA(c)} سطرًا` + (short ? ' — ناقصة سطور' : ''));
    }
    info.textContent = seg.length ? parts.join(' · ') + ' — اضغط على أي سطر للتصحيح.' : 'لم أستطع تقسيم سطور هذه الصورة.';
    info.classList.toggle('warn', Object.values(perPage).some((c) => c < 18));
  }
}

function autoStatus(n) {
  const st = leafLines(n);
  const any = Object.keys(st).some((k) => (st[k].t || '').trim());
  const q = Object.keys(st).some((k) => st[k].q);
  const S = state.st = state.st || {};
  if (q) S[n] = 'query'; else if (any) S[n] = 'draft'; else S[n] = 'none';
  const sel = el('st'); if (sel) sel.value = S[n];
  saveText();
  const wc = el('wc'); if (wc) { const words = Object.values(st).map((r) => (r.t || '').trim()).join(' ').split(/\s+/).filter(Boolean).length; wc.textContent = `${FA(words)} كلمة`; }
}

function leafFinalText(n) {
  const st = leafLines(n);
  const keys = Object.keys(st).map(Number).sort((a, b) => a - b);
  if (keys.length) return keys.map((k) => (st[k].t || '')).filter((t) => t.trim()).join('\n');
  return (state.texts && state.texts[n]) || '';
}


/* ---- الأوراق المحقَّقة: تخمين معتمد على أرقام أوراق المخطوط ---- */
const COVERED_FOLIOS = [[1, 50], [255, 301]];
if (typeof state.onlyUnverified === 'undefined') state.onlyUnverified = true;   // مدى أوراق رسالتي الهجاري وأبابطين
function leafFolio(n) { return n - 2; }          // أول ورقة من الكتاب = اللقطة ٣ (اللقطة ١ و٢ غلاف وفهرس)
function leafCovered(n) {
  if (state.src !== 'n') return false;
  const f = leafFolio(n);
  if (f < 1) return false;
  return COVERED_FOLIOS.some(([a, b]) => f >= a && f <= b);
}
function unverifiedLeaves() {
  const out = [];
  for (let n = 1; n <= (state.leaves || 0); n++) if (!leafCovered(n)) out.push(n);
  return out;
}
function nextUnverified(from, dir) {
  for (let n = from + dir; n >= 1 && n <= (state.leaves || 0); n += dir) if (!leafCovered(n)) return n;
  return null;
}


/* ---- وضع الكتابة: صفحة كاملة (افتراضي) أو سطر سطر ---- */
const LS_MODE = 'kawkab.mode.v1', LS_FS = 'kawkab.font.v1';
function pageMode() { return state.pageMode !== false; }
function applyMode() {
  const pm = pageMode();
  const tr = el('tr'), lines = el('lines'), info = el('lineInfo');
  if (tr) tr.hidden = !pm;
  if (lines) lines.hidden = pm;
  if (info) info.hidden = pm;
  el('modePage') && el('modePage').classList.toggle('on', pm);
  el('modeLine') && el('modeLine').classList.toggle('on', !pm);
  document.body.classList.toggle('page-mode', pm);
  try { localStorage.setItem(LS_MODE, pm ? 'page' : 'line'); } catch (e) {}
}
function applyFont() {
  const fs = state.fontSize || 20;
  const tr = el('tr'); if (tr) tr.style.fontSize = fs + 'px';
  try { localStorage.setItem(LS_FS, String(fs)); } catch (e) {}
}

async function show() {
  const url = await leafUrl(state.i + 1);
  const img = new Image();
  img.onload = () => { state.img = img; paint(el('leaf'), img); URL.revokeObjectURL(url); renderLines(); };
  img.src = url;
  el('count').textContent = `لقطة ${FA(state.i + 1)} من ${FA(state.leaves)}`;
  const uv = unverifiedLeaves();
  el('progress').textContent = state.onlyUnverified
    ? `غير المحققة: ${FA(uv.length)} من ${FA(state.leaves)}`
    : `تم: ${FA(state.done.length)}/${FA(state.leaves)}`;
  el('zoomLbl').textContent = `${FA(Math.round(state.zoom * 100))}٪`;
  { const uv = unverifiedLeaves();
    el('progress').textContent = state.onlyUnverified
      ? `غير المحققة: ${FA(uv.length)} من ${FA(state.leaves)}`
      : `تم: ${FA(state.done.length)}/${FA(state.leaves)}`; }
  el('marks').textContent = `ملاحظات: ${FA(state.marks.length)}`;
  el('stage').style.transform = `scale(${state.zoom})`;
  el('stage').style.filter = '';
  applyMode(); renderList(); syncTextPane();
}

function renderList() {
  const here = state.marks.filter((m) => m.leaf === state.i + 1);
  el('listH').textContent = `ملاحظات هذه اللقطة (${FA(here.length)})`;
  const ol = el('list'); ol.innerHTML = '';
  document.querySelectorAll('.dot').forEach((d) => d.remove());
  here.forEach((m, k) => {
    const li = document.createElement('li');
    const num = document.createElement('span'); num.className = 'num'; num.textContent = FA(k + 1);
    const tx = document.createElement('span'); tx.textContent = m.text;
    const del = document.createElement('button'); del.type = 'button'; del.className = 'del'; del.textContent = 'حذف';
    del.onclick = () => { state.marks = state.marks.filter((x) => x.id !== m.id); persist(); renderList(); };
    li.append(num, tx, del); ol.appendChild(li);
    const dot = document.createElement('button');
    dot.type = 'button'; dot.className = 'dot'; dot.textContent = FA(k + 1);
    dot.style.left = m.x + '%'; dot.style.top = m.y + '%';
    dot.onclick = (e) => { e.stopPropagation(); openForm(m.x, m.y, m.text, m.id); };
    el('stage').appendChild(dot);
  });
  el('done').textContent = state.done.includes(state.i + 1) ? 'تمّت ✓' : 'تمّت هذه الورقة';
}

function saveView() {
  try { localStorage.setItem(LS_VIEW, JSON.stringify({ bright: state.bright, contrast: state.contrast, mode: state.mode, night: state.night })); } catch (e) {}
}

function persist() {
  try {
    localStorage.setItem(LS_MARKS, JSON.stringify(state.marks));
    localStorage.setItem(LS_DONE, JSON.stringify(state.done));
  } catch (e) { /* ignore quota */ }
}

function openForm(x, y, text, id) {
  state.draft = { x, y, id: id || null };
  el('form').hidden = false; el('idle').hidden = true;
  el('formLbl').textContent = `موضع على اللقطة ${FA(state.i + 1)}: اكتب الجملة الصح.`;
  el('note').value = text || '';
  el('note').focus();
}

function closeForm() { state.draft = null; el('form').hidden = true; el('idle').hidden = false; el('note').value = ''; }

function wire() {
  el('prev').onclick = () => { const t = state.onlyUnverified ? nextUnverified(state.i + 1, -1) : (state.i > 0 ? state.i : null); if (t !== null) { state.i = t - 1; closeForm(); show(); } };
  const mp = el('modePage'), ml = el('modeLine');
  if (mp) mp.onclick = () => { state.pageMode = true; applyMode(); show(); };
  if (ml) ml.onclick = () => { state.pageMode = false; applyMode(); show(); };
  const fp = el('fontPlus'), fm = el('fontMinus');
  if (fp) fp.onclick = () => { state.fontSize = Math.min(34, (state.fontSize || 20) + 2); applyFont(); };
  if (fm) fm.onclick = () => { state.fontSize = Math.max(14, (state.fontSize || 20) - 2); applyFont(); };
  const hc = el('hideCov'); if (hc) hc.onclick = () => { state.onlyUnverified = !state.onlyUnverified; hc.classList.toggle('on', state.onlyUnverified); hc.textContent = state.onlyUnverified ? 'المحقَّق مخفي' : 'المحقَّق ظاهر'; const first = state.onlyUnverified ? (unverifiedLeaves()[0] || 1) : state.i + 1; if (state.onlyUnverified && leafCovered(state.i + 1)) state.i = first - 1; show(); };
el('next').onclick = () => { const t = state.onlyUnverified ? nextUnverified(state.i + 1, 1) : (state.i < state.leaves - 1 ? state.i + 2 : null); if (t !== null) { state.i = t - 1; closeForm(); show(); } };
  el('zoomIn').onclick = () => { state.zoom = Math.min(4, state.zoom + 0.5); show(); };
  el('zoomOut').onclick = () => { state.zoom = Math.max(1, state.zoom - 0.5); show(); };
  el('rot').onclick = () => { state.rot = (state.rot + 90) % 360; show(); };
  el('night').onclick = () => { state.night = !state.night; el('night').classList.toggle('on', state.night); applyPreset(state.night ? 'night' : 'asl'); };
  document.querySelectorAll('[data-mode]').forEach((b) => {
    b.onclick = () => {
      const map = { asl: 'asl', hasan: 'faded', ataba: 'clean' };
      document.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('on', x === b));
      applyPreset(map[b.dataset.mode] || 'asl');
    };
  });
  const bindAid = (id, key, scale) => {
    const e = el(id); if (!e) return;
    e.oninput = () => {
      const a = { ...curAids() };
      if (e.type === 'checkbox') a[key] = e.checked ? 1 : 0;
      else a[key] = scale ? Number(e.value) / scale : Number(e.value);
      state.aidsStore = state.aidsStore || { g: { ...DEF_AIDS }, p: {} };
      state.aidsStore.p[state.i + 1] = a;
      try { localStorage.setItem(LS_AIDS, JSON.stringify(state.aidsStore)); } catch (err) {}
      syncAidsUI(); show();
    };
  };
  bindAid('aRed', 'red', 100); bindAid('aEq', 'eq', 100); bindAid('aFlat', 'flat', 100);
  bindAid('aBin', 'bin', 100); bindAid('aSharp', 'sharp', 100);
  bindAid('aBright', 'bright', 0); bindAid('aContrast', 'contrast', 0); bindAid('aGamma', 'gamma', 0);
  bindAid('aInv', 'inv', 0);
  document.querySelectorAll('[data-preset]').forEach((b) => { b.onclick = () => applyPreset(b.dataset.preset); });
  const cmp = el('cmp');
  if (cmp) {
    const on = (e) => { e.preventDefault(); state.compare = true; show(); };
    const off = () => { if (state.compare) { state.compare = false; show(); } };
    cmp.addEventListener('pointerdown', on);
    cmp.addEventListener('pointerup', off);
    cmp.addEventListener('pointerleave', off);
    cmp.addEventListener('pointercancel', off);
  }
  const rst = el('aReset');
  if (rst) rst.onclick = () => {
    if (state.aidsStore) delete state.aidsStore.p[state.i + 1];
    try { localStorage.setItem(LS_AIDS, JSON.stringify(state.aidsStore || {})); } catch (e) {}
    syncAidsUI(); show();
  };
  const all = el('aAll');
  if (all) all.onclick = () => { saveAids('all'); };

  el('done').onclick = () => {
    const n = state.i + 1;
    state.done = state.done.includes(n) ? state.done.filter((x) => x !== n) : [...state.done, n];
    persist(); renderList();
  };
  el('leaf').onclick = (e) => {
    const c = el('leaf'); const r = c.getBoundingClientRect();
    openForm(((e.clientX - r.left) / r.width) * 100, ((e.clientY - r.top) / r.height) * 100);
  };
  el('save').onclick = () => {
    const text = el('note').value.trim();
    if (!text || !state.draft) return;
    if (state.draft.id) {
      state.marks = state.marks.map((m) => (m.id === state.draft.id ? { ...m, text } : m));
    } else {
      state.marks = [...state.marks, { id: `${state.i + 1}-${Date.now()}`, leaf: state.i + 1, x: state.draft.x, y: state.draft.y, text }];
    }
    persist(); closeForm(); renderList();
  };
  el('cancel').onclick = closeForm;
  el('tr').oninput = onTextInput;
  el('st').onchange = (e) => {
    const n = state.i + 1;
    state.st = state.st || {};
    state.st[n] = e.target.value;
    saveText(); syncTextPane();
  };
  el('exp').onclick = () => { const d = el('expBox'); if (d) d.hidden = !d.hidden; };
  el('expWord').onclick = exportWord;
  el('expPdf').onclick = exportPdf;
  el('q').oninput = (e) => search(e.target.value);
  el('tq').oninput = (e) => tsearch(e.target.value);
  el('src').onchange = async (e) => {
    state.src = e.target.value; state.cache.clear(); state.i = 0;
    try { await readIndex(); } catch (err) { el('count').textContent = '—'; return; }
    show();
  };
  if (el('bright')) {
    el('bright').value = String(state.bright);
    el('bright').oninput = (e) => { state.bright = Number(e.target.value); show(); saveView(); };
  }
  if (el('contrast')) {
    el('contrast').value = String(state.contrast);
    el('contrast').oninput = (e) => { state.contrast = Number(e.target.value); show(); saveView(); };
  }
  window.addEventListener('hashchange', () => location.reload());
}

async function boot() {
  let k = keyFromUrl();
  if (k) { try { localStorage.setItem(LS_KEY, k); } catch (e) {} }
  else { try { k = localStorage.getItem(LS_KEY); } catch (e) {} }
  if (!k) { el('lockmsg').textContent = 'افتح البرنامج من اللنك الخاص بك.'; return; }
  el('lockmsg').textContent = 'جارٍ فتح المحتوى المشفّر…';
  try {
    state.key = await importKey(k);
    await loadData();
    try { state.src = el('src').value || 'n'; } catch (e) {}
    await readIndex();
  } catch (err) {
    el('lockmsg').textContent = 'تعذّر فتح المحتوى. تأكد أن اللنك كامل، أو أن الملفات نُقلت كاملة.';
    return;
  }
  try { state.marks = JSON.parse(localStorage.getItem(LS_MARKS) || '[]'); } catch (e) {}
  try { state.done = JSON.parse(localStorage.getItem(LS_DONE) || '[]'); } catch (e) {}
  try {
    const v = JSON.parse(localStorage.getItem(LS_VIEW) || 'null');
    if (v) { state.bright = v.bright || 100; state.contrast = v.contrast || 100; state.mode = v.mode || 'asl'; state.night = !!v.night;
      document.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('on', x.dataset.mode === state.mode)); }
  } catch (e) {}
  try { const st = JSON.parse(localStorage.getItem(LS_AIDS) || 'null'); if (st) state.aidsStore = st; } catch (e) {}
  if (!state.aidsStore) state.aidsStore = { g: { ...DEF_AIDS }, p: {} };
  try { state.pageMode = (localStorage.getItem(LS_MODE) || 'page') !== 'line'; } catch (e) { state.pageMode = true; }
  try { state.fontSize = parseInt(localStorage.getItem(LS_FS) || '20', 10) || 20; } catch (e) { state.fontSize = 20; }
  applyMode(); applyFont();
  el('lock').hidden = true; el('app').hidden = false;
  loadText(); loadOcr(); wire(); syncAidsUI(); show(); fetchOcr().then(() => renderLines());
  await loadHadiths();
  await loadTahqiq();
  el('tqinfo').textContent = state.th ? `${FA(state.th.length)} حديثًا في النص المحقَّق. اكتب كلمتين.` : 'النص المحقَّق غير متاح.';
  if (state.onlyUnverified && leafCovered(state.i + 1)) { const f = unverifiedLeaves()[0]; if (f) { state.i = f - 1; show(); } }
  el('qinfo').textContent = state.hadiths ? `${FA(state.hadiths.length)} حديثًا في الفهرس. اكتب كلمتين على الأقل.` : 'الفهرس غير متاح.';
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

window.addEventListener('hashchange', () => { if (!state.key) location.reload(); });
boot();
