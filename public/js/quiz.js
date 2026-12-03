// الاختبارات الإلكترونية: محرر المعلم، حل الطالب، النتائج، التصحيح
import { icon } from './icons.js';
import { $, $$, esc, api, num, date, toast, confirmDialog, modal } from './ui.js';

let X; // سياق التطبيق (يُمرَّر من app.js)
export function initQuiz(ctx) {
  X = ctx;
  // تكبير الصور عند الضغط عليها
  document.addEventListener('click', (e) => {
    const img = e.target.closest('img.zoomable'); if (!img) return;
    modal({ title: img.alt || 'صورة', cls: 'wide', body: `<div class="preview-body"><img src="${img.src}" alt="${esc(img.alt || '')}"></div>` });
  });
}

// ═════════ الصور ═════════
const imgUrl = (id) => `/api/quiz-images/${id}`;
// تصغير صور الجوال الكبيرة قبل الرفع لتوفير البيانات وتسريع الرفع
async function compressImage(file) {
  if (!/^image\/(png|jpe?g|webp)$/.test(file.type) && !/\.(png|jpe?g|webp)$/i.test(file.name)) throw new Error('اختر صورة بصيغة PNG أو JPG أو WEBP.');
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { return file; }
  const MAX = 1600; const scale = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
  if (scale === 1 && file.size < 1.5e6) return file; // صورة صغيرة أصلًا (مثل رسم أو مخطط)
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
  return await new Promise((res) => c.toBlob((b) => res(b || file), 'image/jpeg', 0.85));
}
async function uploadImage(url, file, fields = {}) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  fd.append('file', await compressImage(file), 'image.jpg');
  return (await api(url, { method: 'POST', body: fd })).id;
}
const questionImg = (q) => (q.image ? `<img class="q-img zoomable" src="${imgUrl(q.image)}" alt="صورة السؤال" loading="lazy">` : '');
const answerThumbs = (ids = [], removable = false) => ids.map((id) => `<div class="ans-thumb">
  <img class="zoomable" src="${imgUrl(id)}" alt="صورة الحل" loading="lazy">
  ${removable ? `<button type="button" class="ans-del" data-delimg="${id}" aria-label="حذف الصورة">${icon('x', 15)}</button>` : ''}</div>`).join('');

const fmt = (n) => num(Math.round(Number(n || 0) * 100) / 100);
const mins = (m) => (m ? `${num(m)} دقيقة` : 'بدون وقت محدد');
const LETTERS = ['أ', 'ب', 'ج', 'د', 'هـ', 'و', 'ز', 'ح'];
const uid = () => Math.random().toString(36).slice(2, 10);
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

function quizCrumbs(q, extra = []) {
  const s = X.sec(q.section); const m = X.sem(q.semester); const c = X.cat(q.section, q.category);
  return X.crumbs([{ label: 'الرئيسية', href: '#/home' }, { label: s.title, href: X.href('s', s.id) }, { label: m.short, href: X.href('s', s.id, m.id) },
    { label: c.title, href: X.href('s', s.id, m.id, c.id) }, ...extra]);
}
const backToCat = (q) => X.href('s', q.section, q.semester, q.category);

