// التطبيق الرئيسي: التوجيه والصفحات
import { icon } from './icons.js';
import { $, $$, esc, fname, api, num, size, date, fileTypeBadge, isImage, toast, modal, confirmDialog, promptDialog, popMenu } from './ui.js';
import * as Up from './upload.js';
import { initQuiz, quizPanel, viewQuizEditor, viewQuiz, viewGrade } from './quiz.js';
import { initWorks, viewWorks, viewStudentReport } from './works.js';
import { initProfile, viewMyProfile, avatarHTML } from './profile.js';

const state = { sections: [], semesters: [], role: 'guest', name: '', grade: null, counts: [], workCounts: [] };
const main = $('#main');
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  del: (k) => { try { localStorage.removeItem(k); } catch {} },
};
const isTeacher = () => state.role === 'teacher' || state.role === 'moderator'; // المشرف لديه صلاحيات المعلم
const isMod = () => state.role === 'moderator';
const isLogged = () => state.role !== 'guest' && state.role !== 'gate'; // gate = أدخل كلمة مرور المعلمين ولم يدخل حسابه بعد
// الطالب يرى رياضيات صفّه فقط، إضافة إلى القدرات والتحصيلي وأعماله
const canSeeSection = (id) => isTeacher() || !/^grade-\d$/.test(id) || id === state.grade;
const visibleSections = () => state.sections.filter((x) => canSeeSection(x.id));
function applyMe(me) { Object.assign(state, { role: me.role, name: me.name || '', username: me.username || '', grade: me.grade || null, id: me.id || null, avatar: me.avatar || null, color1: me.color1 || null }); }
// ينقل التركيز لأول حقل بعد لحظة، إلا إن كان المستخدم قد بدأ الكتابة في حقل آخر (حتى لا تذهب كتابته لحقل خطأ)
function focusSoon(getEl) {
  setTimeout(() => {
    const a = document.activeElement;
    if (a && a !== document.body && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) return;
    const el = getEl(); if (el) el.focus();
  }, 30);
}
async function refreshMe() { applyMe(await api('/api/me')); }
async function loadWorkCounts() { try { state.workCounts = (await api('/api/works/counts')).counts; } catch { state.workCounts = []; } }
const workCount = (f) => state.workCounts.filter((c) => Object.entries(f).every(([k, v]) => c[k] === v)).reduce((a, c) => a + c.works, 0);
const notAllowed = () => notFound('هذا المحتوى غير متاح لصفّك.');
const sec = (id) => state.sections.find((s) => s.id === id);
const sem = (id) => state.semesters.find((s) => s.id === id);
const cat = (s, id) => sec(s)?.categories.find((c) => c.id === id);
const go = (h) => { location.hash = h; };
const href = (...p) => '#/' + p.filter(Boolean).map(encodeURIComponent).join('/');
const SEM_DIGIT = { 'sem-1': '١', 'sem-2': '٢' };
const GRADE_NAMES = { 'grade-1': 'الصف الأول', 'grade-2': 'الصف الثاني', 'grade-3': 'الصف الثالث' };

// ═════════ السمة ═════════
function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  store.set('md-theme', next);
  $('meta[name=theme-color]').content = next === 'dark' ? '#140B17' : '#601860';
  renderHeader();
}

// ═════════ الشريط العلوي ═════════
function renderHeader() {
  document.documentElement.dataset.role = state.role;
  $('meta[name=theme-color]').content = isMod() ? '#1e40af' : document.documentElement.dataset.theme === 'dark' ? '#140B17' : '#601860';
  const dark = document.documentElement.dataset.theme === 'dark';
  const r = location.hash;
  const entered = isLogged();
  $('#topbar').innerHTML = `<div class="container topbar-in">
    <a class="brand" href="${entered ? '#/home' : '#/login'}" aria-label="الصفحة الرئيسية">
      <img src="/img/logo.png" alt="شعار قسم الرياضيات" width="48" height="48">
      <span><b>أنشطة قسم الرياضيات</b><small>مدارس الفرسان الأهلية</small></span>
    </a>
    ${entered ? `<nav class="nav" aria-label="التنقل الرئيسي">
      <a href="#/home" class="${r.startsWith('#/home') ? 'on' : ''}">الرئيسية</a>
      ${isTeacher() ? `<a href="#/dashboard" class="${r.startsWith('#/dashboard') ? 'on' : ''}">لوحة التحكم</a>` : `<a href="#/profile" class="${r.startsWith('#/profile') ? 'on' : ''}">حسابي</a>`}
      <a href="#/search" class="${r.startsWith('#/search') ? 'on' : ''}">البحث</a>
    </nav>
    <form class="top-search" role="search" id="top-search">
      ${icon('search', 18)}<input type="search" name="q" placeholder="ابحث عن ملف أو مجلد أو قسم…" aria-label="بحث">
    </form>` : '<span style="flex:1"></span>'}
    <div class="top-actions">
      ${entered ? `<a class="icon-btn mobile-only" href="#/search" aria-label="بحث">${icon('search', 19)}</a>` : ''}
      <button class="icon-btn" id="qr-btn" aria-label="رمز QR للموقع" title="رمز QR للموقع">${icon('qr', 19)}</button>
      <button class="icon-btn theme-btn" id="theme-btn" aria-label="${dark ? 'الوضع الفاتح' : 'الوضع الداكن'}" title="${dark ? 'الوضع الفاتح' : 'الوضع الداكن'}">${icon(dark ? 'sun' : 'moon', 19)}</button>
      ${isTeacher()
        ? `<span class="role-chip ${isMod() ? 'mod' : ''}">${icon('shield', 15)}<span>${isMod() ? 'مشرف ModA' : esc(state.name || 'معلم')}</span></span>
           <a class="icon-btn mobile-only" href="#/dashboard" aria-label="لوحة التحكم">${icon('dashboard', 19)}</a>
           <button class="icon-btn" id="logout-btn" aria-label="تسجيل الخروج" title="تسجيل الخروج">${icon('logout', 19)}</button>`
        : entered ? `<a class="me-chip" href="#/profile" title="حسابي">${avatarHTML(state, 30)}<span>${esc(state.name.split(' ')[0])}</span></a>
           <button class="icon-btn" id="logout-btn" aria-label="تسجيل الخروج" title="تسجيل الخروج">${icon('logout', 19)}</button>` : ''}
    </div></div>`;
  $('#theme-btn').onclick = toggleTheme;
  $('#qr-btn').onclick = showQR;
  $('#logout-btn')?.addEventListener('click', logout);
  $('#top-search')?.addEventListener('submit', (e) => {
    e.preventDefault(); const q = e.target.q.value.trim(); if (q) go(`#/search?q=${encodeURIComponent(q)}`);
  });
}

async function logout() {
  if (Up.isBusy() && !(await confirmDialog({ title: 'رفع قيد التنفيذ', message: 'هناك ملفات قيد الرفع. هل تريد الخروج على أي حال؟', okText: 'خروج' }))) return;
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  state.role = 'guest'; state.name = '';
  toast('تم تسجيل الخروج');
  go('#/login');
}

// ═════════ رمز QR للموقع ═════════
const siteUrl = () => `${location.origin}/`;
function qrSvg(text, cell = 8) {
  const qr = window.qrcode(0, 'M'); qr.addData(text); qr.make();
  return qr.createSvgTag({ cellSize: cell, margin: 2, scalable: true });
}
function showQR() {
  const url = siteUrl();
  const m = modal({
    title: 'رمز QR لموقع القسم', cls: 'mid',
    body: `<div class="m-body qr-body">
      <div class="qr-box" id="qr-box">${qrSvg(url)}</div>
      <p class="qr-hint">امسح الرمز بكاميرا الجوال لفتح الموقع مباشرة</p>
      <bdi class="qr-url" dir="ltr">${esc(url)}</bdi></div>`,
    foot: `<button class="btn" data-copy>${icon('link', 17)} نسخ الرابط</button>
      <button class="btn" data-dl>${icon('download', 17)} تنزيل الصورة</button>
      <button class="btn primary" data-full>${icon('maximize', 17)} عرض كبير</button>`,
  });
  m.el.querySelector('[data-copy]').onclick = async () => {
    try { await navigator.clipboard.writeText(url); toast('تم نسخ رابط الموقع'); } catch { toast(url); }
  };
  m.el.querySelector('[data-dl]').onclick = () => {
    const qr = window.qrcode(0, 'M'); qr.addData(url); qr.make();
    const a = document.createElement('a'); a.href = qr.createDataURL(16, 4); a.download = 'رمز-موقع-قسم-الرياضيات.gif';
    document.body.append(a); a.click(); a.remove();
  };
  m.el.querySelector('[data-full]').onclick = () => {
    m.close();
    const f = modal({ title: 'امسح للدخول إلى موقع قسم الرياضيات', cls: 'wide qr-full',
      body: `<div class="qr-full-body"><div class="qr-box big">${qrSvg(url)}</div>
        <div class="qr-full-side"><img src="/img/logo.png" alt="" width="160" height="160"><h2>أنشطة قسم الرياضيات</h2>
        <p>افتح كاميرا الجوال ووجّهها نحو الرمز</p><bdi class="qr-url" dir="ltr">${esc(url)}</bdi></div></div>` });
    f.el.querySelector('.modal').requestFullscreen?.().catch(() => {});
  };
}

// ═════════ أدوات العرض ═════════
function crumbs(items) {
  return `<nav class="crumbs" aria-label="مسار التنقل">${items.map((it, i) => i === items.length - 1
    ? `<span class="cur" aria-current="page">${esc(it.label)}</span>`
    : `<a href="${it.href}">${i === 0 ? icon('home', 15) : ''}${i === 0 ? '<span class="sr">' + esc(it.label) + '</span>' : esc(it.label)}</a>${icon('chevL', 14)}`).join('')}</nav>`;
}
function pageHead({ ic, title, desc, back, extra = '' }) {
  return `<div class="page-head"><div class="ph-ic">${icon(ic, 30)}</div>
    <div class="grow"><h1>${esc(title)}</h1>${desc ? `<p>${esc(desc)}</p>` : ''}</div>${extra}
    ${back ? `<a class="btn back-btn" href="${back}">${icon('arrowR', 18)}<span class="btn-label">رجوع</span></a>` : ''}</div>`;
}
const countFor = (f) => state.counts.filter((c) => Object.entries(f).every(([k, v]) => c[k] === v)).reduce((s, c) => s + c.files, 0);
async function loadCounts() { try { state.counts = (await api('/api/counts')).counts; } catch { state.counts = []; } }
const skeletonGrid = (n, h = 170) => `<div class="grid cats">${Array.from({ length: n }, () => `<div class="skeleton" style="height:${h}px"></div>`).join('')}</div>`;

