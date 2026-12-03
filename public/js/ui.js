// أدوات الواجهة: الطلبات، الإشعارات، النوافذ، التنسيق
import { icon } from './icons.js';

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function api(url, opts = {}) {
  const o = { credentials: 'same-origin', ...opts, headers: { ...(opts.headers || {}) } };
  if (o.body && !(o.body instanceof FormData) && typeof o.body !== 'string') {
    o.body = JSON.stringify(o.body); o.headers['Content-Type'] = 'application/json';
  }
  let res; let data;
  // إن طلب الخادم إعادة المحاولة (تحديث بيانات لحظي في استضافة Netlify) نعيد الطلب تلقائيًا
  for (let attempt = 0; ; attempt++) {
    try { res = await fetch(url, o); } catch { throw new Error('تعذّر الاتصال بالخادم. تحقق من الاتصال بالإنترنت.'); }
    data = await res.json().catch(() => ({}));
    if (res.status === 503 && data.retry && attempt < 3) { await new Promise((r) => setTimeout(r, 800 + attempt * 1200)); continue; }
    break;
  }
  if (!res.ok) { const e = new Error(data.error || 'حدث خطأ غير متوقع.'); e.status = res.status; throw e; }
  return data;
}

const nf = new Intl.NumberFormat('ar-SA');
export const num = (n) => nf.format(n || 0);
export function size(b) {
  if (!b) return '—';
  const u = ['بايت', 'ك.ب', 'م.ب', 'ج.ب']; let i = 0; let v = b;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${new Intl.NumberFormat('ar-SA', { maximumFractionDigits: v < 10 && i ? 1 : 0 }).format(v)} ${u[i]}`;
}
const df = new Intl.DateTimeFormat('ar-SA-u-ca-gregory', { day: 'numeric', month: 'short', year: 'numeric' });
export const date = (s) => (s ? df.format(new Date(s.replace(' ', 'T') + 'Z')) : '');

export function fileTypeBadge(n, large = false) {
  if (n.type === 'folder') return `<span class="ftype folder">${icon('folder', large ? 30 : 20)}</span>`;
  if (n.type === 'link') return n.hasCover && !large
    ? `<span class="ftype link cover"><img src="/api/nodes/${n.id}/cover?v=${encodeURIComponent(n.updatedAt || '')}" alt="" loading="lazy"></span>`
    : `<span class="ftype link">${icon('link', large ? 30 : 20)}</span>`;
  const ext = esc(n.ext || '');
  const ic = { pdf: 'fileText', doc: 'fileText', docx: 'fileText', ppt: 'slides', pptx: 'slides', png: 'image', jpg: 'image', jpeg: 'image', webp: 'image' }[n.ext] || 'file';
  return `<span class="ftype ${ext}">${icon(ic, large ? 28 : 18)}<span class="tag"><span>${ext.toUpperCase()}</span></span></span>`;
}
// عرض اسم الملف مع عزل الامتداد اللاتيني لتجنب انقلاب الاتجاه (مثل: "مشروع jpg.4")
export function fname(name) {
  const n = String(name ?? ''); const dot = n.lastIndexOf('.');
  if (dot <= 0 || dot === n.length - 1) return `<bdi>${esc(n)}</bdi>`;
  return `<bdi>${esc(n.slice(0, dot))}</bdi>.<bdi>${esc(n.slice(dot + 1))}</bdi>`;
}
export const isImage = (n) => ['png', 'jpg', 'jpeg', 'webp'].includes(n.ext);

export function toast(msg, kind = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = `${icon(kind === 'ok' ? 'check' : 'alert', 20)}<span>${esc(msg)}</span>`;
  $('#toasts').append(el);
  setTimeout(() => { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, kind === 'ok' ? 2800 : 5000);
}

// نافذة منبثقة عامة؛ تعيد دالة إغلاق
export function modal({ title, titleHtml, body = '', foot = '', cls = '', onClose } = {}) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal ${cls}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="m-head"><h3>${titleHtml || esc(title)}</h3><button class="icon-btn" data-x aria-label="إغلاق">${icon('x', 18)}</button></div>
      ${body}${foot ? `<div class="m-foot">${foot}</div>` : ''}</div>`;
  const prevFocus = document.activeElement;
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); onClose?.(); prevFocus?.focus?.(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  back.querySelector('[data-x]').onclick = close;
  document.addEventListener('keydown', onKey);
  $('#modal-root').append(back);
  setTimeout(() => (back.querySelector('input, [autofocus], .btn.primary, .btn.danger') || back.querySelector('[data-x]')).focus(), 30);
  return { el: back, close };
}

