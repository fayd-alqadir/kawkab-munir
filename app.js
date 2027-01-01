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
    const ct = new Uint8Array(await (await fetch('t0.enc')).arrayBuffer());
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
  if (state.mode === 'asl') return;
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = data.data, W = canvas.width, H = canvas.height;
  const sw = Math.max(1, Math.round(W / 10)), sh = Math.max(1, Math.round(H / 10));
  const small = document.createElement('canvas'); small.width = sw; small.height = sh;
  const sctx = small.getContext('2d');
  sctx.drawImage(canvas, 0, 0, sw, sh);
  const sd = sctx.getImageData(0, 0, sw, sh).data;
  for (let y = 0; y < H; y++) {
    const sy = Math.min(sh - 1, Math.floor((y * sh) / H));
    for (let x = 0; x < W; x++) {
      const sx = Math.min(sw - 1, Math.floor((x * sw) / W));
      const si = (sy * sw + sx) * 4;
      const bg = Math.max(45, (sd[si] * 299 + sd[si + 1] * 587 + sd[si + 2] * 114) / 1000);
      const di = (y * W + x) * 4;
      const orig = (px[di] * 299 + px[di + 1] * 587 + px[di + 2] * 114) / 1000;
      const v = Math.min(255, (orig / bg) * 175 * 0.85 + orig * 0.15);
      let o = v;
      if (state.mode === 'ataba') o = v > 150 ? 255 : v < 108 ? 0 : v;
      px[di] = px[di + 1] = px[di + 2] = o; px[di + 3] = 255;
    }
  }
  ctx.putImageData(data, 0, 0);
}

async function show() {
  const url = await leafUrl(state.i + 1);
  const img = new Image();
  img.onload = () => { paint(el('leaf'), img); URL.revokeObjectURL(url); };
  img.src = url;
  el('count').textContent = `لقطة ${FA(state.i + 1)} من ${FA(state.leaves)}`;
  el('zoomLbl').textContent = `${FA(Math.round(state.zoom * 100))}٪`;
  el('progress').textContent = `تم: ${FA(state.done.length)}/${FA(state.leaves)}`;
  el('marks').textContent = `ملاحظات: ${FA(state.marks.length)}`;
  el('stage').style.transform = `scale(${state.zoom})`;
  el('stage').style.filter = `${state.night ? 'invert(1) ' : ''}brightness(${state.bright}%) contrast(${state.contrast}%)`;
  renderList();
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
  el('prev').onclick = () => { if (state.i > 0) { state.i--; closeForm(); show(); } };
  el('next').onclick = () => { if (state.i < state.leaves - 1) { state.i++; closeForm(); show(); } };
  el('zoomIn').onclick = () => { state.zoom = Math.min(4, state.zoom + 0.5); show(); };
  el('zoomOut').onclick = () => { state.zoom = Math.max(1, state.zoom - 0.5); show(); };
  el('rot').onclick = () => { state.rot = (state.rot + 90) % 360; show(); };
  el('night').onclick = () => { state.night = !state.night; el('night').classList.toggle('on', state.night); show(); };
  document.querySelectorAll('[data-mode]').forEach((b) => {
    b.onclick = () => {
      state.mode = b.dataset.mode;
      document.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('on', x === b));
      show();
    };
  });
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
  el('q').oninput = (e) => search(e.target.value);
  el('tq').oninput = (e) => tsearch(e.target.value);
  el('src').onchange = async (e) => {
    state.src = e.target.value; state.cache.clear(); state.i = 0;
    try { await readIndex(); } catch (err) { el('count').textContent = '—'; return; }
    show();
  };
  el('bright').value = String(state.bright);
  el('contrast').value = String(state.contrast);
  el('bright').oninput = (e) => { state.bright = Number(e.target.value); show(); saveView(); };
  el('contrast').oninput = (e) => { state.contrast = Number(e.target.value); show(); saveView(); };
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
  el('lock').hidden = true; el('app').hidden = false;
  wire(); show();
  await loadHadiths();
  await loadTahqiq();
  el('tqinfo').textContent = state.th ? `${FA(state.th.length)} حديثًا في النص المحقَّق. اكتب كلمتين.` : 'النص المحقَّق غير متاح.';
  el('qinfo').textContent = state.hadiths ? `${FA(state.hadiths.length)} حديثًا في الفهرس. اكتب كلمتين على الأقل.` : 'الفهرس غير متاح.';
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

window.addEventListener('hashchange', () => { if (!state.key) location.reload(); });
boot();
