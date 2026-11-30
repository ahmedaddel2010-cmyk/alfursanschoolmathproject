// الملف الشخصي بأسلوب ديسكورد: البطاقة، صفحة «حسابي» للطالب، والتقييم من المعلم
import { icon } from './icons.js';
import { $, esc, api, num, date, toast } from './ui.js';

let X;
export function initProfile(ctx) { X = ctx; }

const PRESETS = [
  ['#601860', '#84b448'], ['#843084', '#2e6b3a'], ['#1e3a8a', '#06b6d4'], ['#7c2d12', '#f59e0b'],
  ['#0f172a', '#6366f1'], ['#be185d', '#f472b6'], ['#065f46', '#a3e635'], ['#111111', '#555555'],
];

// تباين النص تلقائيًا حسب سطوع الألوان
function luminance(hex) {
  const n = parseInt(hex.slice(1), 16); const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function themeVars(p) {
  if (!p.color1) return '';
  const c2 = p.color2 || p.color1;
  const light = (luminance(p.color1) + luminance(c2)) / 2 > 0.45;
  return `--pc1:${p.color1};--pc2:${c2};--ptxt:${light ? '#1b1020' : '#ffffff'};--pmuted:${light ? 'rgba(27,16,32,.68)' : 'rgba(255,255,255,.75)'};--pinner:${light ? 'rgba(255,255,255,.55)' : 'rgba(0,0,0,.38)'};`;
}
export const initial = (name) => esc([...String(name || '؟').trim()][0] || '؟');
export function avatarHTML(p, size = 40, cls = '') {
  const style = `width:${size}px;height:${size}px;${p.color1 ? `background:${p.color1};color:#fff;` : ''}font-size:${Math.round(size * 0.42)}px`;
  return p.avatar ? `<img class="av-img ${cls}" src="${esc(p.avatar)}" alt="" style="width:${size}px;height:${size}px" loading="lazy">`
    : `<span class="av-ph ${cls}" style="${style}">${initial(p.name)}</span>`;
}
export const starsHTML = (r, big = false) => `<span class="stars ${big ? 'big' : ''}" aria-label="${r ? `${num(r)} من ٥` : 'بدون تقييم'}">${[1, 2, 3, 4, 5].map((i) => `<i class="${r && i <= r ? 'on' : ''}">★</i>`).join('')}</span>`;

// ═════════ بطاقة الملف الشخصي ═════════
export function profileCard(p, { stats = null, self = false } = {}) {
  const themed = Boolean(p.color1);
  return `<article class="pcard ${themed ? 'themed' : ''}" style="${themeVars(p)}" aria-label="الملف الشخصي لـ ${esc(p.name)}">
    <div class="pc-banner" style="${p.banner ? `background-image:url('${esc(p.banner)}')` : ''}"></div>
    <div class="pc-head">
      <div class="pc-av">${avatarHTML(p, 92)}</div>
      ${p.rating ? `<span class="pc-badge" title="تقييم المعلم">${icon('award', 14)} ${num(p.rating)}/٥</span>` : ''}
    </div>
    <div class="pc-inner">
      <h2 class="pc-name">${esc(p.name)}</h2>
      <p class="pc-sub">${esc(X.GRADE_NAMES[p.grade] || '')}${self ? ' · أنت' : ''}</p>
      <hr>
      ${p.bio ? `<section><h4>نبذة عني</h4><p class="pc-bio">${esc(p.bio)}</p></section>` : self ? `<section><h4>نبذة عني</h4><p class="pc-bio pc-empty">اكتب شيئًا عن نفسك…</p></section>` : ''}
      <section><h4>تقييم المعلم</h4>${p.rating ? starsHTML(p.rating, true) : '<p class="pc-empty">لم يُقيَّم بعد</p>'}</section>
      ${stats ? `<section class="pc-stats">${stats.map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join('')}</section>` : ''}
      <section><h4>عضو منذ</h4><p>${date(p.createdAt)}</p></section>
    </div>
  </article>`;
}

// ═════════ صفحة «حسابي» للطالب ═════════
export async function viewMyProfile() {
  if (X.state.role !== 'student') return X.go('#/home');
  let p = (await api('/api/profile')).profile;
  const draft = { name: p.name, bio: p.bio, color1: p.color1, color2: p.color2 };
  X.main.innerHTML = `<div class="container">
    ${X.crumbs([{ label: 'الرئيسية', href: '#/home' }, { label: 'حسابي' }])}
    ${X.pageHead({ ic: 'user', title: 'إعدادات حسابي', desc: 'خصّص ملفك الشخصي كما تحب — يراه المعلم عند فتح صفحتك' })}
    <div class="prof-grid">
      <div class="prof-forms">
        <div class="panel"><h2>${icon('image', 20)} الصورة الشخصية والبانر</h2>
          <div class="media-row">
            <div class="media-prev av" id="pv-av">${avatarHTML(p, 84)}</div>
            <div class="media-acts"><b>الصورة الشخصية</b><span class="muted small">PNG أو JPG أو GIF متحركة — حتى ٤ ميجابايت</span>
              <div><label class="btn sm primary">${icon('upload', 15)} تغيير<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-up="avatar" hidden></label>
              <button class="btn sm ghost" data-rm="avatar" ${p.avatar ? '' : 'hidden'}>${icon('trash', 15)} إزالة</button></div></div>
          </div>
          <div class="media-row">
            <div class="media-prev bn" id="pv-bn" style="${p.banner ? `background-image:url('${esc(p.banner)}')` : ''}"></div>
            <div class="media-acts"><b>البانر</b><span class="muted small">يدعم GIF المتحركة 🎞️ — حتى ٨ ميجابايت</span>
              <div><label class="btn sm primary">${icon('upload', 15)} تغيير<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-up="banner" hidden></label>
              <button class="btn sm ghost" data-rm="banner" ${p.banner ? '' : 'hidden'}>${icon('trash', 15)} إزالة</button></div></div>
          </div>
        </div>
        <form class="panel" id="pf-main"><h2>${icon('palette', 20)} الاسم والنبذة والألوان</h2>
          <div class="field"><label for="pf-name">اسمك الحقيقي الكامل</label><input class="input" id="pf-name" maxlength="80" value="${esc(p.name)}"></div>
          <div class="field"><label for="pf-bio">نبذة عني <span class="muted small" id="bio-count"></span></label>
            <textarea class="input ta" id="pf-bio" rows="3" maxlength="190" placeholder="مثال: أحب الهندسة والألغاز الرياضية 📐">${esc(p.bio)}</textarea></div>
          <div class="field"><label>ألوان الملف الشخصي</label>
            <div class="presets">${PRESETS.map(([a, b], i) => `<button type="button" class="preset" data-preset="${i}" style="background:linear-gradient(135deg,${a},${b})" aria-label="مجموعة ألوان ${num(i + 1)}"></button>`).join('')}</div>
            <div class="color-row">
              <label class="color-pick"><input type="color" id="pf-c1" value="${p.color1 || '#601860'}"><span>اللون الأساسي</span></label>
              <label class="color-pick"><input type="color" id="pf-c2" value="${p.color2 || '#84b448'}"><span>لون التمييز</span></label>
              <button type="button" class="btn sm ghost" id="pf-reset">${icon('refresh', 15)} بدون ألوان</button>
            </div></div>
          <div class="form-error" id="pf-err"></div>
          <button class="btn primary" type="submit">${icon('check', 18)} حفظ التغييرات</button>
        </form>
        <form class="panel" id="pf-pw"><h2>${icon('key', 20)} تغيير كلمة المرور</h2>
          <div class="field"><label for="pw-cur">كلمة المرور الحالية</label><input class="input" id="pw-cur" type="password" autocomplete="current-password" required></div>
          <div class="field"><label for="pw-new">كلمة المرور الجديدة <span class="muted small">(٦ أحرف على الأقل)</span></label><input class="input" id="pw-new" type="password" autocomplete="new-password" minlength="6" required></div>
          <div class="field"><label for="pw-new2">تأكيد كلمة المرور الجديدة</label><input class="input" id="pw-new2" type="password" autocomplete="new-password" minlength="6" required></div>
          <div class="form-error" id="pw-err"></div>
          <button class="btn" type="submit">${icon('key', 17)} تغيير كلمة المرور</button>
        </form>
      </div>
      <aside class="prof-preview"><p class="muted small prev-label">${icon('eye', 14)} معاينة — هكذا يرى المعلم ملفك</p><div id="pv-card"></div></aside>
    </div></div>`;

  const preview = () => { $('#pv-card').innerHTML = profileCard({ ...p, ...draft }, { self: true }); $('#bio-count').textContent = `(${num(draft.bio.length)}/١٩٠)`; };
  preview();
  $('#pf-name').oninput = (e) => { draft.name = e.target.value; preview(); };
  $('#pf-bio').oninput = (e) => { draft.bio = e.target.value; preview(); };
  $('#pf-c1').oninput = (e) => { draft.color1 = e.target.value; if (!draft.color2) draft.color2 = $('#pf-c2').value; preview(); };
  $('#pf-c2').oninput = (e) => { draft.color2 = e.target.value; if (!draft.color1) draft.color1 = $('#pf-c1').value; preview(); };
  X.main.querySelectorAll('[data-preset]').forEach((b) => b.onclick = () => {
    const [a, c] = PRESETS[Number(b.dataset.preset)]; Object.assign(draft, { color1: a, color2: c }); $('#pf-c1').value = a; $('#pf-c2').value = c; preview();
  });
  $('#pf-reset').onclick = () => { draft.color1 = null; draft.color2 = null; preview(); };

  $('#pf-main').onsubmit = async (e) => {
    e.preventDefault(); $('#pf-err').textContent = '';
    try {
      p = (await api('/api/profile', { method: 'PATCH', body: { name: draft.name, bio: draft.bio, color1: draft.color1 || '', color2: draft.color2 || '' } })).profile;
      Object.assign(X.state, { name: p.name, color1: p.color1 }); X.renderHeader(); toast('تم حفظ ملفك الشخصي'); preview();
    } catch (err) { $('#pf-err').textContent = err.message; }
  };
  $('#pf-pw').onsubmit = async (e) => {
    e.preventDefault(); $('#pw-err').textContent = '';
    if ($('#pw-new').value !== $('#pw-new2').value) { $('#pw-err').textContent = 'كلمتا المرور الجديدتان غير متطابقتين.'; return; }
    try { await api('/api/profile/password', { method: 'POST', body: { current: $('#pw-cur').value, next: $('#pw-new').value } }); e.target.reset(); toast('تم تغيير كلمة المرور'); }
    catch (err) { $('#pw-err').textContent = err.message; }
  };

  const applyMedia = (np) => {
    p = np; X.state.avatar = p.avatar; X.renderHeader();
    $('#pv-av').innerHTML = avatarHTML(p, 84);
    $('#pv-bn').style.backgroundImage = p.banner ? `url('${p.banner}')` : '';
    X.main.querySelector('[data-rm=avatar]').hidden = !p.avatar; X.main.querySelector('[data-rm=banner]').hidden = !p.banner;
    preview();
  };
  X.main.querySelectorAll('[data-up]').forEach((inp) => inp.onchange = async () => {
    const kind = inp.dataset.up; const file = inp.files[0]; inp.value = ''; if (!file) return;
    const label = inp.closest('label'); label.classList.add('busy');
    try {
      const blob = await shrink(file, kind === 'avatar' ? 512 : 1500);
      const limit = (kind === 'avatar' ? 4 : 8) * 1024 * 1024;
      if (blob.size > limit) throw new Error(`حجم الصورة كبير. الحد الأقصى ${kind === 'avatar' ? '٤' : '٨'} ميجابايت.`);
      const fd = new FormData(); fd.append('file', blob, 'image');
      applyMedia((await api(`/api/profile/${kind}`, { method: 'POST', body: fd })).profile);
      toast(kind === 'avatar' ? 'تم تحديث الصورة الشخصية' : 'تم تحديث البانر');
    } catch (err) { toast(err.message, 'err'); }
    label.classList.remove('busy');
  });
  X.main.querySelectorAll('[data-rm]').forEach((b) => b.onclick = async () => {
    try { applyMedia((await api(`/api/profile/${b.dataset.rm}`, { method: 'DELETE' })).profile); } catch (err) { toast(err.message, 'err'); }
  });
}

// تصغير الصور الكبيرة قبل الرفع (صور GIF تبقى كما هي حتى لا تفقد الحركة)
async function shrink(file, max) {
  if (file.type === 'image/gif' || /\.gif$/i.test(file.name)) return file;
  let bmp; try { bmp = await createImageBitmap(file); } catch { return file; }
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  if (scale === 1 && file.size < 1.5e6) return file;
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return await new Promise((r) => c.toBlob((b) => r(b || file), file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.88));
}

// ═════════ أداة تقييم المعلم (تُعرض في صفحة تقرير الطالب) ═════════
export function teacherRatingPanel(p, onSaved) {
  const html = `<div class="panel rate-panel"><h2>${icon('award', 20)} تقييم الطالب</h2>
    <div class="star-pick" id="tr-stars" role="radiogroup" aria-label="تقييم الطالب">${[1, 2, 3, 4, 5].map((i) => `<button type="button" data-s="${i}" class="${p.rating && i <= p.rating ? 'on' : ''}" aria-label="${num(i)} نجوم">★</button>`).join('')}</div>
    <p class="muted small">يظهر التقييم في ملف الطالب، ويراه الطالب أيضًا.</p>
    <textarea class="input ta" id="tr-note" rows="2" maxlength="1000" placeholder="ملاحظة خاصة بك عن الطالب (لا يراها الطالب)">${esc(p.note || '')}</textarea>
    <div class="form-error" id="tr-err"></div>
    <button class="btn primary" id="tr-save">${icon('check', 17)} حفظ التقييم</button></div>`;
  const bind = () => {
    let r = p.rating || 0;
    const paint = () => document.querySelectorAll('#tr-stars [data-s]').forEach((b) => b.classList.toggle('on', Number(b.dataset.s) <= r));
    document.querySelectorAll('#tr-stars [data-s]').forEach((b) => b.onclick = () => { r = Number(b.dataset.s) === r ? 0 : Number(b.dataset.s); paint(); });
    $('#tr-save').onclick = async () => {
      try { const np = (await api(`/api/students/${p.id}/rating`, { method: 'POST', body: { rating: r || null, note: $('#tr-note').value } })).profile; toast('تم حفظ تقييم الطالب'); onSaved(np); }
      catch (e) { $('#tr-err').textContent = e.message; }
    };
  };
  return { html, bind };
}
