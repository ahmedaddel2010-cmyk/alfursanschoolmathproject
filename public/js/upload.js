// نظام الرفع: ملفات، مجلدات (webkitdirectory)، سحب وإفلات مع الحفاظ على هيكل المجلدات
import { icon } from './icons.js';
import { $, esc, fname, num, size, api, sendChunked, CHUNK_OVER } from './ui.js';

export const ACCEPT = ['pdf', 'doc', 'docx', 'ppt', 'pptx', 'png', 'jpg', 'jpeg', 'webp'];
export const ACCEPT_ATTR = ACCEPT.map((e) => '.' + e).join(',');
const CONCURRENCY = 3;
const IGNORE = /^(\.DS_Store|Thumbs\.db|desktop\.ini|~\$.*)$/i;

let jobs = [];        // { id, file, rel, target, status: queued|uploading|done|error, loaded, error }
let active = 0;
let minimized = false;
let onBatchDone = null;
let seq = 0;
let hideTimer = 0;

export function setOnBatchDone(fn) { onBatchDone = fn; }

// target = { section, semester, category, parentId, label }
export async function enqueue(entries, target, emptyDirs = []) {
  if (!isBusy()) jobs = [];
  clearTimeout(hideTimer);
  const valid = []; const skipped = [];
  for (const e of entries) {
    const name = e.rel.split('/').pop();
    if (IGNORE.test(name)) continue;
    const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
    if (!ACCEPT.includes(ext)) skipped.push(e.rel); else valid.push(e);
  }
  // إنشاء المجلدات الفارغة للحفاظ على الهيكل كاملًا
  for (const dir of emptyDirs) {
    try { await api('/api/folders/path', { method: 'POST', body: { ...target, path: dir } }); } catch { /* يتم تجاهله */ }
  }
  for (const e of valid) jobs.push({ id: ++seq, file: e.file, rel: e.rel, target, status: 'queued', loaded: 0, error: '' });
  for (const rel of skipped) jobs.push({ id: ++seq, file: null, rel, target, status: 'error', loaded: 0, error: 'نوع غير مدعوم', skip: true });
  if (!valid.length && emptyDirs.length) onBatchDone?.();
  minimized = false;
  render(); pump();
}

function pump() {
  while (active < CONCURRENCY) {
    const j = jobs.find((x) => x.status === 'queued');
    if (!j) break;
    start(j);
  }
  if (!active && jobs.length && !jobs.some((x) => x.status === 'queued')) {
    onBatchDone?.();
    // إخفاء اللوحة تلقائيًا بعد النجاح الكامل
    if (!jobs.some((x) => x.status === 'error' && !x.skip)) { clearTimeout(hideTimer); hideTimer = setTimeout(() => { if (!isBusy()) { jobs = []; render(); } }, 6000); }
  }
  render();
}

async function start(j) {
  active++; j.status = 'uploading'; j.loaded = 0; j.error = '';
  let chunk = '';
  if (j.file.size > CHUNK_OVER) { // ملف كبير: يُرفع على أجزاء أولًا
    try { chunk = j.chunk || await sendChunked(j.file, (p) => { j.loaded = p * 0.98; schedule(); }); j.chunk = chunk; }
    catch (e) { j.status = 'error'; j.error = e.message; active--; pump(); return; }
  }
  const fd = new FormData();
  fd.append('section', j.target.section);
  fd.append('semester', j.target.semester);
  fd.append('category', j.target.category);
  if (j.target.parentId) fd.append('parentId', j.target.parentId);
  fd.append('relativePath', j.rel);
  if (chunk) fd.append('chunk', chunk); else fd.append('file', j.file, 'upload');
  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/upload');
  xhr.upload.onprogress = (e) => { if (e.lengthComputable && !chunk) { j.loaded = e.loaded / e.total; schedule(); } };
  xhr.onload = () => {
    let data = {}; try { data = JSON.parse(xhr.responseText); } catch {}
    if (xhr.status === 503 && data.retry && (j.retries = (j.retries || 0) + 1) <= 3) { j.chunk = ''; active--; setTimeout(() => start(j), 1200); return; }
    if (xhr.status >= 200 && xhr.status < 300) { j.status = 'done'; j.loaded = 1; }
    else { j.status = 'error'; j.error = data.error || `فشل الرفع (${xhr.status})`; }
    finish();
  };
  xhr.onerror = () => { j.status = 'error'; j.error = 'انقطع الاتصال أثناء الرفع'; finish(); };
  xhr.send(fd);
  function finish() { active--; pump(); }
}

let raf = 0;
function schedule() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(); }); }

function retryFailed() {
  jobs.forEach((j) => { if (j.status === 'error' && !j.skip) { j.status = 'queued'; j.loaded = 0; } });
  pump();
}