// ═════════ صفحة الدخول ═════════
function viewLogin(params) {
  const mode = params.get('teacher') === '1' ? 'teacher' : params.get('student') || '';
  main.innerHTML = `<div class="container login-wrap"><div class="login">
    <div class="login-art">
      <div class="disc"><img src="/img/logo.png" alt="شعار أنشطة قسم الرياضيات"></div>
      <h1>أنشطة قسم الرياضيات</h1>
      <p>منصة تعليمية تجمع مصادر الرياضيات للصفوف الثلاثة والقدرات والتحصيلي وأعمال الطلاب في مكان واحد.</p>
    </div>
    <div class="login-form">
      <div><h2>مرحبًا بك 👋</h2><p class="muted">اختر طريقة الدخول للمتابعة</p></div>
      <button class="choice stu" id="stu" aria-expanded="false">
        <span class="c-ic">${icon('graduation', 26)}</span>
        <span><b>دخول الطلاب</b><span>سجّل الدخول بحسابك، أو أنشئ حسابًا جديدًا</span></span>${icon('chevL', 20)}
      </button>
      <div class="pw-box" id="stu-box" hidden>
        <div class="tabs" role="tablist">
          <button type="button" role="tab" data-tab="login">تسجيل الدخول</button>
          <button type="button" role="tab" data-tab="register">إنشاء حساب جديد</button>
        </div>
        <form id="stu-login" class="stack-form">
          <div class="field"><label for="sl-g">الصف</label><select class="input" id="sl-g" required>
            <option value="" disabled selected>اختر صفك</option>${Object.entries(GRADE_NAMES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
          <div class="field"><label for="sl-n">الاسم الكامل <span class="muted small">(كما كتبته عند التسجيل)</span></label><input class="input" id="sl-n" autocomplete="name" required placeholder="مثال: أحمد محمد العتيبي"></div>
          <div class="field"><label for="sl-p">كلمة المرور</label><input class="input" id="sl-p" type="password" autocomplete="current-password" required></div>
          <div class="form-error" role="alert"></div>
          <button class="btn green" type="submit">${icon('key', 18)} دخول</button>
          <p class="muted small">ليس لديك حساب؟ <a href="#" data-go="register">أنشئ حسابًا الآن</a></p>
        </form>
        <form id="stu-reg" class="stack-form" hidden>
          <div class="field"><label for="sr-n">اسمك الحقيقي الكامل <span class="muted small">(الاسم الثلاثي على الأقل)</span></label><input class="input" id="sr-n" autocomplete="name" required maxlength="80" placeholder="مثال: أحمد محمد العتيبي"></div>
          <div class="field"><label for="sr-g">الصف</label><select class="input" id="sr-g" required>
            <option value="" disabled selected>اختر صفك</option>${Object.entries(GRADE_NAMES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
          <div class="field"><label for="sr-p">كلمة المرور <span class="muted small">(٦ أحرف على الأقل)</span></label><input class="input" id="sr-p" type="password" autocomplete="new-password" minlength="6" required></div>
          <div class="field"><label for="sr-p2">تأكيد كلمة المرور</label><input class="input" id="sr-p2" type="password" autocomplete="new-password" minlength="6" required></div>
          <p class="muted small hint">${icon('info', 14)} ستسجّل الدخول لاحقًا باسمك وصفّك وكلمة المرور، فاحفظها جيدًا.</p>
          <div class="form-error" role="alert"></div>
          <button class="btn green" type="submit">${icon('check', 18)} إنشاء الحساب والدخول</button>
          <p class="muted small">لديك حساب؟ <a href="#" data-go="login">سجّل الدخول</a></p>
        </form>
      </div>
      <button class="choice" id="tea" aria-expanded="false">
        <span class="c-ic">${icon('teacher', 26)}</span>
        <span><b>دخول المعلمين</b><span>إدارة الملفات والمجلدات ورفع المحتوى</span></span>${icon('lock', 20)}
      </button>
      <form class="pw-box" id="pw-form" hidden>
        <div class="field"><label for="pw">كلمة مرور المعلمين</label>
          <div class="pw-row"><input class="input" id="pw" type="password" autocomplete="current-password" required placeholder="أدخل كلمة المرور">
          <button type="button" class="btn sm ghost" id="pw-eye" aria-label="إظهار كلمة المرور">${icon('eye', 18)}</button></div></div>
        <div class="form-error" id="pw-err" role="alert"></div>
        <button class="btn primary" type="submit">${icon('key', 18)} تسجيل الدخول</button>
        <button type="button" class="mod-link" id="mod-open">${icon('shield', 15)} دخول المشرف ModA</button>
      </form>
      <div class="pw-box tacc-box" id="tacc-box" hidden>
        <div class="tacc-ok">${icon('check', 16)} كلمة مرور المعلمين صحيحة — الآن ادخل بحسابك الخاص</div>
        <div class="tabs" role="tablist">
          <button type="button" role="tab" data-ttab="login">دخول بحسابي</button>
          <button type="button" role="tab" data-ttab="register">إنشاء حساب معلم</button>
        </div>
        <form id="tl-form" class="stack-form">
          <div class="field"><label for="tl-u">اسم المستخدم</label><input class="input" id="tl-u" autocomplete="username" dir="ltr" required></div>
          <div class="field"><label for="tl-p">كلمة المرور</label><input class="input" id="tl-p" type="password" autocomplete="current-password" required></div>
          <div class="form-error" role="alert"></div>
          <button class="btn primary" type="submit">${icon('key', 18)} دخول</button>
          <p class="muted small">أول مرة؟ <a href="#" data-tgo="register">أنشئ حساب معلم</a></p>
        </form>
        <form id="tr-form" class="stack-form" hidden>
          <div class="field"><label for="tr-n">اسمك كما يظهر للطلاب</label><input class="input" id="tr-n" required maxlength="60" placeholder="مثال: أ. محمد العتيبي"></div>
          <div class="field"><label for="tr-u">اسم المستخدم <span class="muted small">(حروف إنجليزية أو أرقام)</span></label><input class="input" id="tr-u" autocomplete="username" dir="ltr" required placeholder="m.alotaibi"></div>
          <div class="field"><label for="tr-p">كلمة المرور <span class="muted small">(٦ أحرف على الأقل)</span></label><input class="input" id="tr-p" type="password" autocomplete="new-password" minlength="6" required></div>
          <div class="field"><label for="tr-p2">تأكيد كلمة المرور</label><input class="input" id="tr-p2" type="password" autocomplete="new-password" minlength="6" required></div>
          <p class="muted small hint">${icon('info', 14)} ما تضيفه من ملفات وروابط واختبارات يكون باسمك، ولا يستطيع معلم آخر حذفه.</p>
          <div class="form-error" role="alert"></div>
          <button class="btn primary" type="submit">${icon('check', 18)} إنشاء الحساب والدخول</button>
          <p class="muted small">لديك حساب؟ <a href="#" data-tgo="login">ادخل بحسابك</a></p>
        </form>
      </div>
      <form class="pw-box mod-box" id="mod-form" hidden>
        <div class="mod-title">${icon('shield', 20)} <b>دخول المشرف ModA</b></div>
        <div class="field"><label for="mpw">كلمة مرور المشرف</label><input class="input" id="mpw" type="password" autocomplete="current-password" required></div>
        <div class="form-error" role="alert"></div>
        <button class="btn mod-btn" type="submit">${icon('shield', 18)} دخول كمشرف</button>
        <button type="button" class="mod-link" id="mod-close">${icon('arrowR', 15)} رجوع لدخول المعلمين</button>
      </form>
    </div></div></div>`;
  $('#mod-open').onclick = () => { $('#pw-form').hidden = true; $('#mod-form').hidden = false; focusSoon(() => $('#mpw')); };
  $('#mod-close').onclick = () => { $('#mod-form').hidden = true; $('#pw-form').hidden = false; };

  const open = (which, tab = 'login') => {
    $('#stu-box').hidden = which !== 'student'; $('#pw-form').hidden = which !== 'teacher' || state.role === 'gate'; $('#mod-form').hidden = true;
    $('#tacc-box').hidden = which !== 'teacher' || state.role !== 'gate';
    $('#stu').classList.toggle('on', which === 'student'); $('#tea').classList.toggle('on', which === 'teacher');
    $('#stu').setAttribute('aria-expanded', which === 'student'); $('#tea').setAttribute('aria-expanded', which === 'teacher');
    if (which === 'student') {
      $$('.tabs [data-tab]').forEach((b) => { b.classList.toggle('on', b.dataset.tab === tab); b.setAttribute('aria-selected', b.dataset.tab === tab); });
      $('#stu-login').hidden = tab !== 'login'; $('#stu-reg').hidden = tab !== 'register';
      focusSoon(() => (tab === 'login' ? $('#sl-g') : $('#sr-n')));
    } else if (which === 'teacher' && state.role === 'gate') {
      $$('[data-ttab]').forEach((b) => { b.classList.toggle('on', b.dataset.ttab === tab); b.setAttribute('aria-selected', b.dataset.ttab === tab); });
      $('#tl-form').hidden = tab !== 'login'; $('#tr-form').hidden = tab !== 'register';
      focusSoon(() => (tab === 'login' ? $('#tl-u') : $('#tr-n')));
    } else if (which === 'teacher') focusSoon(() => $('#pw'));
  };
  $$('[data-ttab]').forEach((b) => b.onclick = () => open('teacher', b.dataset.ttab));
  $$('[data-tgo]').forEach((a) => a.onclick = (e) => { e.preventDefault(); open('teacher', a.dataset.tgo); });
  $('#stu').onclick = () => open('student');
  $('#tea').onclick = () => open('teacher');
  $$('.tabs [data-tab]').forEach((b) => b.onclick = () => open('student', b.dataset.tab));
  $$('[data-go]').forEach((a) => a.onclick = (e) => { e.preventDefault(); open('student', a.dataset.go); });
  $('#pw-eye').onclick = () => { const i = $('#pw'); i.type = i.type === 'password' ? 'text' : 'password'; };
  if (mode === 'teacher' || state.role === 'gate') open('teacher'); else if (mode) open('student', mode);

  const submit = (form, fn) => form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]'); const errEl = form.querySelector('.form-error');
    btn.disabled = true; errEl.textContent = '';
    try { await fn(); } catch (err) { errEl.textContent = err.message; btn.disabled = false; }
  };
  submit($('#stu-login'), async () => {
    if (!$('#sl-g').value) throw new Error('يرجى اختيار الصف.');
    const r = await api('/api/students/login', { method: 'POST', body: { grade: $('#sl-g').value, name: $('#sl-n').value, password: $('#sl-p').value } });
    await refreshMe(); toast(`أهلًا ${r.name}`); go('#/home');
  });
  submit($('#stu-reg'), async () => {
    if ($('#sr-p').value !== $('#sr-p2').value) throw new Error('كلمتا المرور غير متطابقتين.');
    if (!$('#sr-g').value) throw new Error('يرجى اختيار الصف.');
    const r = await api('/api/students/register', { method: 'POST', body: { name: $('#sr-n').value, grade: $('#sr-g').value, password: $('#sr-p').value } });
    await refreshMe(); toast('تم إنشاء حسابك بنجاح 🎉'); go('#/home');
  });
  submit($('#pw-form'), async () => {
    try { await api('/api/auth/login', { method: 'POST', body: { password: $('#pw').value } }); }
    catch (e) { $('#pw').select(); throw e; }
    state.role = 'gate'; open('teacher');
  });
  submit($('#tl-form'), async () => {
    const r = await api('/api/teachers/login', { method: 'POST', body: { username: $('#tl-u').value, password: $('#tl-p').value } });
    await refreshMe(); toast(`أهلًا ${r.name}`); go('#/dashboard');
  });
  submit($('#tr-form'), async () => {
    if ($('#tr-p').value !== $('#tr-p2').value) throw new Error('كلمتا المرور غير متطابقتين.');
    const r = await api('/api/teachers/register', { method: 'POST', body: { name: $('#tr-n').value, username: $('#tr-u').value, password: $('#tr-p').value } });
    await refreshMe(); toast(`تم إنشاء حسابك، أهلًا ${r.name} 🎉`); go('#/dashboard');
  });
  submit($('#mod-form'), async () => {
    try { await api('/api/auth/mod-login', { method: 'POST', body: { password: $('#mpw').value } }); }
    catch (e) { $('#mpw').select(); throw e; }
    await refreshMe(); toast('أهلًا بك أيها المشرف'); go('#/dashboard');
  });
}

