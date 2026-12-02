// أعمال الطلاب (خاصة بكل طالب + تقييم المعلم) وتقرير الطالب الفردي
import { icon } from './icons.js';
import { $, $$, esc, api, num, size, date, fname, fileTypeBadge, toast, modal, confirmDialog, sendChunked, CHUNK_OVER } from './ui.js';
import { profileCard, teacherRatingPanel } from './profile.js';

let X;
export function initWorks(ctx) { X = ctx; }

const ACCEPT = '.pdf,.doc,.docx,.ppt,.pptx,.png,.jpg,.jpeg,.webp';
const IMG = new Set(['png', 'jpg', 'jpeg', 'webp']);
const fileUrl = (f, mode = 'view') => `/api/work-files/${f.id}/${mode}`;
const stars = (r, cls = '') => `<span class="stars ${cls}" aria-label="${r ? `${num(r)} من ٥ نجوم` : 'بدون تقييم'}">${[1, 2, 3, 4, 5].map((i) => `<i class="${r && i <= r ? 'on' : ''}">★</i>`).join('')}</span>`;
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const fmt = (n) => num(Math.round(Number(n || 0) * 100) / 100);

// ═════════ صفحة أعمال الطلاب داخل تصنيف ═════════
export async function viewWorks(sId, mId, cId, params) {
  const s = X.sec(sId); const m = X.sem(mId); const c = X.cat(sId, cId);
  if (!s || !m || !c) return X.notFound();
  const teacher = X.isTeacher();
  const featured = cId === 'featured';
  const studentFilter = params?.get('student') || '';
  X.main.innerHTML = `<div class="container">
    ${X.crumbs([{ label: 'الرئيسية', href: '#/home' }, { label: s.title, href: X.href('s', sId) }, { label: m.short, href: X.href('s', sId, mId) }, { label: c.title }])}
    ${X.pageHead({ ic: c.icon, title: c.title, desc: `${s.title} · ${m.title}`, back: X.href('s', sId, mId) })}
    <div class="works-note ${teacher ? '' : 'stu'}">${icon(teacher ? 'eye' : 'lock', 18)}
      <span>${teacher ? 'يرفع الطلاب أعمالهم بأنفسهم، وتستطيع عرضها وتقييمها بالنجوم وكتابة ملاحظة، واختيار المميز منها.'
        : featured ? 'هنا تظهر أعمالك التي اختارها المعلم كمشاركات مميزة. لا يراها أحد غيرك وغير المعلم.'
          : 'أعمالك خاصة بك: لا يراها إلا أنت والمعلم. ارفع عملك وسيقيّمه المعلم.'}</span></div>
    ${!teacher && !featured ? `<button class="upload-hero" id="w-new">${icon('uploadCloud', 34)}<b>رفع عمل جديد</b><span>صور، PDF، عرض تقديمي، أو ملف Word — حتى ١٠ ملفات</span></button>` : ''}
    ${teacher ? `<div class="toolbar works-filter">
      <label class="filter">${icon('search', 16)}<input id="w-q" type="search" placeholder="ابحث باسم الطالب أو العنوان…" aria-label="بحث"></label>
      <select class="input" id="w-g" aria-label="الصف"><option value="">كل الصفوف</option>${Object.entries(X.GRADE_NAMES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
      <label class="check-inline"><input type="checkbox" id="w-unrated"> غير المقيّمة فقط</label>
      ${studentFilter ? `<a class="btn sm" href="${X.href('s', sId, mId, cId)}">${icon('x', 15)} إلغاء تصفية الطالب</a>` : ''}
    </div>` : ''}
    <div id="w-list" class="works-grid"><div class="skeleton" style="height:220px"></div><div class="skeleton" style="height:220px"></div></div>
  </div>`;

  let items = [];
  const load = async () => {
    try { items = (await api(`/api/works?semester=${mId}&category=${cId}${studentFilter ? '&studentId=' + encodeURIComponent(studentFilter) : ''}`)).items; }
    catch (e) { $('#w-list').innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
    draw();
  };
  const draw = () => {
    let list = items;
    if (teacher) {
      const q = $('#w-q').value.trim(); const g = $('#w-g').value; const un = $('#w-unrated').checked;
      list = list.filter((w) => (!q || w.student.name.includes(q) || w.title.includes(q)) && (!g || w.student.grade === g) && (!un || !w.rating));
    }
    const box = $('#w-list');
    if (!list.length) {
      box.innerHTML = `<div class="empty works-empty"><div class="e-ic">${icon(c.icon, 34)}</div><h3>${items.length ? 'لا توجد نتائج مطابقة' : teacher ? 'لم يرفع الطلاب أعمالًا هنا بعد' : featured ? 'لا توجد مشاركات مميزة بعد' : 'لم ترفع أي عمل هنا بعد'}</h3>
        ${!teacher && !featured && !items.length ? '<p>اضغط «رفع عمل جديد» لمشاركة عملك مع المعلم.</p>' : ''}</div>`;
      return;
    }
    box.innerHTML = list.map((w, i) => {
      const cover = w.files.find((f) => IMG.has(f.ext));
      return `<button class="work-card" data-w="${w.id}" style="--i:${i}">
        <span class="wc-cover">${cover ? `<img src="${fileUrl(cover)}" alt="" loading="lazy">` : fileTypeBadge(w.files[0] || { type: 'file', ext: 'pdf' }, true)}
          ${w.featured ? `<span class="wc-feat">${icon('award', 14)} مميز</span>` : ''}${w.files.length > 1 ? `<span class="wc-count">${num(w.files.length)} ملفات</span>` : ''}</span>
        <span class="wc-body"><b>${esc(w.title)}</b>
          ${teacher ? `<small>${icon('user', 13)} ${esc(w.student.name)} · ${X.GRADE_NAMES[w.student.grade] || ''}</small>` : ''}
          <small class="muted">${date(w.createdAt)}</small>
          ${w.rating ? stars(w.rating) : `<span class="pill warn">${icon('hourglass', 13)} بانتظار التقييم</span>`}</span>
      </button>`;
    }).join('');
  };
  $('#w-list').onclick = (e) => {
    const card = e.target.closest('[data-w]'); if (!card) return;
    openWork(items.find((w) => w.id === Number(card.dataset.w)), async () => { await load(); });
  };
  if (teacher) { $('#w-q').oninput = draw; $('#w-g').onchange = draw; $('#w-unrated').onchange = draw; }
  $('#w-new')?.addEventListener('click', () => uploadDialog(mId, cId, load));
  await load();
}

// ═════════ نافذة رفع عمل ═════════
function uploadDialog(semester, category, done) {
  let picked = [];
  const m = modal({
    title: 'رفع عمل جديد', cls: 'mid',
    body: `<form class="m-body" id="wf">
      <div class="field"><label for="wf-t">عنوان العمل</label><input class="input" id="wf-t" maxlength="120" required placeholder="مثال: مشروع المجسمات الهندسية"></div>
      <div class="field"><label for="wf-d">وصف قصير <span class="muted small">(اختياري)</span></label><textarea class="input ta" id="wf-d" rows="2" maxlength="2000" placeholder="اشرح عملك باختصار"></textarea></div>
      <label class="pick-files" id="wf-pick">${icon('upload', 26)}<b>اختر الملفات</b><span class="muted small">صور، PDF، Word، PowerPoint — حتى ١٠ ملفات</span>
        <input type="file" id="wf-f" multiple accept="${ACCEPT}" hidden></label>
      <div class="wf-files" id="wf-files"></div>
      <div class="bar" id="wf-bar" hidden><i></i></div>
      <div class="form-error" id="wf-err"></div></form>`,
    foot: `<button class="btn" data-no>إلغاء</button><button class="btn green" form="wf" type="submit">${icon('send', 17)} إرسال للمعلم</button>`,
  });
  const $m = (q) => m.el.querySelector(q);
  const drawFiles = () => {
    $m('#wf-files').innerHTML = picked.map((f, i) => `<div class="wf-file">${fileTypeBadge({ type: 'file', ext: f.name.split('.').pop().toLowerCase() })}
      <span>${fname(f.name)}<small class="muted"> · ${size(f.size)}</small></span><button type="button" class="kebab" data-rm="${i}" aria-label="إزالة">${icon('x', 15)}</button></div>`).join('');
  };
  $m('#wf-f').onchange = (e) => { picked = [...picked, ...e.target.files].slice(0, 10); e.target.value = ''; drawFiles(); };
  $m('#wf-files').onclick = (e) => { const b = e.target.closest('[data-rm]'); if (b) { picked.splice(Number(b.dataset.rm), 1); drawFiles(); } };
  $m('[data-no]').onclick = () => m.close();
  $m('#wf').onsubmit = async (e) => {
    e.preventDefault();
    const err = $m('#wf-err'); err.textContent = '';
    if (!$m('#wf-t').value.trim()) { err.textContent = 'اكتب عنوانًا لعملك.'; return; }
    if (!picked.length) { err.textContent = 'اختر ملفًا واحدًا على الأقل.'; return; }
    const btn = m.el.querySelector('[type=submit]'); btn.disabled = true;
    const fd = new FormData();
    fd.append('semester', semester); fd.append('category', category);
    fd.append('title', $m('#wf-t').value); fd.append('description', $m('#wf-d').value);
    fd.append('names', JSON.stringify(picked.map((f) => f.name)));
    const bar = $m('#wf-bar'); bar.hidden = false;
    if (picked.some((f) => f.size > CHUNK_OVER)) {
      // ملفات كبيرة: تُرفع على أجزاء ثم يُرسل العمل بمعرّفاتها
      const total = picked.reduce((s, f) => s + f.size, 0) || 1; let doneBytes = 0; const ids = [];
      try {
        for (const f of picked) {
          ids.push(await sendChunked(f, (p) => { bar.firstElementChild.style.width = `${((doneBytes + p * f.size) / total) * 95}%`; }));
          doneBytes += f.size;
        }
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; bar.hidden = true; return; }
      fd.append('chunks', JSON.stringify(ids));
    } else picked.forEach((f) => fd.append('files', f, 'file'));
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/works');
    xhr.upload.onprogress = (ev) => { if (ev.lengthComputable) bar.firstElementChild.style.width = `${(ev.loaded / ev.total) * 100}%`; };
    xhr.onload = () => {
      let d = {}; try { d = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) { m.close(); toast('تم إرسال عملك للمعلم بنجاح'); done(); }
      else { err.textContent = d.error || 'تعذّر الرفع.'; btn.disabled = false; bar.hidden = true; }
    };
    xhr.onerror = () => { err.textContent = 'انقطع الاتصال أثناء الرفع، حاول مرة أخرى.'; btn.disabled = false; bar.hidden = true; };
    xhr.send(fd);
  };
}

// ═════════ تفاصيل العمل + التقييم ═════════
function openWork(w, refresh) {
  const teacher = X.isTeacher();
  const m = modal({
    title: w.title, cls: 'mid',
    body: `<div class="m-body work-detail">
      ${teacher ? `<p class="wd-who">${icon('user', 16)} <b>${esc(w.student.name)}</b> · ${X.GRADE_NAMES[w.student.grade] || ''} · ${date(w.createdAt)}
        <a href="#/student/${w.student.id}" class="small">عرض تقرير الطالب</a></p>` : `<p class="muted small">أُرسل ${date(w.createdAt)}</p>`}
      ${w.description ? `<p class="wd-desc">${esc(w.description)}</p>` : ''}
      <div class="wd-files">${w.files.map((f) => IMG.has(f.ext)
        ? `<img class="zoomable wd-img" src="${fileUrl(f)}" alt="${esc(f.name)}" loading="lazy">`
        : `<div class="wd-file">${fileTypeBadge({ type: 'file', ext: f.ext })}<span>${fname(f.name)}<small class="muted"> · ${size(f.size)}</small></span>
            ${f.ext === 'pdf' ? `<button type="button" class="btn sm" data-pdf="${f.id}">${icon('eye', 15)} عرض</button>` : ''}
            <a class="btn sm" href="${fileUrl(f, 'download')}" download>${icon('download', 15)} تنزيل</a></div>`).join('')}</div>
      <div class="wd-rate">
        ${teacher ? `<h4>${icon('award', 18)} تقييم العمل</h4>
          <div class="star-pick" role="radiogroup" aria-label="التقييم">${[1, 2, 3, 4, 5].map((i) => `<button type="button" data-star="${i}" class="${w.rating && i <= w.rating ? 'on' : ''}" aria-label="${num(i)} نجوم">★</button>`).join('')}</div>
          <textarea class="input ta" id="wd-c" rows="2" maxlength="2000" placeholder="ملاحظة للطالب (اختياري)">${esc(w.comment)}</textarea>
          <label class="check-inline"><input type="checkbox" id="wd-f" ${w.featured ? 'checked' : ''}> ${icon('award', 15)} مشاركة مميزة <span class="muted small">(تظهر للطالب في «المشاركات المميزة»)</span></label>
          <div class="form-error" id="wd-err"></div>`
        : w.rating ? `<h4>تقييم المعلم</h4>${stars(w.rating, 'big')}${w.featured ? `<span class="pill green">${icon('award', 13)} مشاركة مميزة</span>` : ''}
            ${w.comment ? `<div class="feedback">${icon('essay', 16)}<div><b>ملاحظة المعلم</b><p>${esc(w.comment)}</p></div></div>` : ''}`
          : `<p class="pill warn">${icon('hourglass', 14)} لم يُقيَّم بعد</p>`}
      </div></div>`,
    foot: teacher ? `<button class="btn" data-no>إغلاق</button><button class="btn primary" data-save>${icon('check', 17)} حفظ التقييم</button>`
      : `<button class="btn danger" data-del>${icon('trash', 16)} حذف العمل</button><span style="flex:1"></span><button class="btn" data-no>إغلاق</button>`,
  });
  const $m = (q) => m.el.querySelector(q);
  $m('[data-no]').onclick = () => m.close();
  m.el.querySelectorAll('[data-pdf]').forEach((b) => b.onclick = () => {
    modal({ title: w.files.find((f) => f.id === Number(b.dataset.pdf)).name, cls: 'wide', body: `<div class="preview-body"><iframe src="/api/work-files/${b.dataset.pdf}/view#view=FitH" title="PDF"></iframe></div>` });
  });
  if (teacher) {
    let rating = w.rating || 0;
    const paint = () => m.el.querySelectorAll('[data-star]').forEach((b) => b.classList.toggle('on', Number(b.dataset.star) <= rating));
    m.el.querySelectorAll('[data-star]').forEach((b) => b.onclick = () => { rating = Number(b.dataset.star) === rating ? 0 : Number(b.dataset.star); paint(); });
    $m('[data-save]').onclick = async () => {
      try {
        await api(`/api/works/${w.id}/rate`, { method: 'POST', body: { rating: rating || null, comment: $m('#wd-c').value, featured: $m('#wd-f').checked } });
        toast('تم حفظ التقييم'); m.close(); refresh();
      } catch (e) { $m('#wd-err').textContent = e.message; }
    };
  } else {
    $m('[data-del]').onclick = async () => {
      if (!(await confirmDialog({ title: 'حذف العمل', danger: true, okText: 'حذف', message: `هل تريد حذف «${esc(w.title)}»؟ سيُحذف تقييمه أيضًا ولا يمكن التراجع.` }))) return;
      try { await api(`/api/works/${w.id}`, { method: 'DELETE' }); toast('تم حذف العمل'); m.close(); refresh(); } catch (e) { toast(e.message, 'err'); }
    };
  }
}

// ═════════ تقرير الطالب الفردي (المعلم) ═════════
export async function viewStudentReport(id) {
  if (!X.isTeacher()) return X.go('#/home');
  let d;
  try { d = await api(`/api/students/${id}/report`); } catch (e) { if (e.status === 404) return X.notFound(e.message); throw e; }
  const { student: st, quizzes, works } = d;
  const done = quizzes.filter((q) => q.status === 'submitted');
  const graded = done.filter((q) => !q.pending);
  const avgPct = graded.length ? Math.round(graded.reduce((a, q) => a + pct(q.score, q.max), 0) / graded.length) : null;
  const rated = works.filter((w) => w.rating);
  const avgStars = rated.length ? rated.reduce((a, w) => a + w.rating, 0) / rated.length : null;
  const where = (q) => `${X.sec(q.section)?.title || ''} · ${X.sem(q.semester)?.short || ''} · ${X.cat(q.section, q.category)?.title || ''}`;
  X.main.innerHTML = `<div class="container">
    ${X.crumbs([{ label: 'الرئيسية', href: '#/home' }, { label: 'لوحة التحكم', href: '#/dashboard' }, { label: st.name }])}
    <div class="report-top">
      <div id="rep-card"></div>
      <div class="report-side">
        <div class="panel rep-meta"><a class="btn sm back-btn" href="#/dashboard">${icon('arrowR', 16)} رجوع</a>
          <p class="muted small">${st.lastLogin ? `آخر دخول ${date(st.lastLogin)}` : ''}</p></div>
        <div id="rep-rate"></div>
      </div>
    </div>
    <div class="stats">
      <div class="stat"><span class="s-ic">${icon('exam', 24)}</span><div><b>${num(done.length)} / ${num(quizzes.length)}</b><span>اختبار تم حلّه</span></div></div>
      <div class="stat g"><span class="s-ic">${icon('award', 24)}</span><div><b>${avgPct === null ? '—' : num(avgPct) + '٪'}</b><span>متوسط الدرجات</span></div></div>
      <div class="stat"><span class="s-ic">${icon('work', 24)}</span><div><b>${num(works.length)}</b><span>عمل مرفوع</span></div></div>
      <div class="stat g"><span class="s-ic">${icon('featured', 24)}</span><div><b>${avgStars === null ? '—' : fmt(avgStars) + ' ★'}</b><span>متوسط تقييم الأعمال</span></div></div>
    </div>
    <div class="panel"><h2>${icon('clipboard', 20)} نتائج الاختبارات</h2>
      ${quizzes.length ? `<div class="rep-list">${quizzes.map((q) => {
        const res = q.status === 'submitted'
          ? (q.pending ? `<span class="pill warn">${fmt(q.score)} / ${fmt(q.max)} · ${num(q.pending)} مقالي بانتظار التصحيح</span>`
            : `<span class="pill green">${fmt(q.score)} / ${fmt(q.max)} (${num(pct(q.score, q.max))}٪)</span>`)
          : q.status === 'in_progress' ? '<span class="pill">يحلّ الآن</span>' : '<span class="pill red">لم يحلّه</span>';
        return `<div class="rep-row"><div class="rep-main"><b>${esc(q.title)}</b><small>${esc(where(q))}${q.submittedAt ? ' · ' + date(q.submittedAt) : ''}${q.late ? ' · <span class="bad-txt">متأخر</span>' : ''}</small></div>
          ${res}${q.submissionId && q.status === 'submitted' ? `<a class="btn sm" href="#/quiz/${q.quizId}/sub/${q.submissionId}">${icon('grade', 15)} ${q.pending ? 'تصحيح' : 'عرض'}</a>` : ''}</div>`;
      }).join('')}</div>` : '<p class="muted">لا توجد اختبارات منشورة لصفّ هذا الطالب بعد.</p>'}
    </div>
    <div class="panel" style="margin-top:18px"><h2>${icon('work', 20)} أعمال الطالب</h2>
      ${works.length ? `<div class="rep-list">${works.map((w) => `<div class="rep-row">
        <div class="rep-main"><b>${esc(w.title)}</b><small>${esc(X.cat('student-work', w.category)?.title || '')} · ${esc(X.sem(w.semester)?.short || '')} · ${date(w.createdAt)}</small></div>
        ${w.rating ? stars(w.rating) : '<span class="pill warn">بانتظار التقييم</span>'}${w.featured ? `<span class="pill green">${icon('award', 13)} مميز</span>` : ''}
        <a class="btn sm" href="#/s/student-work/${w.semester}/${w.category}?student=${st.id}">${icon('eye', 15)} فتح</a></div>`).join('')}</div>`
        : '<p class="muted">لم يرفع الطالب أي أعمال بعد.</p>'}
    </div></div>`;
  const cardStats = [[`${num(done.length)}/${num(quizzes.length)}`, 'اختبار'], [avgPct === null ? '—' : `${num(avgPct)}٪`, 'المتوسط'], [num(works.length), 'عمل']];
  const drawCard = (p) => { $('#rep-card').innerHTML = profileCard(p, { stats: cardStats }); };
  drawCard(st);
  const rp = teacherRatingPanel(st, (np) => drawCard(np));
  $('#rep-rate').innerHTML = rp.html; rp.bind();
}