// ═════════ لوحة الاختبارات داخل صفحة التصنيف ═════════
export async function quizPanel(box, loc) {
  const teacher = X.isTeacher();
  box.innerHTML = `<section class="quiz-panel">
    <div class="qp-head"><h2>${icon('clipboard', 22)} الاختبارات الإلكترونية</h2>
      ${teacher ? `<a class="btn sm primary" href="#/quiz/new/${loc.section}/${loc.semester}/${loc.category}">${icon('plus', 17)} اختبار جديد</a>` : ''}</div>
    <div class="qp-list"><div class="skeleton" style="height:90px"></div></div></section>`;
  let items = [];
  try { items = (await api(`/api/quizzes?section=${loc.section}&semester=${loc.semester}&category=${loc.category}`)).items; }
  catch (e) { box.querySelector('.qp-list').innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
  const list = box.querySelector('.qp-list');
  if (!items.length) {
    list.innerHTML = `<p class="muted qp-empty">${teacher ? 'لا توجد اختبارات بعد. أنشئ اختبارًا بأسئلة اختيار من متعدد أو أسئلة مقالية.' : 'لا توجد اختبارات متاحة حاليًا.'}</p>`;
    return;
  }
  list.innerHTML = items.map((q, i) => {
    const meta = `${num(q.count)} سؤال · ${fmt(q.max)} درجة · ${mins(q.timeLimit)}`;
    let side;
    if (teacher) {
      side = `${q.owner ? `<span class="pill">${icon('user', 13)} ${q.mine && X.state.role === 'teacher' ? 'اختبارك' : esc(q.owner)}</span>` : ''}${q.published ? `<span class="pill green">منشور</span>` : `<span class="pill">مسودة</span>`}
        <span class="pill">${icon('users', 13)} ${num(q.submissions)} تسليم</span>
        ${q.pendingGrading ? `<span class="pill warn">${num(q.pendingGrading)} بانتظار التصحيح</span>` : ''}`;
    } else if (q.myStatus === 'submitted') {
      side = q.myPending ? `<span class="pill warn">${icon('hourglass', 13)} بانتظار التصحيح</span>`
        : `<span class="pill green">${icon('ok', 13)} ${fmt(q.myScore)} / ${fmt(q.max)}</span>`;
    } else if (q.myStatus === 'in_progress') side = `<span class="btn sm green">${icon('play', 15)} أكمل الاختبار</span>`;
    else side = `<span class="btn sm primary">${icon('play', 15)} ابدأ</span>`;
    return `<a class="quiz-card" href="#/quiz/${q.id}" style="--i:${i}">
      <span class="qc-ic">${icon('exam', 22)}</span>
      <div class="qc-main"><b>${esc(q.title)}</b><small>${meta}</small>
        <small class="qc-types">${q.mcq ? `${icon('mcq', 13)} ${num(q.mcq)} اختياري` : ''}${q.mcq && q.essay ? ' · ' : ''}${q.essay ? `${icon('essay', 13)} ${num(q.essay)} مقالي` : ''}</small></div>
      <div class="qc-side">${side}</div></a>`;
  }).join('');
}

// ═════════ محرر الاختبار (المعلم) ═════════
export async function viewQuizEditor({ id, loc }) {
  if (!X.isTeacher()) return X.go('#/login?teacher=1');
  let q;
  if (id) {
    q = (await api(`/api/quizzes/${id}`)).quiz;
    if (!q.mine) return X.notFound(`هذا الاختبار من إضافة ${q.owner || 'المشرف'}، ولا يمكنك تعديله.`);
  } else {
    if (!X.cat(loc.section, loc.category)?.quizzes || !X.sem(loc.semester)) return X.notFound();
    q = { ...loc, title: '', description: '', timeLimit: 0, published: false, showAnswers: false,
      questions: [{ id: uid(), type: 'mcq', text: '', options: ['', '', '', ''], correct: null, points: 1 }] };
  }
  const st = JSON.parse(JSON.stringify(q));
  let dirty = false;
  const mark = () => { dirty = true; updateTotal(); };

  X.main.innerHTML = `<div class="container quiz-wrap">
    ${quizCrumbs(q, [{ label: id ? 'تعديل الاختبار' : 'اختبار جديد' }])}
    ${X.pageHead({ ic: 'grade', title: id ? 'تعديل الاختبار' : 'إنشاء اختبار جديد', desc: `${X.cat(q.section, q.category).title} · ${X.sec(q.section).title} · ${X.sem(q.semester).short}` })}
    <form id="qe" class="qe" novalidate>
      <div class="panel qe-meta">
        <div class="field"><label for="qe-title">عنوان الاختبار</label><input class="input" id="qe-title" maxlength="150" placeholder="مثال: اختبار قصير — الوحدة الأولى" value="${esc(st.title)}"></div>
        <div class="field"><label for="qe-desc">تعليمات للطلاب <span class="muted small">(اختياري)</span></label><textarea class="input ta" id="qe-desc" rows="2" maxlength="2000" placeholder="مثال: اقرأ الأسئلة جيدًا قبل الإجابة">${esc(st.description || '')}</textarea></div>
        <div class="qe-row">
          <div class="field"><label for="qe-time">مدة الاختبار بالدقائق <span class="muted small">(٠ = بدون وقت)</span></label><input class="input" id="qe-time" type="number" min="0" max="600" inputmode="numeric" value="${st.timeLimit || 0}"></div>
          <label class="check"><input type="checkbox" id="qe-pub" ${st.published ? 'checked' : ''}><span><b>نشر الاختبار للطلاب</b><small>إذا لم يُنشر يبقى مسودة لا يراها الطلاب</small></span></label>
          <label class="check"><input type="checkbox" id="qe-show" ${st.showAnswers ? 'checked' : ''}><span><b>إظهار الإجابات الصحيحة بعد التسليم</b><small>يرى الطالب أخطاءه والإجابة الصحيحة</small></span></label>
        </div>
      </div>
      <div id="qe-qs" class="qe-qs"></div>
      <input type="file" id="qe-file" accept="image/png,image/jpeg,image/webp" hidden>
      <div class="qe-add">
        <button type="button" class="btn" data-add="mcq">${icon('mcq', 18)} سؤال اختيار من متعدد</button>
        <button type="button" class="btn" data-add="essay">${icon('essay', 18)} سؤال مقالي</button>
      </div>
      <div class="qe-bar"><div class="container qe-bar-in">
        <span class="qe-total" id="qe-total"></span><span class="form-error" id="qe-err"></span><span style="flex:1"></span>
        <a class="btn" href="${id ? `#/quiz/${id}` : backToCat(q)}" id="qe-cancel">إلغاء</a>
        <button class="btn primary" type="submit">${icon('check', 18)} حفظ الاختبار</button></div></div>
    </form></div>`;

  const qsBox = $('#qe-qs');
  function updateTotal() {
    const total = st.questions.reduce((s, x) => s + (Number(x.points) || 0), 0);
    $('#qe-total').innerHTML = `${num(st.questions.length)} سؤال · المجموع <b>${fmt(total)}</b> درجة`;
  }
  function render() {
    qsBox.innerHTML = st.questions.map((x, i) => `
      <div class="panel qe-q" data-i="${i}">
        <div class="qe-q-head">
          <span class="qe-num">${num(i + 1)}</span>
          <select class="input qe-type" data-f="type" aria-label="نوع السؤال">
            <option value="mcq" ${x.type === 'mcq' ? 'selected' : ''}>اختيار من متعدد</option>
            <option value="essay" ${x.type === 'essay' ? 'selected' : ''}>مقالي</option></select>
          <label class="qe-pts"><input class="input" type="number" min="0.5" max="100" step="0.5" data-f="points" value="${x.points}" aria-label="درجة السؤال"><span>درجة</span></label>
          <span style="flex:1"></span>
          <button type="button" class="kebab" data-act="up" ${i === 0 ? 'disabled' : ''} aria-label="تحريك لأعلى" title="لأعلى">${icon('up', 17)}</button>
          <button type="button" class="kebab" data-act="down" ${i === st.questions.length - 1 ? 'disabled' : ''} aria-label="تحريك لأسفل" title="لأسفل">${icon('down', 17)}</button>
          <button type="button" class="kebab" data-act="dup" aria-label="تكرار السؤال" title="تكرار">${icon('copy', 17)}</button>
          <button type="button" class="kebab del" data-act="del" aria-label="حذف السؤال" title="حذف">${icon('trash', 17)}</button>
        </div>
        <textarea class="input ta" data-f="text" rows="2" maxlength="5000" placeholder="اكتب نص السؤال هنا…" aria-label="نص السؤال ${num(i + 1)}">${esc(x.text)}</textarea>
        ${x.image ? `<div class="qe-img"><img class="zoomable" src="${imgUrl(x.image)}" alt="صورة السؤال ${num(i + 1)}">
            <div class="qe-img-acts"><button type="button" class="btn sm" data-act="addimg">${icon('refresh', 15)} تغيير الصورة</button>
            <button type="button" class="btn sm ghost" data-act="rmimg">${icon('trash', 15)} إزالة الصورة</button></div></div>`
          : `<button type="button" class="btn sm ghost qe-addimg" data-act="addimg">${icon('image', 16)} إضافة صورة للسؤال <span class="muted small">(شكل، رسم بياني، معادلة…)</span></button>`}
        ${x.type === 'mcq' ? `<div class="qe-opts" role="radiogroup" aria-label="الخيارات">
          ${x.options.map((o, k) => `<div class="qe-opt ${x.correct === k ? 'right' : ''}">
            <label class="qe-radio" title="الإجابة الصحيحة"><input type="radio" name="c${i}" data-correct="${k}" ${x.correct === k ? 'checked' : ''} aria-label="اجعل الخيار ${LETTERS[k]} هو الصحيح"><span>${LETTERS[k]}</span></label>
            <input class="input" data-opt="${k}" maxlength="500" value="${esc(o)}" placeholder="الخيار ${LETTERS[k]}">
            ${x.options.length > 2 ? `<button type="button" class="kebab" data-delopt="${k}" aria-label="حذف الخيار">${icon('x', 16)}</button>` : ''}</div>`).join('')}
          <div class="qe-opt-foot">${x.options.length < 8 ? `<button type="button" class="btn sm ghost" data-act="addopt">${icon('plus', 15)} إضافة خيار</button>` : ''}
            <span class="muted small">${icon('ok', 13)} اضغط على الحرف لتحديد الإجابة الصحيحة</span></div>
        </div>` : `<p class="muted small qe-essay-note">${icon('essay', 14)} يكتب الطالب إجابته، وتصححها أنت يدويًا من صفحة التسليمات.</p>`}
      </div>`).join('');
    updateTotal();
  }
  render();

  const idx = (el) => Number(el.closest('[data-i]').dataset.i);
  qsBox.addEventListener('input', (e) => {
    const t = e.target; if (!t.closest('[data-i]')) return;
    const x = st.questions[idx(t)];
    if (t.dataset.f === 'text') x.text = t.value;
    else if (t.dataset.f === 'points') x.points = Number(t.value);
    else if (t.dataset.opt !== undefined) x.options[Number(t.dataset.opt)] = t.value;
    mark();
  });
  qsBox.addEventListener('change', (e) => {
    const t = e.target; if (!t.closest('[data-i]')) return;
    const x = st.questions[idx(t)];
    if (t.dataset.f === 'type') {
      x.type = t.value;
      if (x.type === 'mcq' && !x.options) { x.options = ['', '', '', '']; x.correct = null; }
      mark(); render();
    } else if (t.dataset.correct !== undefined) {
      x.correct = Number(t.dataset.correct); mark();
      t.closest('.qe-opts').querySelectorAll('.qe-opt').forEach((o, k) => o.classList.toggle('right', k === x.correct));
    }
  });
  qsBox.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act], [data-delopt]'); if (!b) return;
    const i = idx(b); const x = st.questions[i];
    if (b.dataset.delopt !== undefined) {
      const k = Number(b.dataset.delopt); x.options.splice(k, 1);
      if (x.correct === k) x.correct = null; else if (x.correct > k) x.correct--;
    } else switch (b.dataset.act) {
      case 'up': [st.questions[i - 1], st.questions[i]] = [st.questions[i], st.questions[i - 1]]; break;
      case 'down': [st.questions[i + 1], st.questions[i]] = [st.questions[i], st.questions[i + 1]]; break;
      case 'dup': st.questions.splice(i + 1, 0, { ...JSON.parse(JSON.stringify(x)), id: uid() }); break;
      case 'del':
        if (st.questions.length === 1) return toast('يجب أن يحتوي الاختبار على سؤال واحد على الأقل', 'err');
        st.questions.splice(i, 1); break;
      case 'addopt': x.options.push(''); break;
      case 'rmimg': delete x.image; break;
      case 'addimg': imgTarget = i; $('#qe-file').click(); return;
    }
    mark(); render();
    if (b.dataset.act === 'addopt') qsBox.querySelector(`[data-i="${i}"] [data-opt="${x.options.length - 1}"]`)?.focus();
  });
  let imgTarget = -1;
  $('#qe-file').onchange = async (e) => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file || imgTarget < 0) return;
    const card = qsBox.children[imgTarget]; const btn = card?.querySelector('[data-act=addimg]');
    if (btn) { btn.disabled = true; btn.innerHTML = `${icon('upload', 15)} جارٍ رفع الصورة…`; }
    try { st.questions[imgTarget].image = await uploadImage('/api/quiz-images', file); mark(); }
    catch (err) { toast(err.message, 'err'); }
    render();
  };
  $$('[data-add]').forEach((b) => b.onclick = () => {
    st.questions.push(b.dataset.add === 'mcq'
      ? { id: uid(), type: 'mcq', text: '', options: ['', '', '', ''], correct: null, points: 1 }
      : { id: uid(), type: 'essay', text: '', points: 2 });
    mark(); render();
    const last = qsBox.lastElementChild; last.scrollIntoView({ behavior: 'smooth', block: 'center' }); last.querySelector('textarea').focus();
  });
  ['qe-title', 'qe-desc', 'qe-time'].forEach((k) => $('#' + k).addEventListener('input', mark));
  ['qe-pub', 'qe-show'].forEach((k) => $('#' + k).addEventListener('change', mark));
  $('#qe-cancel').onclick = async (e) => {
    if (!dirty) return;
    e.preventDefault();
    const target = e.currentTarget.getAttribute('href');
    if (await confirmDialog({ title: 'تجاهل التغييرات؟', message: 'لديك تغييرات غير محفوظة على هذا الاختبار. هل تريد الخروج دون حفظ؟', okText: 'خروج دون حفظ', danger: true }))
      X.go(target);
  };
  $('#qe').onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('[type=submit]'); btn.disabled = true; $('#qe-err').textContent = '';
    const body = { section: q.section, semester: q.semester, category: q.category, title: $('#qe-title').value, description: $('#qe-desc').value,
      timeLimit: Number($('#qe-time').value) || 0, published: $('#qe-pub').checked, showAnswers: $('#qe-show').checked, questions: st.questions };
    try {
      const r = id ? await api(`/api/quizzes/${id}`, { method: 'PUT', body }) : await api('/api/quizzes', { method: 'POST', body });
      dirty = false; toast(body.published ? 'تم حفظ الاختبار ونشره' : 'تم حفظ الاختبار كمسودة'); X.go(`#/quiz/${r.quiz.id}`);
    } catch (err) {
      $('#qe-err').textContent = err.message; btn.disabled = false;
      const m = err.message.match(/السؤال ([٠-٩]+)/);
      if (m) { const n = Number(m[1].replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))); qsBox.children[n - 1]?.scrollIntoView({ behavior: 'smooth', block: 'center' }); qsBox.children[n - 1]?.classList.add('err'); }
    }
  };
}