// ═════════ الصفحة الرئيسية ═════════
async function viewHome() {
  const total = () => countFor({});
  main.innerHTML = `<div class="container">
    <section class="hero"><div class="hero-grid">
      <div>
        <span class="eyebrow"><i></i>${isTeacher() ? 'أهلًا بك أستاذنا الكريم' : `أهلًا ${esc(state.name)}`}</span>
        <h1>كل مصادر <em>الرياضيات</em><br>في مكان واحد</h1>
        <p>كتب، أدلة، أوراق عمل، اختبارات، ملخصات، ومذكرات القدرات والتحصيلي — مرتبة حسب الصف والفصل الدراسي.</p>
        <form class="hero-search" id="hero-search" role="search">
          <input name="q" type="search" placeholder="ابحث مثلًا: أوراق عمل، الوحدة الأولى…" aria-label="ابحث في المنصة">
          <button class="btn">${icon('search', 18)}<span class="btn-label">بحث</span></button>
        </form>
        <div class="hero-stats" id="hero-stats"></div>
      </div>
      <div class="hero-art" aria-hidden="true"><span class="orbit"></span><div class="disc"><img src="/img/logo.png" alt=""></div></div>
    </div></section>
    <div class="section-title"><h2>الأقسام الرئيسية</h2></div>
    <div class="grid cols-3">${visibleSections().map((s, i) => `
      <a class="card big ${i % 2 ? 'alt' : ''}" href="${href('s', s.id)}" style="--i:${i}">
        <span class="c-ic">${icon(s.icon, 30)}</span>
        <h3>${esc(s.title)}</h3><p>${esc(s.desc)}</p>
        <div class="c-foot"><span class="pill" data-count="${s.id}">${icon('fileText', 14)} …</span><span class="go">${icon('chevL', 18)}</span></div>
      </a>`).join('')}</div>
    <div id="recent-wrap"></div>
  </div>`;
  $('#hero-search').onsubmit = (e) => { e.preventDefault(); const q = e.target.q.value.trim(); go(`#/search${q ? '?q=' + encodeURIComponent(q) : ''}`); };
  await Promise.all([loadCounts(), loadWorkCounts()]);
  $$('[data-count]').forEach((el) => {
    el.innerHTML = el.dataset.count === 'student-work'
      ? `${icon('work', 14)} ${num(workCount({}) - workCount({ category: 'featured' }))} ${isTeacher() ? 'عمل' : 'من أعمالك'}`
      : `${icon('fileText', 14)} ${num(countFor({ section: el.dataset.count }))} ملف`;
  });
  $('#hero-stats').innerHTML = `<div><b>${num(visibleSections().length)}</b><span>أقسام متاحة لك</span></div>
    <div><b>${num(2)}</b><span>فصول دراسية</span></div><div><b>${num(total())}</b><span>ملف تعليمي</span></div>`;
  try {
    const { items } = await api('/api/recent?limit=8');
    if (items.length) {
      $('#recent-wrap').innerHTML = `<div class="section-title" style="margin-top:34px"><h2>أُضيف حديثًا</h2></div>
        <div class="results">${items.map((n, i) => resultRow(n, i)).join('')}</div>`;
      bindResults($('#recent-wrap'), items);
    }
  } catch {}
}

// ═════════ صفحة القسم: الفصلان الدراسيان ═════════
async function viewSection(sId) {
  const s = sec(sId); if (!s) return notFound();
  if (!canSeeSection(sId)) return notAllowed();
  main.innerHTML = `<div class="container">
    ${crumbs([{ label: 'الرئيسية', href: '#/home' }, { label: s.title }])}
    ${pageHead({ ic: s.icon, title: s.title, desc: 'اختر الفصل الدراسي لعرض المحتوى', back: '#/home' })}
    <div class="grid cols-2">${state.semesters.map((m, i) => `
      <a class="card big ${i ? 'alt' : ''}" href="${href('s', s.id, m.id)}" style="--i:${i}">
        <span class="sem-num" aria-hidden="true">${SEM_DIGIT[m.id]}</span>
        <span class="c-ic">${icon('calendar', 30)}</span>
        <h3>${esc(m.title)}</h3><p>${esc(s.categories.length)} تصنيفات: ${esc(s.categories.slice(0, 3).map((c) => c.title).join('، '))}${s.categories.length > 3 ? '…' : ''}</p>
        <div class="c-foot"><span class="pill" data-count="${m.id}">…</span><span class="go">${icon('chevL', 18)}</span></div>
      </a>`).join('')}</div></div>`;
  await Promise.all([loadCounts(), loadWorkCounts()]);
  $$('[data-count]').forEach((el) => {
    el.innerHTML = s.id === 'student-work'
      ? `${icon('work', 14)} ${num(workCount({ semester: el.dataset.count }) - workCount({ semester: el.dataset.count, category: 'featured' }))} عمل`
      : `${icon('fileText', 14)} ${num(countFor({ section: s.id, semester: el.dataset.count }))} ملف`;
  });
}

// ═════════ صفحة الفصل: التصنيفات ═════════
async function viewSemester(sId, mId) {
  const s = sec(sId); const m = sem(mId); if (!s || !m) return notFound();
  if (!canSeeSection(sId)) return notAllowed();
  main.innerHTML = `<div class="container">
    ${crumbs([{ label: 'الرئيسية', href: '#/home' }, { label: s.title, href: href('s', s.id) }, { label: m.title }])}
    ${pageHead({ ic: s.icon, title: `${s.title} — ${m.short}`, desc: 'اختر التصنيف لعرض الملفات والمجلدات', back: href('s', s.id) })}
    <div class="grid cats">${s.categories.map((c, i) => `
      <a class="card ${i % 3 === 1 ? 'alt' : ''}" href="${href('s', s.id, m.id, c.id)}" style="--i:${i}">
        <span class="c-ic">${icon(c.icon, 26)}</span><h3>${esc(c.title)}</h3><p>${esc(c.desc)}</p>
        <div class="c-foot"><span class="pill" data-count="${c.id}">…</span><span class="go">${icon('chevL', 16)}</span></div>
      </a>`).join('')}</div></div>`;
  if (sId === 'student-work') {
    await loadWorkCounts();
    $$('[data-count]').forEach((el) => { el.textContent = `${num(workCount({ semester: m.id, category: el.dataset.count }))} عمل`; });
    return;
  }
  await loadCounts();
  let qc = [];
  try { qc = (await api('/api/quiz-counts')).counts; } catch {}
  $$('[data-count]').forEach((el) => {
    const q = qc.find((x) => x.section === s.id && x.semester === m.id && x.category === el.dataset.count)?.quizzes || 0;
    el.innerHTML = `${num(countFor({ section: s.id, semester: m.id, category: el.dataset.count }))} ملف${q ? ` · ${num(q)} اختبار` : ''}`;
  });
}