function render() {
  const root = $('#upload-panel');
  if (!jobs.length) { root.innerHTML = ''; return; }
  const total = jobs.filter((j) => !j.skip);
  const done = total.filter((j) => j.status === 'done').length;
  const failed = jobs.filter((j) => j.status === 'error' && !j.skip).length;
  const skipped = jobs.filter((j) => j.skip).length;
  const retryable = jobs.filter((j) => j.status === 'error' && !j.skip).length;
  const busy = jobs.some((j) => j.status === 'queued' || j.status === 'uploading');
  const bytesAll = total.reduce((s, j) => s + j.file.size, 0) || 1;
  const bytesDone = total.reduce((s, j) => s + j.file.size * (j.status === 'done' ? 1 : j.loaded), 0);
  const pct = Math.round((bytesDone / bytesAll) * 100);
  const order = { uploading: 0, error: 1, queued: 2, done: 3 };
  const list = [...jobs].sort((a, b) => order[a.status] - order[b.status]).slice(0, 200);

  root.innerHTML = `<section class="up-panel ${minimized ? 'min' : ''}" aria-label="حالة الرفع">
    <div class="up-head">${icon(busy ? 'uploadCloud' : failed ? 'alert' : 'check', 20)}
      <b>${busy ? 'جارٍ الرفع…' : failed ? 'اكتمل الرفع مع وجود أخطاء' : 'اكتمل الرفع بنجاح'}</b>
      <button data-min aria-label="${minimized ? 'توسيع' : 'تصغير'}">${icon(minimized ? 'chevR' : 'chevL', 18)}</button>
      ${busy ? '' : `<button data-close aria-label="إغلاق">${icon('x', 18)}</button>`}
    </div>
    <div class="up-sum">
      <div class="row"><span>${num(done)} من ${num(total.length)} ملف</span><strong class="num">${num(pct)}٪</strong></div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <div class="row"><span class="ok">${icon('check', 14)} ناجح: ${num(done)}</span>${failed ? `<span class="bad">فشل: ${num(failed)}</span>` : ''}${skipped ? `<span class="skip">تم تخطي: ${num(skipped)}</span>` : ''}<span>${esc(jobs[0].target.label || '')}</span></div>
    </div>
    <div class="up-list">${list.map((j) => `
      <div class="up-item ${j.status}${j.skip ? ' skipped' : ''}">
        <span class="nm" title="${esc(j.rel)}">${fname(j.rel)}</span>
        <span class="st">${{ queued: 'بالانتظار', uploading: num(Math.round(j.loaded * 100)) + '٪', done: 'تم', error: j.skip ? 'تم تخطيه' : 'فشل' }[j.status]}${j.file ? ' · ' + size(j.file.size) : ''}</span>
        ${j.status === 'uploading' ? `<div class="bar"><i style="width:${j.loaded * 100}%"></i></div>` : ''}
        ${j.error ? `<span class="err">${esc(j.error)}</span>` : ''}
      </div>`).join('')}</div>
    ${retryable || !busy ? `<div class="up-foot">
      ${retryable ? `<button class="btn sm primary" data-retry>${icon('refresh', 16)} إعادة محاولة الفاشلة (${num(retryable)})</button>` : ''}
      ${!busy ? `<button class="btn sm" data-clear>مسح القائمة</button>` : ''}</div>` : ''}
  </section>`;
  root.querySelector('[data-min]').onclick = () => { minimized = !minimized; render(); };
  root.querySelector('[data-close]')?.addEventListener('click', clear);
  root.querySelector('[data-clear]')?.addEventListener('click', clear);
  root.querySelector('[data-retry]')?.addEventListener('click', retryFailed);
}
function clear() { jobs = jobs.filter((j) => j.status === 'queued' || j.status === 'uploading'); render(); }

export const isBusy = () => jobs.some((j) => j.status === 'queued' || j.status === 'uploading');
addEventListener('beforeunload', (e) => { if (isBusy()) { e.preventDefault(); e.returnValue = ''; } });

// ───── قراءة الملفات من حقل الإدخال ─────
export function entriesFromInput(input) {
  return [...input.files].map((f) => ({ file: f, rel: f.webkitRelativePath || f.name }));
}

// ───── قراءة الملفات والمجلدات من السحب والإفلات ─────
export async function entriesFromDrop(dt) {
  const files = []; const dirs = [];
  const items = [...(dt.items || [])];
  const roots = items.map((it) => (it.webkitGetAsEntry ? it.webkitGetAsEntry() : null)).filter(Boolean);
  if (!roots.length) return { files: [...dt.files].map((f) => ({ file: f, rel: f.name })), emptyDirs: [] };
  async function walk(entry, prefix) {
    if (entry.isFile) {
      const file = await new Promise((res, rej) => entry.file(res, rej));
      files.push({ file, rel: prefix + file.name });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      const children = [];
      for (;;) { // readEntries يعيد دفعات؛ نكرر حتى تنتهي
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break; children.push(...batch);
      }
      const path = prefix + entry.name;
      if (!children.length) dirs.push(path);
      for (const c of children) await walk(c, path + '/');
    }
  }
  for (const r of roots) await walk(r, '');
  return { files, emptyDirs: dirs };
}