// ═════════ صفحة الاختبار (معلم: الإدارة والتسليمات — طالب: الحل والنتيجة) ═════════
export async function viewQuiz(id) {
  if (X.isTeacher()) return viewQuizManage(id);
  let data;
  try { data = await api(`/api/quizzes/${id}`); } catch (e) { if (e.status === 404) return X.notFound(e.message); throw e; }
  if (data.mine?.status === 'submitted') return renderResult(data);
  if (data.mine?.status === 'in_progress') return renderTaking(data);
  renderIntro(data);
}

function renderIntro({ quiz }) {
  X.main.innerHTML = `<div class="container quiz-wrap">
    ${quizCrumbs(quiz, [{ label: quiz.title }])}
    <div class="panel quiz-intro">
      <span class="qi-ic">${icon('exam', 34)}</span>
      <h1>${esc(quiz.title)}</h1>
      ${quiz.description ? `<p class="qi-desc">${esc(quiz.description)}</p>` : ''}
      <div class="qi-facts">
        <div><b>${num(quiz.count)}</b><span>سؤال</span></div>
        <div><b>${fmt(quiz.max)}</b><span>الدرجة الكاملة</span></div>
        <div><b>${quiz.timeLimit ? num(quiz.timeLimit) : '∞'}</b><span>${quiz.timeLimit ? 'دقيقة' : 'بدون وقت'}</span></div>
      </div>
      <ul class="qi-rules">
        ${quiz.timeLimit ? `<li>${icon('clock', 16)} يبدأ العدّ التنازلي عند الضغط على «ابدأ»، ويُسلَّم الاختبار تلقائيًا عند انتهاء الوقت.</li>` : ''}
        <li>${icon('check', 16)} تُحفظ إجاباتك تلقائيًا أثناء الحل.</li>
        <li>${icon('alert', 16)} يمكنك تسليم الاختبار مرة واحدة فقط.</li>
      </ul>
      <button class="btn primary big" id="qi-start">${icon('play', 20)} ابدأ الاختبار</button>
    </div></div>`;
  $('#qi-start').onclick = async () => {
    $('#qi-start').disabled = true;
    try { renderTaking(await api(`/api/quizzes/${quiz.id}/start`, { method: 'POST' })); }
    catch (e) { toast(e.message, 'err'); $('#qi-start').disabled = false; }
  };
}