// ═════════ متصفح الملفات ═════════
let browserCtx = null;
const canEdit = (n) => isTeacher() && n.mine; // المعلم يعدّل ويحذف ما أضافه فقط، والمشرف كل شيء
const byLine = (n) => (isTeacher() && n.owner ? ` · ${n.mine && !isMod() ? 'أضفته أنت' : 'أضافه ' + esc(n.owner)}` : '');
const linkHost = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return 'رابط'; } };
const itemSub = (n) => (n.type === 'folder' ? `مجلد · ${num(n.stats?.files)} ملف` : n.type === 'link' ? `رابط · <bdi>${esc(linkHost(n.url))}</bdi>` : `${esc((n.ext || '').toUpperCase())} · ${size(n.size)}`);
async function viewBrowser(sId, mId, cId, folderId) {
  const s = sec(sId); const m = sem(mId); const c = cat(sId, cId); if (!s || !m || !c) return notFound();
  if (!canSeeSection(sId)) return notAllowed();
  const loc = { section: sId, semester: mId, category: cId };
  const base = href('s', sId, mId, cId);
  const viewKey = `md-view-${sId === 'student-work' ? 'gallery' : 'files'}`;
  let mode = store.get(viewKey) || (sId === 'student-work' ? 'grid' : 'list');
  main.innerHTML = `<div class="container"><div id="b-top"></div>${skeletonGrid(1, 260)}</div>`;

  let data;
  try { data = await api(`/api/nodes?section=${sId}&semester=${mId}&category=${cId}${folderId ? '&parent=' + folderId : ''}`); }
  catch (e) { if (e.status === 404) return notFound('المجلد غير موجود، ربما تم حذفه أو نقله.'); throw e; }

  const trail = [{ label: 'الرئيسية', href: '#/home' }, { label: s.title, href: href('s', sId) }, { label: m.short, href: href('s', sId, mId) },
    { label: c.title, href: base }, ...data.breadcrumb.map((b) => ({ label: b.name, href: `${base}/${b.id}` }))];
  const parentHref = data.breadcrumb.length > 1 ? `${base}/${data.breadcrumb[data.breadcrumb.length - 2].id}` : data.breadcrumb.length ? base : href('s', sId, mId);
  const here = data.folder ? data.folder.name : c.title;
  browserCtx = { loc, parentId: folderId ? Number(folderId) : null, label: `${c.title} · ${m.short}${data.folder ? ' · ' + data.folder.name : ''}` };

  const render = (filter = '') => {
    const f = filter.trim().toLowerCase();
    const items = f ? data.items.filter((n) => n.name.toLowerCase().includes(f)) : data.items;
    const box = $('#b-items');
    if (!data.items.length) {
      box.innerHTML = `<div class="files"><div class="empty"><div class="e-ic">${icon('folderOpen', 36)}</div>
        <h3>لا يوجد محتوى هنا بعد</h3><p>${isTeacher() ? 'ابدأ برفع الملفات أو المجلدات، أو أنشئ مجلدًا جديدًا.' : 'سيضيف المعلمون المحتوى قريبًا بإذن الله.'}</p></div></div>
        ${isTeacher() ? dropzoneHTML() : ''}`;
    } else if (!items.length) {
      box.innerHTML = `<div class="files"><div class="empty"><div class="e-ic">${icon('search', 32)}</div><h3>لا توجد نتائج مطابقة</h3></div></div>`;
    } else if (mode === 'grid') {
      box.innerHTML = `<div class="gallery">${items.map((n, i) => `
        <div class="tile ${selected.has(n.id) ? 'picked' : ''}" data-id="${n.id}" style="--i:${i}" tabindex="0" role="button" aria-label="${esc(n.name)}">
          ${canEdit(n) ? `<label class="pick" title="تحديد"><input type="checkbox" data-pick="${n.id}" ${selected.has(n.id) ? 'checked' : ''} aria-label="تحديد ${esc(n.name)}"></label>` : ''}
          <div class="thumb">${isImage(n) ? `<img loading="lazy" src="/api/files/${n.id}/view" alt="${esc(n.name)}">` : n.type === 'link' && n.hasCover ? `<img loading="lazy" src="/api/nodes/${n.id}/cover?v=${esc(n.updatedAt)}" alt="${esc(n.name)}">` : fileTypeBadge(n, true)}
            ${n.type === 'link' ? `<span class="link-badge">${icon('external', 14)} فتح</span>` : ''}</div>
          <div class="t-info"><div><b title="${esc(n.name)}">${fname(n.name)}</b>
            <small>${n.type === 'folder' ? `${num(n.stats?.files)} ملف` : n.type === 'link' ? `<bdi>${esc(linkHost(n.url))}</bdi>` : size(n.size)}${byLine(n)}</small></div>
            ${canEdit(n) ? `<button class="kebab del" data-del="${n.id}" aria-label="حذف ${esc(n.name)}" title="حذف">${icon('trash', 17)}</button>` : ''}
            <button class="kebab" data-menu="${n.id}" aria-label="خيارات ${esc(n.name)}">${icon('more', 18)}</button></div>
        </div>`).join('')}</div>${isTeacher() ? dropzoneHTML() : ''}`;
    } else {
      box.innerHTML = `<div class="files ${isTeacher() ? 'can-pick' : ''}" role="table" aria-label="محتويات ${esc(here)}">
        <div class="f-head" role="row">${isTeacher() ? (!items.some(canEdit) ? '<span class="pick-cell"></span>' : '') + (items.some(canEdit) ? `<label class="pick-cell"><input type="checkbox" id="pick-all" aria-label="تحديد الكل" ${items.some(canEdit) && items.filter(canEdit).every((n) => selected.has(n.id)) ? 'checked' : ''}></label>` : '') : ''}<span>الاسم</span><span>الحجم</span><span>تاريخ الإضافة</span><span></span></div>
        ${items.map((n, i) => `<div class="f-row ${selected.has(n.id) ? 'picked' : ''}" data-id="${n.id}" style="--i:${i}" role="row" tabindex="0">
          ${isTeacher() ? (canEdit(n) ? `<label class="pick-cell" title="تحديد"><input type="checkbox" data-pick="${n.id}" ${selected.has(n.id) ? 'checked' : ''} aria-label="تحديد ${esc(n.name)}"></label>` : '<span class="pick-cell"></span>') : ''}
          <div class="f-name">${fileTypeBadge(n)}<div style="min-width:0"><b title="${esc(n.name)}">${fname(n.name)}</b>
            <small>${itemSub(n)}${byLine(n)}</small></div></div>
          <span class="f-meta num">${n.type === 'folder' ? size(n.stats?.size) : n.type === 'link' ? '—' : size(n.size)}</span>
          <span class="f-meta">${date(n.createdAt)}</span>
          <span class="row-acts">${canEdit(n) ? `<button class="kebab del" data-del="${n.id}" aria-label="حذف ${esc(n.name)}" title="حذف">${icon('trash', 17)}</button>` : ''}
          <button class="kebab" data-menu="${n.id}" aria-label="خيارات ${esc(n.name)}">${icon('more', 18)}</button></span>
        </div>`).join('')}</div>${isTeacher() ? dropzoneHTML() : ''}`;
    }
    bindDropzone();
    updateBulk();
  };
  const selected = new Set();
  const visibleItems = () => { const f = ($('#b-filter')?.value || '').trim().toLowerCase(); return (f ? data.items.filter((n) => n.name.toLowerCase().includes(f)) : data.items).filter(canEdit); };
  function updateBulk() {
    const bar = $('#bulk'); if (!bar) return;
    bar.hidden = !selected.size;
    $('#bulk-n').textContent = `تم تحديد ${num(selected.size)}`;
    const all = $('#pick-all'); if (all) { const v = visibleItems(); all.checked = v.length > 0 && v.every((n) => selected.has(n.id)); all.indeterminate = selected.size > 0 && !all.checked; }
  }
  function setPick(id, on) {
    on ? selected.add(id) : selected.delete(id);
    $$(`[data-id="${id}"]`).forEach((el) => el.classList.toggle('picked', on));
    $$(`[data-pick="${id}"]`).forEach((el) => { el.checked = on; });
    updateBulk();
  }

  main.innerHTML = `<div class="container">
    ${crumbs(trail)}
    ${pageHead({ ic: data.folder ? 'folderOpen' : c.icon, title: here, desc: `${s.title} · ${m.title}`, back: parentHref })}
    ${c.quizzes && !folderId ? '<div id="quiz-box"></div><h2 class="files-title">الملفات والمجلدات</h2>' : ''}
    <div class="toolbar">
      ${isTeacher() ? `
        <button class="btn sm primary" id="b-upload">${icon('upload', 17)}<span class="btn-label">رفع ملفات</span></button>
        <button class="btn sm green" id="b-upfolder">${icon('folderUp', 17)}<span class="btn-label">رفع مجلد</span></button>
        <button class="btn sm" id="b-newfolder">${icon('folderPlus', 17)}<span class="btn-label">مجلد جديد</span></button>
        <button class="btn sm" id="b-link">${icon('link', 17)}<span class="btn-label">إضافة رابط</span></button>
        <button class="btn sm" id="b-pickall" title="تحديد الكل">${icon('check', 17)}<span class="btn-label">تحديد الكل</span></button>
        <input type="file" id="in-files" multiple accept="${Up.ACCEPT_ATTR}" hidden>
        <input type="file" id="in-folder" webkitdirectory directory multiple hidden>` : `<span class="pill">${icon('eye', 14)} وضع التصفح</span>`}
      <span class="sp"></span>
      <label class="filter">${icon('search', 16)}<input id="b-filter" type="search" placeholder="تصفية هذا المجلد…" aria-label="تصفية"></label>
      <div class="seg" role="group" aria-label="طريقة العرض">
        <button data-mode="list" class="${mode === 'list' ? 'on' : ''}" aria-label="عرض قائمة">${icon('list', 17)}</button>
        <button data-mode="grid" class="${mode === 'grid' ? 'on' : ''}" aria-label="عرض شبكي">${icon('grid', 17)}</button>
      </div>
    </div>
    ${isTeacher() ? `<div class="bulk" id="bulk" hidden><b id="bulk-n"></b><span class="sp"></span>
      <button class="btn sm" id="bulk-clear">${icon('x', 16)} إلغاء التحديد</button>
      <button class="btn sm danger" id="bulk-del">${icon('trash', 16)} حذف المحدد</button></div>` : ''}
    <div id="b-items"></div></div>`;
  render();
  if (c.quizzes && !folderId) quizPanel($('#quiz-box'), loc);

  $('#b-filter').oninput = (e) => render(e.target.value);
  $$('.seg button').forEach((b) => b.onclick = () => {
    mode = b.dataset.mode; store.set(viewKey, mode);
    $$('.seg button').forEach((x) => x.classList.toggle('on', x === b)); render($('#b-filter').value);
  });
  const itemById = (id) => data.items.find((n) => n.id === Number(id));
  $('#b-items').addEventListener('change', (e) => {
    if (e.target.id === 'pick-all') { visibleItems().forEach((n) => setPick(n.id, e.target.checked)); return; }
    const pk = e.target.closest('[data-pick]'); if (pk) setPick(Number(pk.dataset.pick), pk.checked);
  });
  $('#b-items').addEventListener('click', (e) => {
    if (e.target.closest('.pick, .pick-cell')) { e.stopPropagation(); return; }
    const del = e.target.closest('[data-del]');
    if (del) { e.stopPropagation(); return remove(itemById(del.dataset.del)); }
    const k = e.target.closest('[data-menu]');
    if (k) { e.stopPropagation(); return itemMenu(k, itemById(k.dataset.menu)); }
    const row = e.target.closest('[data-id]'); if (row) openItem(itemById(row.dataset.id));
  });
  $('#b-items').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.target.closest('[data-menu]')) return;
    const row = e.target.closest('[data-id]'); if (row) openItem(itemById(row.dataset.id));
  });

  if (isTeacher()) {
    $('#bulk-clear').onclick = () => [...selected].forEach((id) => setPick(id, false));
    $('#b-pickall').onclick = () => { const v = visibleItems(); const all = v.length && v.every((n) => selected.has(n.id)); v.forEach((n) => setPick(n.id, !all)); };
    $('#bulk-del').onclick = async () => {
      const items = data.items.filter((n) => selected.has(n.id));
      const folders = items.filter((n) => n.type === 'folder').length;
      const ok = await confirmDialog({ title: 'حذف العناصر المحددة', danger: true, okText: `حذف ${num(items.length)} عنصر`,
        message: `سيتم حذف ${num(items.length)} عنصر نهائيًا${folders ? ` (منها ${num(folders)} مجلد بكل محتوياته)` : ''}. لا يمكن التراجع عن هذه العملية.` });
      if (!ok) return;
      try { const r = await api('/api/nodes/delete', { method: 'POST', body: { ids: items.map((n) => n.id) } }); toast(`تم حذف ${num(r.deleted)} عنصر`); refresh(); }
      catch (e) { toast(e.message, 'err'); }
    };
  }
  function openItem(n) { if (n.type === 'folder') go(`${base}/${n.id}`); else if (n.type === 'link') openLink(n); else preview(n); }

  if (isTeacher()) {
    const target = () => ({ ...loc, parentId: browserCtx.parentId, label: browserCtx.label });
    $('#b-upload').onclick = () => $('#in-files').click();
    $('#b-upfolder').onclick = () => $('#in-folder').click();
    $('#in-files').onchange = (e) => { Up.enqueue(Up.entriesFromInput(e.target), target()); e.target.value = ''; };
    $('#in-folder').onchange = (e) => {
      const entries = Up.entriesFromInput(e.target);
      if (!entries.length) toast('المجلد المختار فارغ', 'err'); else Up.enqueue(entries, target());
      e.target.value = '';
    };
    $('#b-link').onclick = () => linkDialog(null, { ...loc, parentId: browserCtx.parentId });
    $('#b-newfolder').onclick = () => promptDialog({
      title: 'مجلد جديد', label: 'اسم المجلد', value: 'مجلد جديد', okText: 'إنشاء',
      action: async (name) => { await api('/api/folders', { method: 'POST', body: { ...loc, parentId: browserCtx.parentId, name } }); toast('تم إنشاء المجلد'); refresh(); },
    });
  }
}