export function confirmDialog({ title, message, okText = 'تأكيد', danger = false }) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title,
      body: `<div class="m-body"><p>${message}</p></div>`,
      foot: `<button class="btn" data-no>إلغاء</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(okText)}</button>`,
      onClose: () => { if (!done) resolve(false); },
    });
    m.el.querySelector('[data-no]').onclick = () => m.close();
    m.el.querySelector('[data-ok]').onclick = () => { done = true; m.close(); resolve(true); };
  });
}

// نافذة إدخال نص مع تنفيذ إجراء غير متزامن وعرض الأخطاء
export function promptDialog({ title, label, value = '', okText = 'حفظ', action, selectBase = false }) {
  const m = modal({
    title,
    body: `<form class="m-body" id="pf"><div class="field"><label for="pv">${esc(label)}</label>
           <input class="input" id="pv" value="${esc(value)}" maxlength="180" required autocomplete="off"></div>
           <div class="form-error" id="pe"></div></form>`,
    foot: `<button class="btn" data-no>إلغاء</button><button class="btn primary" form="pf">${esc(okText)}</button>`,
  });
  const input = m.el.querySelector('#pv');
  setTimeout(() => {
    input.focus();
    const dot = value.lastIndexOf('.');
    if (selectBase && dot > 0) input.setSelectionRange(0, dot); else input.select();
  }, 40);
  m.el.querySelector('[data-no]').onclick = () => m.close();
  m.el.querySelector('#pf').onsubmit = async (e) => {
    e.preventDefault();
    const btn = m.el.querySelector('.btn.primary'); btn.disabled = true;
    try { await action(input.value.trim()); m.close(); } catch (err) { m.el.querySelector('#pe').textContent = err.message; btn.disabled = false; }
  };
}

let openMenu = null;
export function popMenu(anchor, items) {
  closeMenu();
  const el = document.createElement('div');
  el.className = 'menu'; el.setAttribute('role', 'menu');
  el.innerHTML = items.map((it, i) => it === '-' ? '<hr>' :
    `<button role="menuitem" data-i="${i}" class="${it.danger ? 'danger' : ''}">${icon(it.icon, 18)}<span>${esc(it.label)}</span></button>`).join('');
  document.body.append(el);
  const r = anchor.getBoundingClientRect(); const w = el.offsetWidth; const h = el.offsetHeight;
  let left = r.left; if (left + w > innerWidth - 8) left = innerWidth - w - 8; if (left < 8) left = 8;
  let top = r.bottom + 6; if (top + h > innerHeight - 8) top = Math.max(8, r.top - h - 6);
  el.style.left = `${left}px`; el.style.top = `${top}px`;
  el.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; closeMenu(); items[b.dataset.i].run(); });
  openMenu = el;
  el.querySelector('button')?.focus();
  setTimeout(() => document.addEventListener('mousedown', outside), 0);
}
function outside(e) { if (openMenu && !openMenu.contains(e.target)) closeMenu(); }
export function closeMenu() { openMenu?.remove(); openMenu = null; document.removeEventListener('mousedown', outside); }
addEventListener('scroll', closeMenu, { passive: true });
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

// ───────── رفع الملفات الكبيرة على أجزاء ─────────
// الخادم في Netlify يجب أن يرد خلال ٢٠ ثانية، فالملفات الكبيرة تُرسل على أجزاء صغيرة
export const CHUNK_OVER = 6 * 1024 * 1024; // الملفات الأكبر من هذا تُرفع على أجزاء
const CHUNK = 4 * 1024 * 1024;
function postChunk(blob, id, index, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/chunks');
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-Chunk-Index', String(index));
    if (id) xhr.setRequestHeader('X-Chunk-Id', id);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded); };
    xhr.onload = () => {
      let d = {}; try { d = JSON.parse(xhr.responseText); } catch (e) { /* رد غير متوقع */ }
      if (xhr.status >= 200 && xhr.status < 300 && d.id) resolve(d.id);
      else { const err = new Error(d.error || `فشل الرفع (${xhr.status})`); err.status = xhr.status; reject(err); }
    };
    xhr.onerror = () => { const err = new Error('انقطع الاتصال أثناء الرفع'); err.status = 0; reject(err); };
    xhr.send(blob);
  });
}
// يرفع الملف ويعيد معرّفه لاستخدامه في طلب الرفع العادي
export async function sendChunked(file, onProgress = () => {}) {
  let id = '';
  for (let i = 0, off = 0; off < file.size || i === 0; i++, off += CHUNK) {
    const part = file.slice(off, off + CHUNK);
    for (let attempt = 0; ; attempt++) {
      try { id = await postChunk(part, id, i, (l) => onProgress(Math.min(1, (off + l) / (file.size || 1)))); break; }
      catch (e) {
        if (attempt >= 3 || (e.status >= 400 && e.status < 500)) throw e;
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      }
    }
  }
  onProgress(1);
  return id;
}