let timerHandle = 0;
function renderTaking({ quiz, mine }) {
  clearInterval(timerHandle);
  const answers = { ...(mine.answers || {}) };
  const draftKey = `md-quiz-${quiz.id}`;
  try { Object.assign(answers, JSON.parse(localStorage.getItem(draftKey) || '{}')); } catch {}
  let submitting = false;

  X.main.innerHTML = `<div class="container quiz-wrap">
    ${quizCrumbs(quiz, [{ label: quiz.title }])}
    <div class="take-bar" id="take-bar">
      <b class="tb-title">${esc(quiz.title)}</b>
      <span class="tb-progress" id="tb-progress"></span>
      ${quiz.timeLimit ? `<span class="tb-timer" id="tb-timer" role="timer" aria-live="off">${icon('clock', 18)}<span></span></span>` : ''}
      <button class="btn sm primary" id="tb-submit">${icon('send', 16)} تسليم</button>
    </div>
    ${quiz.description ? `<p class="panel qi-desc-inline">${esc(quiz.description)}</p>` : ''}
    <form id="take" class="take" novalidate>${quiz.questions.map((q, i) => `
      <fieldset class="panel tq" id="tq-${esc(q.id)}">
        <legend class="tq-head"><span class="qe-num">${num(i + 1)}</span><span class="tq-type">${q.type === 'mcq' ? 'اختيار من متعدد' : 'سؤال مقالي'}</span><span class="pill">${fmt(q.points)} ${q.points === 1 ? 'درجة' : 'درجات'}</span></legend>
        <p class="tq-text">${esc(q.text)}</p>${questionImg(q)}
        ${q.type === 'mcq' ? `<div class="tq-opts">${q.options.map((o, k) => `
          <label class="tq-opt"><input type="radio" name="${esc(q.id)}" value="${k}" ${Number(answers[q.id]) === k && answers[q.id] !== undefined ? 'checked' : ''}>
            <span class="tq-letter">${LETTERS[k]}</span><span class="tq-otext">${esc(o)}</span></label>`).join('')}</div>`
          : `<textarea class="input ta" name="${esc(q.id)}" rows="5" maxlength="20000" placeholder="اكتب إجابتك هنا… أو أرفق صورة لحلّك على الورق" aria-label="إجابة السؤال ${num(i + 1)}">${esc(answers[q.id] || '')}</textarea>
             <div class="ans-imgs" data-imgs="${esc(q.id)}"></div>`}
      </fieldset>`).join('')}
      <div class="take-end"><button class="btn primary big" type="submit">${icon('send', 20)} تسليم الاختبار</button></div>
    </form></div>`;

  const imgs = { ...(mine.images || {}) };
  const isAnswered = (q) => (answers[q.id] !== undefined && String(answers[q.id]).trim() !== '') || Boolean(imgs[q.id]?.length);
  const answeredCount = () => quiz.questions.filter(isAnswered).length;
  const drawImgs = (qid) => {
    const box = X.main.querySelector(`[data-imgs="${CSS.escape(qid)}"]`); if (!box) return;
    const list = imgs[qid] || [];
    box.innerHTML = `${answerThumbs(list, true)}${list.length < 3 ? `<label class="btn sm ans-add">${icon('image', 16)} ${list.length ? 'صورة أخرى' : 'إرفاق صورة للحل'}
      <input type="file" accept="image/*" data-upimg="${esc(qid)}" hidden></label>` : ''}`;
    document.getElementById(`tq-${qid}`)?.classList.toggle('done', isAnswered(quiz.questions.find((x) => x.id === qid)));
    updateProgress();
  };
  function updateProgress() { $('#tb-progress').textContent = `أجبت عن ${num(answeredCount())} من ${num(quiz.questions.length)}`; }
  updateProgress();
  quiz.questions.filter((q) => q.type === 'essay').forEach((q) => drawImgs(q.id));
  $('#take').addEventListener('change', async (e) => {
    const inp = e.target.closest('[data-upimg]'); if (!inp) return;
    const qid = inp.dataset.upimg; const file = inp.files[0]; if (!file) return;
    inp.closest('label').classList.add('busy');
    try { const id = await uploadImage(`/api/quizzes/${quiz.id}/answer-images`, file, { questionId: qid }); (imgs[qid] ||= []).push(id); }
    catch (err) { toast(err.message, 'err'); }
    drawImgs(qid);
  });
  $('#take').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-delimg]'); if (!b) return;
    e.preventDefault();
    const id = Number(b.dataset.delimg); const qid = Object.keys(imgs).find((k) => imgs[k].includes(id));
    try { await api(`/api/quiz-images/${id}`, { method: 'DELETE' }); imgs[qid] = imgs[qid].filter((x) => x !== id); drawImgs(qid); }
    catch (err) { toast(err.message, 'err'); }
  });

  let saveT = 0;
  const persist = () => {
    try { localStorage.setItem(draftKey, JSON.stringify(answers)); } catch {}
    clearTimeout(saveT);
    saveT = setTimeout(() => api(`/api/quizzes/${quiz.id}/save`, { method: 'POST', body: { answers } }).catch(() => {}), 1200);
  };
  // تمييز الخيار المختار (بديل :has للمتصفحات القديمة)
  const syncChecked = () => X.main.querySelectorAll('.tq-opt').forEach((l) => { const i = l.querySelector('input'); if (i) l.classList.toggle('checked', i.checked); });
  syncChecked();
  $('#take').addEventListener('change', syncChecked);
  $('#take').addEventListener('input', (e) => {
    const t = e.target; if (!t.name) return;
    const q = quiz.questions.find((x) => x.id === t.name); if (!q) return;
    answers[q.id] = q.type === 'mcq' ? Number(t.value) : t.value;
    t.closest('.tq').classList.toggle('done', isAnswered(q));
    updateProgress(); persist();
  });
  quiz.questions.forEach((q) => { if (isAnswered(q)) document.getElementById(`tq-${q.id}`)?.classList.add('done'); });

  async function submit(auto = false) {
    if (submitting) return;
    if (!auto) {
      const left = quiz.questions.length - answeredCount();
      const ok = await confirmDialog({ title: 'تسليم الاختبار', okText: 'تسليم نهائي',
        message: left ? `لم تُجب عن <b>${num(left)}</b> ${left === 1 ? 'سؤال' : 'أسئلة'}. هل تريد التسليم على أي حال؟ لا يمكن التعديل بعد التسليم.` : 'هل أنت متأكد من تسليم الاختبار؟ لا يمكن التعديل بعد التسليم.' });
      if (!ok) return;
    }
    submitting = true; clearInterval(timerHandle); clearTimeout(saveT);
    try {
      const r = await api(`/api/quizzes/${quiz.id}/submit`, { method: 'POST', body: { answers } });
      try { localStorage.removeItem(draftKey); } catch {}
      toast(auto ? 'انتهى الوقت وتم تسليم الاختبار تلقائيًا' : 'تم تسليم الاختبار بنجاح');
      scrollTo({ top: 0 }); renderResult(r);
    } catch (e) {
      submitting = false;
      if (e.status === 409) return X.route();
      toast(e.message + ' — حاول مرة أخرى', 'err');
    }
  }
  $('#tb-submit').onclick = () => submit();
  $('#take').onsubmit = (e) => { e.preventDefault(); submit(); };

  if (quiz.timeLimit && mine.remaining !== null) {
    const end = Date.now() + mine.remaining * 1000;
    let warned = false;
    const tick = () => {
      if (!document.getElementById('tb-timer')) return clearInterval(timerHandle); // غادر الصفحة
      const s = Math.max(0, Math.round((end - Date.now()) / 1000));
      const el = $('#tb-timer');
      el.querySelector('span').textContent = `${num(Math.floor(s / 60)).padStart(2, '٠')}:${num(s % 60).padStart(2, '٠')}`;
      el.classList.toggle('low', s <= 60);
      if (s <= 60 && !warned) { warned = true; toast('تبقّت دقيقة واحدة!', 'err'); }
      if (s === 0) submit(true);
    };
    tick(); timerHandle = setInterval(tick, 1000);
  }
}