function dropzoneHTML() {
  return `<div class="dropzone" id="dz">${icon('uploadCloud', 34, 'dz-ic')}<strong>اسحب الملفات أو المجلدات وأفلتها هنا</strong>
    <span>الأنواع المدعومة: PDF · Word · PowerPoint · الصور (PNG، JPG، WEBP)</span></div>`;
}
function bindDropzone() {
  const dz = $('#dz'); if (!dz) return;
  dz.onclick = () => $('#in-files')?.click();
}

// السحب والإفلات على مستوى الصفحة
let dragDepth = 0;
const canDrop = () => isTeacher() && browserCtx && location.hash.startsWith('#/s/') && location.hash.split('?')[0].split('/').length >= 5;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
addEventListener('dragenter', (e) => { if (!canDrop() || !hasFiles(e)) return; e.preventDefault(); dragDepth++; $('#drop-overlay').hidden = false; });
addEventListener('dragover', (e) => { if (!canDrop() || !hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#drop-overlay').hidden = true; } });
addEventListener('drop', async (e) => {
  dragDepth = 0; $('#drop-overlay').hidden = true;
  if (!canDrop() || !hasFiles(e)) return;
  e.preventDefault();
  const { files, emptyDirs } = await Up.entriesFromDrop(e.dataTransfer);
  if (!files.length && !emptyDirs.length) return toast('لم يتم العثور على ملفات', 'err');
  Up.enqueue(files, { ...browserCtx.loc, parentId: browserCtx.parentId, label: browserCtx.label }, emptyDirs);
});
$('#drop-overlay .drop-ic').innerHTML = icon('uploadCloud', 56);

let refreshTimer = 0;
function refresh() { clearTimeout(refreshTimer); refreshTimer = setTimeout(route, 120); }
Up.setOnBatchDone(() => { if (location.hash.startsWith('#/s/') || location.hash.startsWith('#/dashboard')) refresh(); });

// ═════════ قائمة الإجراءات لكل عنصر ═════════
function itemMenu(anchor, n) {
  const items = [];
  if (n.type === 'folder') items.push({ icon: 'folderOpen', label: 'فتح', run: () => go(`${href('s', n.section, n.semester, n.category)}/${n.id}`) });
  else if (n.type === 'link') {
    items.push({ icon: 'external', label: 'فتح الرابط', run: () => openLink(n) });
    items.push({ icon: 'copy', label: 'نسخ الرابط', run: () => copyText(n.url) });
  } else {
    items.push({ icon: 'eye', label: 'معاينة', run: () => preview(n) });
    items.push({ icon: 'download', label: 'تنزيل', run: () => download(n) });
  }
  if (canEdit(n)) {
    items.push('-',
      n.type === 'link' ? { icon: 'edit', label: 'تعديل الرابط', run: () => linkDialog(n) } : { icon: 'edit', label: 'إعادة تسمية', run: () => rename(n) },
      { icon: 'move', label: 'نقل إلى…', run: () => pickLocation(n, 'move') },
      { icon: 'copy', label: 'نسخ إلى…', run: () => pickLocation(n, 'copy') },
      '-', { icon: 'trash', label: 'حذف', danger: true, run: () => remove(n) });
  } else if (isTeacher()) {
    items.push('-', { icon: 'copy', label: 'نسخ إلى…', run: () => pickLocation(n, 'copy') });
    if (n.owner) items.push({ icon: 'lock', label: `من إضافة ${n.owner}`, run: () => toast(`لا يمكنك تعديل أو حذف ما أضافه ${n.owner}.`, 'err') });
  }
  popMenu(anchor, items);
}
function openLink(n) {
  const w = window.open(n.url, '_blank', 'noopener');
  if (!w) location.href = n.url; // إن منع المتصفح النوافذ المنبثقة
}
function copyText(t) {
  const done = () => toast('تم نسخ الرابط');
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(t).then(done, () => prompt('انسخ الرابط:', t));
  else prompt('انسخ الرابط:', t);
}
// نافذة إضافة/تعديل رابط: اسم + صورة + رابط
function linkDialog(n, target) {
  let file = null; let removeCover = false;
  const coverSrc = () => (file ? URL.createObjectURL(file) : n?.hasCover && !removeCover ? `/api/nodes/${n.id}/cover?v=${encodeURIComponent(n.updatedAt)}` : '');
  const m = modal({
    title: n ? 'تعديل الرابط' : 'إضافة رابط',
    body: `<form id="lk" class="stack-form" novalidate>
      <div class="field"><label for="lk-n">الاسم</label><input class="input" id="lk-n" required maxlength="200" placeholder="مثال: كتاب الرياضيات - الفصل الأول" value="${esc(n?.name || '')}"></div>
      <div class="field"><label for="lk-u">الرابط</label><input class="input" id="lk-u" dir="ltr" required placeholder="https://drive.google.com/…" value="${esc(n?.url || '')}"></div>
      <div class="field"><label>الصورة <span class="muted small">(اختيارية — تظهر للطلاب ويفتح الرابط عند الضغط عليها)</span></label>
        <div class="lk-cover"><div class="lk-prev" id="lk-prev"></div>
          <div class="lk-btns"><label class="btn sm">${icon('image', 16)} اختيار صورة<input type="file" id="lk-f" accept="image/png,image/jpeg,image/webp" hidden></label>
          <button type="button" class="btn sm ghost" id="lk-rm">${icon('x', 16)} إزالة الصورة</button></div></div></div>
      <p class="muted small hint">${icon('info', 14)} لروابط Google Drive: اجعل الملف «يمكن لأي شخص لديه الرابط العرض».</p>
      <div class="form-error" id="lk-err" role="alert"></div></form>`,
    foot: `<button class="btn" data-no>إلغاء</button><button class="btn primary" data-ok>${icon('check', 17)} ${n ? 'حفظ' : 'إضافة'}</button>`,
  });
  const $m = (q) => m.el.querySelector(q);
  const drawPrev = () => {
    const src = coverSrc();
    $m('#lk-prev').innerHTML = src ? `<img src="${src}" alt="">` : `<span class="muted small">${icon('link', 26)}<br>بدون صورة</span>`;
    $m('#lk-rm').hidden = !src;
  };
  drawPrev();
  $m('#lk-f').onchange = (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    if (f.size > 8 * 1024 * 1024) { $m('#lk-err').textContent = 'حجم الصورة كبير (الحد ٨ ميجابايت).'; return; }
    file = f; removeCover = false; $m('#lk-err').textContent = ''; drawPrev();
  };
  $m('#lk-rm').onclick = () => { file = null; removeCover = true; drawPrev(); };
  $m('[data-no]').onclick = () => m.close();
  const submit = async () => {
    const err = $m('#lk-err'); err.textContent = '';
    const name = $m('#lk-n').value.trim(); const url = $m('#lk-u').value.trim();
    if (!name) { err.textContent = 'اكتب اسمًا للرابط.'; return; }
    if (!url) { err.textContent = 'الصق الرابط.'; return; }
    const fd = new FormData();
    fd.append('name', name); fd.append('url', url);
    if (n) { if (removeCover) fd.append('removeCover', '1'); }
    else Object.entries(target).forEach(([k, v]) => fd.append(k, v == null ? '' : v));
    if (file) fd.append('cover', file, 'cover');
    const btn = $m('[data-ok]'); btn.disabled = true;
    try {
      await api(n ? `/api/links/${n.id}` : '/api/links', { method: n ? 'PATCH' : 'POST', body: fd });
      m.close(); toast(n ? 'تم حفظ الرابط' : 'تمت إضافة الرابط'); refresh();
    } catch (e) { err.textContent = e.message; btn.disabled = false; }
  };
  $m('[data-ok]').onclick = submit;
  $m('#lk').onsubmit = (e) => { e.preventDefault(); submit(); };
  focusSoon(() => $m('#lk-n'));
}
function download(n) {
  const a = document.createElement('a'); a.href = `/api/files/${n.id}/download`; a.download = n.name; document.body.append(a); a.click(); a.remove();
}
function rename(n) {
  promptDialog({
    title: n.type === 'folder' ? 'إعادة تسمية المجلد' : 'إعادة تسمية الملف', label: 'الاسم الجديد', value: n.name, selectBase: n.type === 'file',
    action: async (name) => { await api(`/api/nodes/${n.id}`, { method: 'PATCH', body: { name } }); toast('تمت إعادة التسمية'); refresh(); },
  });
}
async function remove(n) {
  const extra = n.type === 'folder' ? `<br><br><strong>سيتم حذف جميع محتويات المجلد (${num(n.stats?.files)} ملف).</strong>` : '';
  const ok = await confirmDialog({ title: 'تأكيد الحذف', message: `هل أنت متأكد من حذف «${esc(n.name)}»؟ لا يمكن التراجع عن هذه العملية.${extra}`, okText: 'حذف نهائي', danger: true });
  if (!ok) return;
  try { await api(`/api/nodes/${n.id}`, { method: 'DELETE' }); toast('تم الحذف'); refresh(); } catch (e) { toast(e.message, 'err'); }
}

// ═════════ المعاينة ═════════
function preview(n) {
  if (n.type === 'link') return openLink(n);
  const url = `/api/files/${n.id}/view`;
  const canPdf = n.ext === 'pdf'; const img = isImage(n);
  const m = modal({
    title: n.name, titleHtml: fname(n.name), cls: canPdf || img ? 'wide' : 'mid',
    body: `<div class="preview-body">${canPdf ? `<iframe src="${url}#view=FitH" title="${esc(n.name)}"></iframe>`
      : img ? `<img src="${url}" alt="${esc(n.name)}">`
      : `<div class="empty"><div class="e-ic">${fileTypeBadge(n, true)}</div><h3>لا تتوفر معاينة لهذا النوع من الملفات</h3>
         <p>ملفات Word وPowerPoint تُفتح بعد التنزيل على الجهاز.</p></div>`}</div>`,
    foot: `<span class="muted" style="margin-inline-end:auto;align-self:center">${esc((n.ext || '').toUpperCase())} · ${size(n.size)}</span>
      ${canPdf || img ? `<a class="btn" href="${url}" target="_blank" rel="noopener">${icon('eye', 18)} فتح في نافذة جديدة</a>` : ''}
      <button class="btn primary" data-dl>${icon('download', 18)} تنزيل</button>`,
  });
  m.el.querySelector('[data-dl]').onclick = () => download(n);
}

// ═════════ اختيار الوجهة (نقل / نسخ) ═════════
function pickLocation(node, op) {
  const st = { section: node.section, semester: node.semester, category: node.category, parentId: null, trail: [] };
  const verb = op === 'move' ? 'النقل' : 'النسخ';
  const m = modal({
    title: `${op === 'move' ? 'نقل' : 'نسخ'} «${node.name}»`, cls: 'mid',
    body: `<div class="m-body"><div class="crumbs" id="pk-crumbs" style="margin:0"></div><div class="picker-list" id="pk-list"></div><div class="form-error" id="pk-err"></div></div>`,
    foot: `<button class="btn" data-up>${icon('arrowR', 18)} للأعلى</button><span style="flex:1"></span><button class="btn" data-no>إلغاء</button>
      <button class="btn primary" data-ok>${icon(op === 'move' ? 'move' : 'copy', 18)} ${verb} إلى هنا</button>`,
  });
  const $m = (s) => m.el.querySelector(s);
  const draw = async () => {
    const parts = [];
    if (st.section) parts.push(sec(st.section).title);
    if (st.semester) parts.push(sem(st.semester).short);
    if (st.category) parts.push(cat(st.section, st.category).title);
    st.trail.forEach((t) => parts.push(t.name));
    $m('#pk-crumbs').innerHTML = `<span class="cur">${icon('home', 15)}</span>${parts.map((p) => `${icon('chevL', 14)}<span class="cur">${esc(p)}</span>`).join('')}`;
    $m('[data-ok]').disabled = !st.category;
    $m('[data-up]').disabled = !st.section;
    let rows = [];
    if (!st.section) rows = state.sections.map((s) => ({ ic: s.icon, label: s.title, pick: () => { st.section = s.id; } }));
    else if (!st.semester) rows = state.semesters.map((x) => ({ ic: 'calendar', label: x.title, pick: () => { st.semester = x.id; } }));
    else if (!st.category) rows = sec(st.section).categories.map((x) => ({ ic: x.icon, label: x.title, pick: () => { st.category = x.id; } }));
    else {
      $m('#pk-list').innerHTML = '<div class="skeleton" style="height:120px;margin:10px"></div>';
      const d = await api(`/api/nodes?section=${st.section}&semester=${st.semester}&category=${st.category}${st.parentId ? '&parent=' + st.parentId : ''}`);
      rows = d.items.filter((x) => x.type === 'folder' && x.id !== node.id)
        .map((f) => ({ ic: 'folder', label: f.name, pick: () => { st.parentId = f.id; st.trail.push({ id: f.id, name: f.name }); } }));
    }
    $m('#pk-list').innerHTML = rows.length
      ? rows.map((r, i) => `<button data-r="${i}">${icon(r.ic, 20)}<span>${esc(r.label)}</span>${icon('chevL', 16)}</button>`).join('')
      : `<div class="empty" style="padding:28px"><p>لا توجد مجلدات فرعية هنا — يمكنك ${verb} إلى هذا الموقع مباشرة.</p></div>`;
    m.el.querySelectorAll('[data-r]').forEach((b) => b.onclick = () => { rows[b.dataset.r].pick(); draw(); });
  };
  $m('[data-up]').onclick = () => {
    if (st.trail.length) { st.trail.pop(); st.parentId = (st.trail.length ? st.trail[st.trail.length - 1].id : null); }
    else if (st.category) st.category = null; else if (st.semester) st.semester = null; else st.section = null;
    draw();
  };
  $m('[data-no]').onclick = () => m.close();
  $m('[data-ok]').onclick = async () => {
    $m('[data-ok]').disabled = true;
    try {
      await api(`/api/nodes/${node.id}/${op}`, { method: 'POST', body: { section: st.section, semester: st.semester, category: st.category, parentId: st.parentId } });
      m.close(); toast(op === 'move' ? 'تم النقل بنجاح' : 'تم النسخ بنجاح'); refresh();
    } catch (e) { $m('#pk-err').textContent = e.message; $m('[data-ok]').disabled = false; }
  };
  // نبدأ من موقع العنصر الحالي
  (async () => {
    const d = await api(`/api/nodes/${node.id}`);
    st.trail = d.breadcrumb.filter((b) => b.id !== node.id);
    st.parentId = (st.trail.length ? st.trail[st.trail.length - 1].id : null);
    draw();
  })().catch(() => draw());
}

// ═════════ البحث ═════════
function hl(text, q) {
  const t = esc(text); if (!q) return t;
  const i = text.toLowerCase().indexOf(q.toLowerCase()); if (i < 0) return t;
  return esc(text.slice(0, i)) + '<mark>' + esc(text.slice(i, i + q.length)) + '</mark>' + esc(text.slice(i + q.length));
}
function locLine(n) {
  const parts = [n.location.section, n.location.semester, n.location.category, ...(n.path || []).map((p) => p.name)];
  return `<span class="loc">${parts.map((p, i) => `${i ? icon('chevL', 12) : ''}<span>${esc(p)}</span>`).join('')}</span>`;
}
function resultRow(n, i, q = '') {
  return `<div class="result" data-rid="${n.id}" style="--i:${i}" tabindex="0" role="button">${fileTypeBadge(n)}
    <div class="r-main"><b>${n.type === 'file' && !q ? fname(n.name) : hl(n.name, q)}</b>${locLine(n)}</div>
    ${n.type === 'file' ? `<span class="pill">${size(n.size)}</span>` : `<span class="pill green">مجلد</span>`}</div>`;
}
function bindResults(root, items) {
  const open = (el) => {
    const n = items.find((x) => x.id === Number(el.dataset.rid));
    if (n.type === 'folder') go(`${href('s', n.section, n.semester, n.category)}/${n.id}`); else preview(n);
  };
  root.querySelectorAll('[data-rid]').forEach((el) => {
    el.onclick = () => open(el);
    el.onkeydown = (e) => { if (e.key === 'Enter') open(el); };
  });
}

async function viewSearch(params) {
  const q = (params.get('q') || '').trim();
  main.innerHTML = `<div class="container">
    ${crumbs([{ label: 'الرئيسية', href: '#/home' }, { label: 'البحث' }])}
    ${pageHead({ ic: 'search', title: 'البحث الشامل', desc: 'ابحث في أسماء الملفات والمجلدات والتصنيفات والأقسام والفصول' })}
    <form class="search-big" id="sf" role="search"><input class="input" name="q" type="search" value="${esc(q)}" placeholder="اكتب كلمة البحث…" aria-label="كلمة البحث" autofocus>
      <button class="btn primary">${icon('search', 18)}<span class="btn-label">بحث</span></button></form>
    <div id="sr"></div></div>`;
  $('#sf').onsubmit = (e) => { e.preventDefault(); go(`#/search?q=${encodeURIComponent(e.target.q.value.trim())}`); };
  if (!q) { $('#sr').innerHTML = `<div class="empty"><div class="e-ic">${icon('search', 34)}</div><h3>ابدأ البحث</h3><p>مثال: «أوراق عمل»، «القوانين»، «الفصل الثاني»، أو اسم أي ملف.</p></div>`; return; }
  $('#sr').innerHTML = '<div class="skeleton" style="height:200px"></div>';

  // مطابقة الأقسام والفصول والتصنيفات
  const ql = q.toLowerCase(); const places = [];
  for (const s of visibleSections()) {
    if (s.title.includes(q)) places.push({ label: s.title, sub: 'قسم رئيسي', h: href('s', s.id), ic: s.icon });
    for (const m of state.semesters) {
      if (m.title.includes(q) || m.short.includes(q)) places.push({ label: `${s.title} — ${m.title}`, sub: 'فصل دراسي', h: href('s', s.id, m.id), ic: 'calendar' });
      for (const c of s.categories) if (c.title.toLowerCase().includes(ql)) places.push({ label: c.title, sub: `${s.title} · ${m.short}`, h: href('s', s.id, m.id, c.id), ic: c.icon });
    }
  }
  let results = [];
  try { results = (await api(`/api/search?q=${encodeURIComponent(q)}`)).results; } catch (e) { toast(e.message, 'err'); }
  if (!places.length && !results.length) {
    $('#sr').innerHTML = `<div class="empty"><div class="e-ic">${icon('search', 34)}</div><h3>لا توجد نتائج لـ «${esc(q)}»</h3><p>جرّب كلمة أخرى أو جزءًا من اسم الملف.</p></div>`;
    return;
  }
  $('#sr').innerHTML = `
    ${places.length ? `<div class="r-group">الأقسام والتصنيفات (${num(places.length)})</div><div class="results">${places.slice(0, 30).map((p, i) => `
      <a class="result" href="${p.h}" style="--i:${i}"><span class="ftype folder">${icon(p.ic, 20)}</span>
        <div class="r-main"><b>${hl(p.label, q)}</b><span class="loc">${esc(p.sub)}</span></div>${icon('chevL', 18)}</a>`).join('')}</div>` : ''}
    ${results.length ? `<div class="r-group">الملفات والمجلدات (${num(results.length)})</div><div class="results">${results.map((n, i) => resultRow(n, i, q)).join('')}</div>` : ''}`;
  bindResults($('#sr'), results);
}

// ═════════ لوحة تحكم المعلم ═════════
async function viewDashboard() {
  main.innerHTML = `<div class="container">
    ${pageHead({ ic: isMod() ? 'shield' : 'dashboard', title: isMod() ? 'لوحة تحكم المشرف ModA' : 'لوحة تحكم المعلمين', desc: isMod() ? 'كل صلاحيات المعلم، إضافة إلى إدارة الحسابات وكلمات المرور' : 'إدارة جميع أقسام ومحتويات المنصة من مكان واحد' })}
    <div class="stats" id="stats">${Array.from({ length: 4 }, () => '<div class="skeleton" style="height:86px"></div>').join('')}</div>
    <div class="dash-grid">
      <div class="dash-col">
      <div class="panel"><h2>${icon('grid', 20)} إدارة الأقسام</h2><div class="sec-rows">${state.sections.map((s) => `
        <div class="sec-row"><span class="c-ic">${icon(s.icon, 20)}</span><b>${esc(s.title)}</b>
          <a class="btn sm" href="${href('s', s.id, 'sem-1')}">الفصل الأول</a><a class="btn sm" href="${href('s', s.id, 'sem-2')}">الفصل الثاني</a></div>`).join('')}
      </div></div>
      <div class="panel" id="students-panel"><h2>${icon('users', 20)} حسابات الطلاب <span class="pill" id="st-count">…</span></h2>
        <div class="st-tools"><input class="input" id="st-q" type="search" placeholder="ابحث باسم الطالب…" aria-label="بحث في الطلاب">
          <select class="input" id="st-g" aria-label="تصفية حسب الصف" style="max-width:150px"><option value="">كل الصفوف</option>${Object.entries(GRADE_NAMES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
        <div class="st-list" id="st-list"><div class="skeleton" style="height:120px"></div></div></div>
      </div>
      <div class="dash-col">
        <div class="panel qr-panel"><h2>${icon('qr', 20)} رمز QR للموقع</h2>
          <div class="qr-mini">${qrSvg(siteUrl(), 4)}</div>
          <p class="muted small">اطبعه أو اعرضه على السبورة ليصل الطلاب إلى الموقع بمسح الرمز.</p>
          <button class="btn" id="qr-open">${icon('maximize', 17)} عرض وتنزيل</button></div>
        ${state.role === 'teacher' ? `<div class="panel"><h2>${icon('user', 20)} حسابي</h2>
          <p class="muted small" style="margin-top:0">${esc(state.name)} · اسم المستخدم: <bdi dir="ltr">${esc(state.username || '')}</bdi></p>
          <form id="my-pw" style="display:grid;gap:12px">
            <div class="field"><label for="mp-cur">كلمة المرور الحالية</label><input class="input" id="mp-cur" type="password" autocomplete="current-password" required></div>
            <div class="field"><label for="mp-new">كلمة المرور الجديدة (٦ أحرف على الأقل)</label><input class="input" id="mp-new" type="password" autocomplete="new-password" minlength="6" required></div>
            <div class="form-error" id="mp-err"></div>
            <button class="btn">${icon('key', 18)} تغيير كلمة المرور</button>
          </form></div>` : ''}
        ${isMod() ? `<div class="panel mod-panel" id="teachers-panel"><h2>${icon('teacher', 20)} حسابات المعلمين <span class="pill" id="t-count">…</span></h2>
          <div class="st-list" id="t-list"><div class="skeleton" style="height:80px"></div></div></div>` : ''}
        <div class="panel"><h2>${icon('clock', 20)} آخر الملفات المرفوعة</h2><div class="recent" id="recent"><div class="skeleton" style="height:120px"></div></div></div>
        ${isMod() ? `<div class="panel mod-panel"><h2>${icon('shield', 20)} أدوات المشرف ModA</h2>
          <form id="mod-tp" style="display:grid;gap:12px">
            <p class="muted small">تعيين كلمة مرور جديدة للمعلمين دون الحاجة لكلمة المرور القديمة. سيتم تسجيل خروج جميع المعلمين.</p>
            <div class="field"><label for="mt-new">كلمة مرور المعلمين الجديدة (٨ أحرف على الأقل)</label><input class="input" id="mt-new" type="text" autocomplete="off" minlength="8" required></div>
            <div class="form-error" id="mt-err"></div>
            <button class="btn mod-btn">${icon('key', 18)} تعيين كلمة مرور المعلمين</button>
          </form>
          <hr class="sep">
          <form id="mod-own" style="display:grid;gap:12px">
            <b>تغيير كلمة مرور المشرف</b>
            <div class="field"><label for="mo-cur">كلمة المرور الحالية</label><input class="input" id="mo-cur" type="password" autocomplete="current-password" required></div>
            <div class="field"><label for="mo-new">الجديدة (٨ أحرف على الأقل)</label><input class="input" id="mo-new" type="password" autocomplete="new-password" minlength="8" required></div>
            <div class="form-error" id="mo-err"></div>
            <button class="btn">${icon('check', 18)} حفظ</button>
          </form></div>` : ''}

        <div class="panel"><h2>${icon('info', 20)} طريقة رفع المحتوى</h2><ol class="tips">
          <li>اختر القسم ثم الفصل الدراسي ثم التصنيف.</li>
          <li>اضغط «رفع مجلد» لرفع مجلد كامل بكل ما فيه من مجلدات فرعية وملفات.</li>
          <li>أو اسحب ملفات ومجلدات متعددة من جهازك وأفلتها في الصفحة مباشرة.</li>
          <li>زر سلة المهملات بجانب كل ملف يحذفه مباشرة، ويمكنك تحديد عدة عناصر بالمربعات وحذفها معًا.</li>
          <li>من زر الخيارات ⋮ يمكنك إعادة التسمية والنقل والنسخ.</li>
          <li>زر «إضافة رابط» يضيف عنصرًا باسم وصورة، وعند الضغط عليه يُفتح الرابط (مثل ملف على Google Drive) في نافذة جديدة.</li>
          <li>ما تضيفه يكون باسمك: يمكنك تعديله وحذفه، ولا يستطيع معلم آخر حذفه (والعكس).</li>
          <li>يُنشئ الطلاب حساباتهم بأنفسهم، ويمكنك إدارتها من قسم «حسابات الطلاب».</li>
          ${isMod() ? '<li>بصفتك المشرف ModA: يمكنك حذف حسابات الطلاب وتعيين كلمة مرور المعلمين.</li>' : '<li>حذف حسابات الطلاب وتغيير كلمة مرور المعلمين متاحان للمشرف ModA فقط.</li>'}</ol></div>
      </div></div></div>`;
  $('#qr-open').onclick = showQR;
  $('#my-pw')?.addEventListener('submit', async (e) => {
    e.preventDefault(); $('#mp-err').textContent = '';
    try { await api('/api/teachers/me/password', { method: 'POST', body: { current: $('#mp-cur').value, next: $('#mp-new').value } }); e.target.reset(); toast('تم تغيير كلمة المرور'); }
    catch (err) { $('#mp-err').textContent = err.message; }
  });
  if (isMod()) loadTeachers();
  $('#mod-tp')?.addEventListener('submit', async (e) => {
    e.preventDefault(); $('#mt-err').textContent = '';
    const ok = await confirmDialog({ title: 'تغيير كلمة مرور المعلمين', okText: 'تعيين', message: 'سيتم تسجيل خروج جميع المعلمين، وسيحتاجون كلمة المرور الجديدة للدخول. هل تريد المتابعة؟' });
    if (!ok) return;
    try { await api('/api/mod/teacher-password', { method: 'POST', body: { next: $('#mt-new').value } }); e.target.reset(); toast('تم تعيين كلمة مرور المعلمين الجديدة'); }
    catch (err) { $('#mt-err').textContent = err.message; }
  });
  $('#mod-own')?.addEventListener('submit', async (e) => {
    e.preventDefault(); $('#mo-err').textContent = '';
    try { await api('/api/mod/password', { method: 'POST', body: { current: $('#mo-cur').value, next: $('#mo-new').value } }); e.target.reset(); toast('تم تغيير كلمة مرور المشرف'); }
    catch (err) { $('#mo-err').textContent = err.message; }
  });
  try {
    const st = await api('/api/stats');
    $('#stats').innerHTML = [
      ['fileText', num(st.files), 'إجمالي الملفات', ''], ['folder', num(st.folders), 'إجمالي المجلدات', 'g'],
      ['hard', size(st.bytes), 'المساحة المستخدمة', ''], ['users', num(st.students), 'طالب مسجل', 'g'],
    ].map(([ic, v, l, c]) => `<div class="stat ${c}"><span class="s-ic">${icon(ic, 24)}</span><div><b class="num">${v}</b><span>${l}</span></div></div>`).join('');
    loadStudents();
    const { items } = await api('/api/recent?limit=8');
    $('#recent').innerHTML = items.length ? items.map((n) => `<a href="${href('s', n.section, n.semester, n.category)}${n.parentId ? '/' + n.parentId : ''}">
      ${fileTypeBadge(n)}<div><b>${fname(n.name)}</b><small>${esc(n.location.section)} · ${esc(n.location.category)} · ${date(n.createdAt)}</small></div></a>`).join('')
      : '<p class="muted">لم يتم رفع أي ملفات بعد.</p>';
  } catch (e) { if (e.status === 401) { state.role = 'guest'; go('#/login?teacher=1'); } else toast(e.message, 'err'); }
}

async function loadTeachers() {
  let list = [];
  try { list = (await api('/api/teachers')).teachers; } catch (e) { $('#t-list').innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
  $('#t-count').textContent = num(list.length);
  const draw = () => {
    $('#t-list').innerHTML = list.length ? list.map((t) => `<div class="st-row">
        <span class="t-av">${icon('teacher', 20)}</span>
        <div><b>${esc(t.name)}</b><small><bdi dir="ltr">${esc(t.username)}</bdi> · ${num(t.items)} ملف ورابط · ${num(t.quizzes)} اختبار${t.lastLogin ? ' · آخر دخول ' + date(t.lastLogin) : ''}</small></div>
        <div class="acts"><button class="kebab" data-treset="${t.id}" title="تعيين كلمة مرور جديدة" aria-label="كلمة مرور جديدة لـ ${esc(t.name)}">${icon('key', 17)}</button>
          <button class="kebab del" data-tdel="${t.id}" title="حذف الحساب" aria-label="حذف حساب ${esc(t.name)}">${icon('trash', 17)}</button></div></div>`).join('')
      : '<p class="muted">لم ينشئ أي معلم حسابًا بعد. ينشئ المعلم حسابه من صفحة الدخول بعد إدخال كلمة مرور المعلمين.</p>';
  };
  draw();
  $('#t-list').onclick = async (e) => {
    const r = e.target.closest('[data-treset]'); const d = e.target.closest('[data-tdel]');
    const t = list.find((x) => x.id === Number((r || d)?.dataset.treset || (r || d)?.dataset.tdel));
    if (r && t) promptDialog({ title: `كلمة مرور جديدة لـ ${t.name}`, label: 'كلمة المرور الجديدة (٦ أحرف على الأقل)', value: '', okText: 'حفظ',
      action: async (pw) => { await api(`/api/teachers/${t.id}/password`, { method: 'POST', body: { password: pw } }); toast('تم تغيير كلمة مرور المعلم'); } });
    if (d && t) {
      if (!(await confirmDialog({ title: 'حذف حساب معلم', danger: true, okText: 'حذف الحساب',
        message: `هل تريد حذف حساب «${esc(t.name)}»؟ ستبقى ملفاته واختباراته في الموقع، ويمكنك أنت فقط حذفها بعد ذلك.` }))) return;
      try { await api(`/api/teachers/${t.id}`, { method: 'DELETE' }); toast('تم حذف الحساب'); list = list.filter((x) => x.id !== t.id); $('#t-count').textContent = num(list.length); draw(); }
      catch (err) { toast(err.message, 'err'); }
    }
  };
}

async function loadStudents() {
  let list = [];
  try { list = (await api('/api/students')).students; } catch (e) { $('#st-list').innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
  $('#st-count').textContent = num(list.length);
  const draw = () => {
    const q = $('#st-q').value.trim().toLowerCase(); const gf = $('#st-g').value;
    const rows = (q ? list.filter((x) => x.name.toLowerCase().includes(q)) : list).filter((x) => !gf || x.grade === gf);
    $('#st-list').innerHTML = rows.length ? rows.map((x) => `<div class="st-row">
        <a class="av-link" href="#/student/${x.id}">${avatarHTML(x, 40)}</a>
        <div><a class="st-link" href="#/student/${x.id}"><b>${esc(x.name)}</b></a><small>${GRADE_NAMES[x.grade] || ''}${x.rating ? ` · ${'★'.repeat(x.rating)}` : ''} · انضم ${date(x.createdAt)}${x.lastLogin ? ' · آخر دخول ' + date(x.lastLogin) : ''}</small></div>
        <div class="acts"><a class="kebab" href="#/student/${x.id}" title="الدرجات والأعمال" aria-label="درجات وأعمال ${esc(x.name)}">${icon('clipboard', 17)}</a><button class="kebab" data-reset="${x.id}" title="تعيين كلمة مرور جديدة" aria-label="تعيين كلمة مرور جديدة لـ ${esc(x.name)}">${icon('key', 17)}</button>
          ${isMod() ? `<button class="kebab del" data-sdel="${x.id}" title="حذف الحساب" aria-label="حذف حساب ${esc(x.name)}">${icon('trash', 17)}</button>` : ''}</div></div>`).join('')
      : `<p class="muted">${list.length ? 'لا توجد نتائج مطابقة.' : 'لم يسجّل أي طالب بعد. يستطيع الطلاب إنشاء حساباتهم من صفحة الدخول.'}</p>`;
  };
  $('#st-q').oninput = draw; $('#st-g').onchange = draw; draw();
  $('#st-list').onclick = async (e) => {
    const r = e.target.closest('[data-reset]'); const d = e.target.closest('[data-sdel]');
    if (r) {
      const st = list.find((x) => x.id === Number(r.dataset.reset));
      promptDialog({ title: `كلمة مرور جديدة لـ ${st.name}`, label: 'كلمة المرور الجديدة (٦ أحرف على الأقل)', value: '', okText: 'حفظ',
        action: async (pw) => { await api(`/api/students/${st.id}/password`, { method: 'POST', body: { password: pw } }); toast('تم تغيير كلمة مرور الطالب'); } });
    }
    if (d) {
      const st = list.find((x) => x.id === Number(d.dataset.sdel));
      if (!(await confirmDialog({ title: 'حذف حساب طالب', message: `هل تريد حذف حساب «${esc(st.name)}»؟ لن يتمكن من الدخول بعد الآن.`, okText: 'حذف الحساب', danger: true }))) return;
      try { await api(`/api/students/${st.id}`, { method: 'DELETE' }); toast('تم حذف الحساب'); list = list.filter((x) => x.id !== st.id); $('#st-count').textContent = num(list.length); draw(); }
      catch (err) { toast(err.message, 'err'); }
    }
  };
}

function notFound(msg = 'الصفحة المطلوبة غير موجودة.') {
  main.innerHTML = `<div class="container"><div class="empty"><div class="e-ic">${icon('alert', 34)}</div><h3>عذرًا</h3><p>${esc(msg)}</p>
    <a class="btn primary" href="#/home">${icon('home', 18)} العودة للرئيسية</a></div></div>`;
}

// ═════════ الموجّه ═════════
async function route() {
  const [path, qs] = location.hash.replace(/^#\/?/, '').split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  const params = new URLSearchParams(qs || '');
  const entered = isLogged();
  if (parts[0] !== 's' || parts[1] === 'student-work') browserCtx = null; // لا سحب وإفلات للمعلم في أعمال الطلاب
  renderHeader();
  try {
    if (!parts.length) return go(entered ? '#/home' : '#/login');
    if (parts[0] === 'login') { if (entered) return go(isTeacher() ? '#/dashboard' : '#/home'); return viewLogin(params); }
    if (!entered) return go('#/login');
    if (parts[0] === 'home') return await viewHome();
    if (parts[0] === 'search') return await viewSearch(params);
    if (parts[0] === 'dashboard') return isTeacher() ? await viewDashboard() : go('#/login?teacher=1');
    if (parts[0] === 'quiz') {
      if (parts[1] === 'new' && parts.length === 5) return await viewQuizEditor({ loc: { section: parts[2], semester: parts[3], category: parts[4] } });
      if (/^\d+$/.test(parts[1])) {
        if (parts.length === 2) return await viewQuiz(parts[1]);
        if (parts[2] === 'edit' && parts.length === 3) return isTeacher() ? await viewQuizEditor({ id: parts[1] }) : go(`#/quiz/${parts[1]}`);
        if (parts[2] === 'sub' && parts.length === 4) return await viewGrade(parts[1], parts[3]);
      }
    }
    if (parts[0] === 'student' && /^\d+$/.test(parts[1] || '')) return await viewStudentReport(parts[1]);
    if (parts[0] === 'profile') return await viewMyProfile();
    if (parts[0] === 's' && parts[1] === 'student-work' && parts.length >= 4) return parts.length === 4 ? await viewWorks(parts[1], parts[2], parts[3], params) : notFound();
    if (parts[0] === 's') {
      if (parts.length === 2) return await viewSection(parts[1]);
      if (parts.length === 3) return await viewSemester(parts[1], parts[2]);
      if (parts.length === 4 || parts.length === 5) return await viewBrowser(parts[1], parts[2], parts[3], parts[4]);
    }
    notFound();
  } catch (e) {
    if (e.status === 401) { state.role = 'guest'; toast('انتهت الجلسة، يرجى تسجيل الدخول من جديد', 'err'); return go('#/login'); }
    main.innerHTML = `<div class="container"><div class="empty"><div class="e-ic">${icon('alert', 34)}</div><h3>تعذّر تحميل الصفحة</h3><p>${esc(e.message)}</p>
      <button class="btn primary" onclick="location.reload()">${icon('refresh', 18)} إعادة المحاولة</button></div></div>`;
  }
}
let lastPath = '';
addEventListener('hashchange', () => {
  const p = location.hash.split('?')[0];
  if (p !== lastPath) { scrollTo({ top: 0, behavior: 'instant' }); lastPath = p; }
  route();
});

initQuiz({ main, state, go, href, crumbs, pageHead, sec, sem, cat, isTeacher, notFound, route, GRADE_NAMES });
initWorks({ main, state, go, href, crumbs, pageHead, sec, sem, cat, isTeacher, notFound, route, GRADE_NAMES });
initProfile({ main, state, go, href, crumbs, pageHead, sec, sem, cat, isTeacher, notFound, route, GRADE_NAMES, renderHeader });

(async function boot() {
  try {
    const [s, me] = await Promise.all([api('/api/structure'), api('/api/me')]);
    Object.assign(state, s); applyMe(me);
  } catch (e) {
    main.innerHTML = `<div class="container"><div class="empty"><h3>تعذّر الاتصال بالخادم</h3><p>${esc(e.message)}</p></div></div>`; return;
  }
  lastPath = location.hash.split('?')[0];
  route();
})();