function renderResult({ quiz, mine }) {
  clearInterval(timerHandle);
  const graded = !mine.pending;
  const p = pct(mine.score, mine.max);
  const reveal = quiz.questions.some((q) => q.correct !== undefined);
  X.main.innerHTML = `<div class="container quiz-wrap">
    ${quizCrumbs(quiz, [{ label: quiz.title }])}
    <div class="panel result-card">
      <div class="ring" style="--p:${graded ? p : pct(mine.auto, mine.max)}"><div><b>${fmt(mine.score)}</b><span>من ${fmt(mine.max)}</span></div></div>
      <div class="rc-main">
        <h1>${esc(quiz.title)}</h1>
        <p>${graded ? `حصلت على <b>${fmt(mine.score)}</b> من <b>${fmt(mine.max)}</b> (${num(p)}٪)` : `${icon('hourglass', 16)} الأسئلة الاختيارية صُحّحت تلقائيًا. بانتظار تصحيح المعلم لـ ${num(mine.pending)} ${mine.pending === 1 ? 'سؤال مقالي' : 'أسئلة مقالية'}.`}</p>
        <small class="muted">سُلّم ${date(mine.submittedAt)}${mine.late ? ' · <span class="bad-txt">تسليم متأخر</span>' : ''}</small>
        ${mine.feedback ? `<div class="feedback">${icon('essay', 16)} <div><b>ملاحظة المعلم</b><p>${esc(mine.feedback)}</p></div></div>` : ''}
      </div>
      <a class="btn" href="${backToCat(quiz)}">${icon('arrowR', 18)} العودة</a>
    </div>
    <h2 class="review-title">مراجعة إجاباتك</h2>
    ${quiz.questions.map((q, i) => reviewQuestion(q, i, mine.answers?.[q.id], mine.perQuestion?.[q.id], reveal, '', mine.images?.[q.id] || [])).join('')}
  </div>`;
}

function reviewQuestion(q, i, ans, res, reveal, extra = '', imgList = []) {
  const answered = (ans !== undefined && ans !== null && String(ans).trim() !== '') || imgList.length > 0;
  let status = '';
  if (q.type === 'mcq' && reveal && res) status = res.correct ? `<span class="pill green">${icon('ok', 13)} صحيحة</span>` : `<span class="pill red">${icon('bad', 13)} خاطئة</span>`;
  const pts = res?.points;
  const ptsTxt = pts === null ? `<span class="pill warn">بانتظار التصحيح</span>` : pts !== undefined ? `<span class="pill">${fmt(pts)} / ${fmt(q.points)}</span>` : `<span class="pill">${fmt(q.points)} درجة</span>`;
  return `<div class="panel tq review">
    <div class="tq-head"><span class="qe-num">${num(i + 1)}</span><span class="tq-type">${q.type === 'mcq' ? 'اختيار من متعدد' : 'سؤال مقالي'}</span>${status}${ptsTxt}</div>
    <p class="tq-text">${esc(q.text)}</p>${questionImg(q)}
    ${q.type === 'mcq' ? `<div class="tq-opts">${q.options.map((o, k) => {
      const mineSel = answered && Number(ans) === k; const isRight = reveal && q.correct === k;
      return `<div class="tq-opt ro ${mineSel ? 'sel' : ''} ${isRight ? 'right' : ''} ${mineSel && reveal && !isRight ? 'wrong' : ''}">
        <span class="tq-letter">${LETTERS[k]}</span><span class="tq-otext">${esc(o)}</span>
        ${mineSel ? `<span class="tag-sm">إجابتك</span>` : ''}${isRight ? `<span class="tag-sm ok">الصحيحة</span>` : ''}</div>`;
    }).join('')}</div>${!answered ? '<p class="muted small">لم تتم الإجابة عن هذا السؤال.</p>' : ''}`
      : `${ans && String(ans).trim() ? `<div class="essay-ans">${esc(ans)}</div>` : ''}${imgList.length ? `<div class="ans-imgs">${answerThumbs(imgList)}</div>` : ''}${!answered ? '<div class="essay-ans"><span class="muted">لم تتم الإجابة.</span></div>' : ''}`}
    ${extra}</div>`;
}

// ═════════ إدارة الاختبار والتسليمات (المعلم) ═════════
async function viewQuizManage(id) {
  let data;
  try { data = await api(`/api/quizzes/${id}/submissions`); } catch (e) { if (e.status === 404) return X.notFound(e.message); throw e; }
  const { quiz, submissions } = data;
  const done = submissions.filter((s) => s.status === 'submitted');
  const graded = done.filter((s) => !s.pending);
  const avg = graded.length ? graded.reduce((a, s) => a + s.score, 0) / graded.length : 0;
  X.main.innerHTML = `<div class="container quiz-wrap">
    ${quizCrumbs(quiz, [{ label: quiz.title }])}
    <div class="page-head"><div class="ph-ic">${icon('exam', 30)}</div>
      <div class="grow"><h1>${esc(quiz.title)}</h1>
        <p>${num(quiz.questions.length)} سؤال · ${fmt(quiz.max)} درجة · ${mins(quiz.timeLimit)} · ${quiz.published ? '<span class="pill green">منشور للطلاب</span>' : '<span class="pill">مسودة</span>'}</p></div>
      <div class="ph-acts">${quiz.mine ? `
        <a class="btn" href="#/quiz/${quiz.id}/edit">${icon('edit', 17)} تعديل</a>
        <button class="btn ${quiz.published ? '' : 'green'}" id="qm-pub">${icon(quiz.published ? 'eyeOff' : 'eye', 17)} ${quiz.published ? 'إلغاء النشر' : 'نشر للطلاب'}</button>
        <button class="btn danger" id="qm-del">${icon('trash', 17)} حذف</button>` : `<span class="pill">${icon('lock', 13)} من إضافة ${esc(quiz.owner || 'المشرف')}</span>`}
      </div></div>
    <div class="stats">
      <div class="stat"><span class="s-ic">${icon('users', 24)}</span><div><b>${num(done.length)}</b><span>طالب سلّم الاختبار</span></div></div>
      <div class="stat g"><span class="s-ic">${icon('award', 24)}</span><div><b>${graded.length ? fmt(avg) : '—'}</b><span>متوسط الدرجات من ${fmt(quiz.max)}</span></div></div>
      <div class="stat"><span class="s-ic">${icon('hourglass', 24)}</span><div><b>${num(done.length - graded.length)}</b><span>بانتظار التصحيح</span></div></div>
      <div class="stat g"><span class="s-ic">${icon('play', 24)}</span><div><b>${num(submissions.length - done.length)}</b><span>يحلّون الآن</span></div></div>
    </div>
    <div class="panel"><h2>${icon('clipboard', 20)} تسليمات الطلاب</h2>
      ${submissions.length ? `<div class="subs">${submissions.map((s) => `
        <div class="sub-row">
          <span class="av">${esc([...s.name.trim()][0] || '؟')}</span>
          <div class="sub-main"><a class="st-link" href="#/student/${s.studentId}"><b>${esc(s.name)}</b></a><small>${X.GRADE_NAMES[s.grade] || ''}${s.submittedAt ? ' · ' + date(s.submittedAt) : ''}${s.late ? ' · <span class="bad-txt">متأخر</span>' : ''}</small></div>
          <div class="sub-score">${s.status !== 'submitted' ? '<span class="pill">يحلّ الآن</span>'
            : s.pending ? `<span class="pill warn">${num(s.pending)} مقالي بانتظار التصحيح</span>` : `<span class="pill green">${fmt(s.score)} / ${fmt(s.max)}</span>`}</div>
          <div class="sub-acts">${s.status === 'submitted' ? `<a class="btn sm ${s.pending ? 'primary' : ''}" href="#/quiz/${quiz.id}/sub/${s.id}">${icon('grade', 15)} ${s.pending ? 'تصحيح' : 'عرض'}</a>` : ''}
            <button class="kebab" data-retake="${s.id}" data-name="${esc(s.name)}" title="السماح بإعادة الاختبار" aria-label="السماح لـ ${esc(s.name)} بإعادة الاختبار">${icon('refresh', 16)}</button></div>
        </div>`).join('')}</div>` : `<p class="muted">${quiz.published ? 'لم يسلّم أي طالب بعد.' : 'الاختبار مسودة. انشره ليظهر للطلاب.'}</p>`}
    </div>
    <details class="panel q-preview"><summary><h2>${icon('list', 20)} الأسئلة (${num(quiz.questions.length)})</h2></summary>
      ${quiz.questions.map((q, i) => reviewQuestion(q, i, undefined, undefined, true)).join('')}</details>
  </div>`;

  if (quiz.mine) $('#qm-pub').onclick = async () => {
    try { await api(`/api/quizzes/${quiz.id}/publish`, { method: 'PATCH', body: { published: !quiz.published } }); toast(quiz.published ? 'تم إلغاء النشر' : 'تم نشر الاختبار للطلاب'); X.route(); }
    catch (e) { toast(e.message, 'err'); }
  };
  if (quiz.mine) $('#qm-del').onclick = async () => {
    const ok = await confirmDialog({ title: 'حذف الاختبار', danger: true, okText: 'حذف نهائي',
      message: `سيتم حذف «${esc(quiz.title)}» وجميع تسليمات الطلاب (${num(submissions.length)}) نهائيًا. لا يمكن التراجع.` });
    if (!ok) return;
    try { await api(`/api/quizzes/${quiz.id}`, { method: 'DELETE' }); toast('تم حذف الاختبار'); X.go(backToCat(quiz)); }
    catch (e) { toast(e.message, 'err'); }
  };
  X.main.querySelectorAll('[data-retake]').forEach((b) => b.onclick = async () => {
    const ok = await confirmDialog({ title: 'السماح بإعادة الاختبار', danger: true, okText: 'حذف التسليم',
      message: `سيُحذف تسليم «${esc(b.dataset.name)}» ودرجته، ويستطيع حل الاختبار من جديد.` });
    if (!ok) return;
    try { await api(`/api/submissions/${b.dataset.retake}`, { method: 'DELETE' }); toast('يمكن للطالب الآن إعادة الاختبار'); X.route(); }
    catch (e) { toast(e.message, 'err'); }
  });
}

// ═════════ تصحيح تسليم طالب ═════════
export async function viewGrade(quizId, subId) {
  if (!X.isTeacher()) return X.go('#/login?teacher=1');
  let data;
  try { data = await api(`/api/submissions/${subId}`); } catch (e) { if (e.status === 404) return X.notFound(e.message); throw e; }
  const { quiz, submission: s } = data;
  const essays = quiz.questions.filter((q) => q.type === 'essay');
  X.main.innerHTML = `<div class="container quiz-wrap">
    ${quizCrumbs(quiz, [{ label: quiz.title, href: `#/quiz/${quiz.id}` }, { label: s.name }])}
    <div class="panel result-card">
      <div class="ring" style="--p:${pct(s.score, s.max)}"><div><b id="g-score">${fmt(s.score)}</b><span>من ${fmt(s.max)}</span></div></div>
      <div class="rc-main"><h1>${esc(s.name)}</h1>
        <p>${X.GRADE_NAMES[s.grade] || ''} · سلّم ${date(s.submittedAt)}${s.late ? ' · <span class="bad-txt">متأخر</span>' : ''}</p>
        <small class="muted">الأسئلة الاختيارية: ${fmt(s.auto)} درجة (تصحيح تلقائي)${essays.length ? ` · الأسئلة المقالية: ${num(essays.length)}` : ''}</small></div>
      <a class="btn" href="#/quiz/${quiz.id}">${icon('arrowR', 18)} التسليمات</a>
    </div>
    <form id="gf" novalidate>
      ${quiz.questions.map((q, i) => reviewQuestion(q, i, s.answers[q.id], s.perQuestion[q.id], true,
        q.type === 'essay' ? `<div class="grade-row"><label for="g-${esc(q.id)}">${icon('grade', 16)} الدرجة</label>
          <input class="input" id="g-${esc(q.id)}" data-q="${esc(q.id)}" type="number" min="0" max="${q.points}" step="0.25" inputmode="decimal"
            value="${s.essayScores[q.id] ?? ((s.answers[q.id] && String(s.answers[q.id]).trim()) || s.images[q.id]?.length ? '' : 0)}" placeholder="٠ – ${fmt(q.points)}">
          <span class="muted">من ${fmt(q.points)}</span>
          <button type="button" class="btn sm ghost" data-full="${esc(q.id)}" data-max="${q.points}">الدرجة كاملة</button></div>` : '', s.images[q.id] || [])).join('')}
      <div class="panel"><div class="field"><label for="g-fb">ملاحظة للطالب <span class="muted small">(اختياري — يراها في نتيجته)</span></label>
        <textarea class="input ta" id="g-fb" rows="3" maxlength="3000" placeholder="مثال: أحسنت، راجع خطوات الحل في السؤال الثاني">${esc(s.feedback)}</textarea></div>
        <div class="form-error" id="g-err"></div>
        <button class="btn primary" type="submit">${icon('check', 18)} حفظ التصحيح</button></div>
    </form></div>`;

  const recompute = () => {
    let total = s.auto;
    essays.forEach((q) => { const v = Number($(`[data-q="${q.id}"]`).value); if (Number.isFinite(v)) total += Math.min(Math.max(v, 0), q.points); });
    $('#g-score').textContent = fmt(total);
  };
  $('#gf').addEventListener('input', recompute);
  X.main.querySelectorAll('[data-full]').forEach((b) => b.onclick = () => { $(`[data-q="${b.dataset.full}"]`).value = b.dataset.max; recompute(); });
  $('#gf').onsubmit = async (e) => {
    e.preventDefault();
    const essayScores = {};
    essays.forEach((q) => { const v = $(`[data-q="${q.id}"]`).value; if (v !== '') essayScores[q.id] = Number(v); });
    try {
      await api(`/api/submissions/${s.id}/grade`, { method: 'POST', body: { essayScores, feedback: $('#g-fb').value } });
      toast('تم حفظ التصحيح'); X.go(`#/quiz/${quiz.id}`);
    } catch (err) { $('#g-err').textContent = err.message; }
  };
}
