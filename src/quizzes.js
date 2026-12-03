// الاختبارات الإلكترونية: أسئلة اختيار من متعدد (تصحيح تلقائي) وأسئلة مقالية (يصححها المعلم)
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const S = require('./structure');
const D = require('./db');
const ST = require('./storage');
const A = require('./auth');
const AC = require('./access');

const LATE_GRACE_SEC = 120;
const ar = (n) => Number(n).toLocaleString('ar-SA'); // مهلة إضافية بعد انتهاء الوقت قبل اعتبار التسليم متأخرًا

const IMG_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
const MAX_ANSWER_IMAGES = 3;

function imageExt(file) {
  const fd = fs.openSync(file, 'r'); const b = Buffer.alloc(12); fs.readSync(fd, b, 0, 12, 0); fs.closeSync(fd);
  const hex = b.toString('hex');
  if (hex.startsWith('89504e47')) return 'png';
  if (hex.startsWith('ffd8ff')) return 'jpg';
  if (b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP') return 'webp';
  return null;
}

module.exports = function registerQuizzes(app, { HttpError, wrap }) {
  const upload = multer({
    storage: multer.diskStorage({ destination: D.TMP_DIR, filename: (req, file, cb) => cb(null, crypto.randomUUID()) }),
    limits: { fileSize: 12 * 1024 * 1024, files: 1, fields: 5 },
  });
  // حفظ صورة مرفوعة بعد التحقق من أنها صورة فعلًا
  async function storeImage(req, meta) {
    const tmp = req.file?.path;
    try {
      if (!req.file) throw new HttpError(400, 'لم يتم إرسال صورة.');
      const ext = imageExt(tmp);
      if (!ext) throw new HttpError(415, 'الملف ليس صورة مدعومة (PNG أو JPG أو WEBP).');
      const key = `img-${crypto.randomUUID()}.${ext}`;
      await ST.putFile(key, tmp);
      const r = D.db.prepare(`INSERT INTO quiz_images (kind, quiz_id, student_id, question_id, storage_key, mime, size) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(meta.kind, meta.quizId ?? null, meta.studentId ?? null, meta.questionId ?? null, key, IMG_MIME[ext], req.file.size);
      return Number(r.lastInsertRowid);
    } catch (e) { if (tmp) fs.rm(tmp, { force: true }, () => {}); throw e; }
  }
  function removeImages(rows) {
    const del = D.db.prepare('DELETE FROM quiz_images WHERE id = ?');
    for (const r of rows) del.run(r.id);
    D.releaseFiles(rows);
  }
  // صور الأسئلة غير المستخدمة في أي اختبار (بعد يوم من رفعها، تحسبًا لمحرر لم يُحفظ بعد)
  function cleanupQuestionImages() {
    const used = new Set();
    for (const q of D.db.prepare('SELECT questions FROM quizzes').all()) for (const x of json(q.questions, [])) if (x.image) used.add(x.image);
    removeImages(D.db.prepare(`SELECT * FROM quiz_images WHERE kind = 'question' AND created_at < datetime('now', '-1 day')`).all().filter((r) => !used.has(r.id)));
  }
  const answerImages = (quizId, studentId) => {
    const out = {};
    for (const r of D.db.prepare(`SELECT id, question_id FROM quiz_images WHERE kind = 'answer' AND quiz_id = ? AND student_id = ? ORDER BY id`).all(quizId, studentId))
      (out[r.question_id] ||= []).push(r.id);
    return out;
  };

  const T = A.requireTeacher;
  const U = A.requireUser;
  const json = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };
  const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
  const toDate = (s) => new Date(s.replace(' ', 'T') + 'Z');

  function requireStudent(req, res, next) {
    const s = A.readSession(req);
    if (s?.role === 'student') { req.session = s; return next(); }
    res.status(403).json({ error: 'هذه الصفحة مخصصة للطلاب.' });
  }

  function readLoc(src) {
    const loc = { section: String(src.section || ''), semester: String(src.semester || ''), category: String(src.category || '') };
    if (!S.isValidLocation(loc.section, loc.semester, loc.category)) throw new HttpError(400, 'الموقع غير صالح.');
    if (!S.allowsQuizzes(loc.section, loc.category)) throw new HttpError(400, 'لا يمكن إنشاء اختبارات في هذا التصنيف.');
    return loc;
  }

  // التحقق من بيانات الاختبار القادمة من المحرر
  function readQuiz(body) {
    const title = String(body?.title || '').trim();
    if (title.length < 2 || title.length > 150) throw new HttpError(400, 'عنوان الاختبار مطلوب (من ٢ إلى ١٥٠ حرفًا).');
    const description = String(body?.description || '').trim().slice(0, 2000);
    const timeLimit = Math.max(0, Math.min(600, Math.round(Number(body?.timeLimit) || 0)));
    const raw = Array.isArray(body?.questions) ? body.questions : [];
    if (!raw.length) throw new HttpError(400, 'أضف سؤالًا واحدًا على الأقل.');
    if (raw.length > 200) throw new HttpError(400, 'الحد الأقصى ٢٠٠ سؤال.');
    const seen = new Set();
    const questions = raw.map((q, i) => {
      const n = ar(i + 1);
      const type = q?.type === 'essay' ? 'essay' : q?.type === 'mcq' ? 'mcq' : null;
      if (!type) throw new HttpError(400, `نوع السؤال ${n} غير صالح.`);
      const text = String(q.text || '').trim();
      if (!text) throw new HttpError(400, `اكتب نص السؤال ${n}.`);
      if (text.length > 5000) throw new HttpError(400, `نص السؤال ${n} طويل جدًا.`);
      const points = Number(q.points);
      if (!Number.isFinite(points) || points <= 0 || points > 100) throw new HttpError(400, `درجة السؤال ${n} يجب أن تكون بين ٠٫٥ و١٠٠.`);
      let id = String(q.id || '').replace(/[^\w-]/g, '').slice(0, 40) || crypto.randomUUID();
      if (seen.has(id)) id = crypto.randomUUID();
      seen.add(id);
      const out = { id, type, text, points: Math.round(points * 2) / 2 };
      if (q.image) {
        const img = D.db.prepare(`SELECT id FROM quiz_images WHERE id = ? AND kind = 'question'`).get(Number(q.image));
        if (!img) throw new HttpError(400, `صورة السؤال ${n} غير موجودة، أعد رفعها.`);
        out.image = img.id;
      }
      if (type === 'mcq') {
        const options = (Array.isArray(q.options) ? q.options : []).map((o) => String(o ?? '').trim());
        if (options.length < 2 || options.length > 8) throw new HttpError(400, `السؤال ${n}: يجب أن يحتوي على خيارين إلى ثمانية خيارات.`);
        if (options.some((o) => !o)) throw new HttpError(400, `السؤال ${n}: لا تترك خيارًا فارغًا.`);
        if (options.some((o) => o.length > 500)) throw new HttpError(400, `السؤال ${n}: أحد الخيارات طويل جدًا.`);
        const correct = q.correct === null || q.correct === undefined || q.correct === '' ? NaN : Number(q.correct);
        if (!Number.isInteger(correct) || correct < 0 || correct >= options.length) throw new HttpError(400, `السؤال ${n}: حدّد الإجابة الصحيحة.`);
        Object.assign(out, { options, correct });
      }
      return out;
    });
    return { title, description, timeLimit, published: body?.published ? 1 : 0, showAnswers: body?.showAnswers ? 1 : 0, questions };
  }

  const getQuiz = (id) => {
    const q = D.db.prepare('SELECT * FROM quizzes WHERE id = ?').get(Number(id));
    if (!q) throw new HttpError(404, 'الاختبار غير موجود.');
    q.questions = json(q.questions, []);
    return q;
  };
  const maxScore = (quiz) => quiz.questions.reduce((s, q) => s + q.points, 0);

  // حساب الدرجة: الاختياري تلقائيًا، والمقالي من تصحيح المعلم
  function grade(quiz, sub) {
    const answers = json(sub.answers, {});
    const imgs = answerImages(quiz.id, sub.student_id);
    const essays = json(sub.essay_scores, {});
    let score = 0; let auto = 0; let pending = 0;
    const perQuestion = {};
    for (const q of quiz.questions) {
      const a = answers[q.id];
      if (q.type === 'mcq') {
        const ok = a !== undefined && a !== null && Number(a) === q.correct;
        const pts = ok ? q.points : 0;
        score += pts; auto += pts; perQuestion[q.id] = { points: pts, correct: ok };
      } else {
        const answered = (typeof a === 'string' && a.trim() !== '') || Boolean(imgs[q.id]?.length);
        if (essays[q.id] !== undefined && essays[q.id] !== null) { score += essays[q.id]; perQuestion[q.id] = { points: essays[q.id] }; }
        else if (!answered) perQuestion[q.id] = { points: 0 }; // سؤال مقالي متروك = صفر دون حاجة لتصحيح
        else { pending++; perQuestion[q.id] = { points: null }; }
      }
    }
    return { score: Math.round(score * 100) / 100, auto, max: maxScore(quiz), pending, perQuestion };
  }

  function deadlineInfo(quiz, sub) {
    if (!quiz.time_limit || !sub) return { remaining: null };
    const end = toDate(sub.started_at).getTime() + quiz.time_limit * 60e3;
    return { remaining: Math.max(0, Math.round((end - Date.now()) / 1000)), end };
  }

  // نسخة الاختبار للطالب: بدون الإجابات الصحيحة إلا بعد التسليم إذا سمح المعلم
  function studentQuizView(quiz, sub) {
    const submitted = sub?.status === 'submitted';
    const reveal = submitted && quiz.show_answers;
    const base = {
      id: quiz.id, title: quiz.title, description: quiz.description, timeLimit: quiz.time_limit,
      section: quiz.section, semester: quiz.semester, category: quiz.category, max: maxScore(quiz), count: quiz.questions.length,
      questions: quiz.questions.map((q) => ({ id: q.id, type: q.type, text: q.text, points: q.points, options: q.options, image: q.image, ...(reveal && q.type === 'mcq' ? { correct: q.correct } : {}) })),
    };
    let mine = null;
    if (sub) {
      mine = { images: answerImages(quiz.id, sub.student_id), status: sub.status, startedAt: sub.started_at, submittedAt: sub.submitted_at, late: Boolean(sub.late), ...deadlineInfo(quiz, sub) };
      if (submitted) {
        const g = grade(quiz, sub);
        Object.assign(mine, { answers: json(sub.answers, {}), score: g.score, auto: g.auto, max: g.max, pending: g.pending, feedback: sub.feedback || '' });
        mine.perQuestion = reveal ? g.perQuestion
          : Object.fromEntries(Object.entries(g.perQuestion).map(([k, v]) => [k, { points: quiz.questions.find((q) => q.id === k)?.type === 'essay' ? v.points : undefined }]));
      } else mine.answers = json(sub.answers, {});
    }
    return { quiz: base, mine };
  }

  // المعلم يعدّل ويحذف اختباراته فقط؛ المشرف يدير الجميع
  const ownerName = (id) => (id ? D.db.prepare('SELECT name FROM teachers WHERE id = ?').get(id)?.name || 'معلم محذوف' : null);
  function mustOwnQuiz(req, quiz) {
    if (!A.owns(req.session, quiz.owner_id)) throw new HttpError(403, `هذا الاختبار من إضافة ${ownerName(quiz.owner_id) || 'المشرف'}، ولا يمكنك تعديله.`);
  }
  const teacherQuizView = (quiz, req) => ({
    owner: ownerName(quiz.owner_id), mine: A.owns(req?.session, quiz.owner_id),
    id: quiz.id, title: quiz.title, description: quiz.description, timeLimit: quiz.time_limit, published: Boolean(quiz.published),
    showAnswers: Boolean(quiz.show_answers), section: quiz.section, semester: quiz.semester, category: quiz.category,
    questions: quiz.questions, max: maxScore(quiz), createdAt: quiz.created_at, updatedAt: quiz.updated_at,
  });

  // ───── القائمة ─────
  app.get('/api/quizzes', U, wrap((req, res) => {
    const loc = readLoc(req.query);
    if (!AC.canSee(req.session, loc.section)) throw new HttpError(404, 'هذا المحتوى غير متاح لصفّك.');
    const teacher = A.isStaff(req.session);
    const rows = D.db.prepare(`SELECT * FROM quizzes WHERE section = ? AND semester = ? AND category = ? ${teacher ? '' : 'AND published = 1'}
                               ORDER BY created_at DESC, id DESC`).all(loc.section, loc.semester, loc.category);
    const items = rows.map((q) => {
      q.questions = json(q.questions, []);
      const o = { id: q.id, title: q.title, description: q.description, timeLimit: q.time_limit, count: q.questions.length, max: maxScore(q),
        published: Boolean(q.published), createdAt: q.created_at,
        mcq: q.questions.filter((x) => x.type === 'mcq').length, essay: q.questions.filter((x) => x.type === 'essay').length };
      if (teacher) {
        const subs = D.db.prepare(`SELECT * FROM submissions WHERE quiz_id = ? AND status = 'submitted'`).all(q.id);
        o.submissions = subs.length;
        o.owner = ownerName(q.owner_id); o.mine = A.owns(req.session, q.owner_id);
        o.pendingGrading = subs.filter((s) => grade(q, s).pending > 0).length;
      } else {
        const sub = D.db.prepare('SELECT * FROM submissions WHERE quiz_id = ? AND student_id = ?').get(q.id, req.session.student.id);
        o.myStatus = sub?.status || null;
        if (sub?.status === 'submitted') { const g = grade(q, sub); Object.assign(o, { myScore: g.score, myPending: g.pending }); }
      }
      return o;
    });
    res.json({ items });
  }));

  // ───── عرض اختبار ─────
  app.get('/api/quizzes/:id', U, wrap((req, res) => {
    const quiz = getQuiz(req.params.id);
    if (A.isStaff(req.session)) return res.json({ quiz: teacherQuizView(quiz, req) });
    if (!quiz.published || !AC.canSee(req.session, quiz.section)) throw new HttpError(404, 'الاختبار غير متاح.');
    const sub = D.db.prepare('SELECT * FROM submissions WHERE quiz_id = ? AND student_id = ?').get(quiz.id, req.session.student.id);
    res.json(studentQuizView(quiz, sub));
  }));

  // ───── إدارة المعلم ─────
  app.post('/api/quizzes', T, wrap((req, res) => {
    const loc = readLoc(req.body);
    const q = readQuiz(req.body);
    const r = D.db.prepare(`INSERT INTO quizzes (section, semester, category, title, description, time_limit, published, show_answers, questions, owner_id)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(loc.section, loc.semester, loc.category, q.title, q.description, q.timeLimit, q.published, q.showAnswers, JSON.stringify(q.questions), A.ownerIdOf(req.session));
    linkImages(Number(r.lastInsertRowid), q.questions);
    res.status(201).json({ quiz: teacherQuizView(getQuiz(Number(r.lastInsertRowid)), req) });
  }));

  app.put('/api/quizzes/:id', T, wrap((req, res) => {
    const old = getQuiz(req.params.id);
    mustOwnQuiz(req, old);
    const q = readQuiz(req.body);
    D.db.prepare(`UPDATE quizzes SET title = ?, description = ?, time_limit = ?, published = ?, show_answers = ?, questions = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(q.title, q.description, q.timeLimit, q.published, q.showAnswers, JSON.stringify(q.questions), old.id);
    linkImages(old.id, q.questions); cleanupQuestionImages();
    res.json({ quiz: teacherQuizView(getQuiz(old.id), req) });
  }));

  function linkImages(quizId, questions) {
    const upd = D.db.prepare(`UPDATE quiz_images SET quiz_id = ? WHERE id = ? AND kind = 'question'`);
    for (const q of questions) if (q.image) upd.run(quizId, q.image);
  }

  app.patch('/api/quizzes/:id/publish', T, wrap((req, res) => {
    const q = getQuiz(req.params.id);
    mustOwnQuiz(req, q);
    D.db.prepare(`UPDATE quizzes SET published = ?, updated_at = datetime('now') WHERE id = ?`).run(req.body?.published ? 1 : 0, q.id);
    res.json({ ok: true });
  }));

  app.delete('/api/quizzes/:id', T, wrap((req, res) => {
    const q = getQuiz(req.params.id);
    mustOwnQuiz(req, q);
    D.db.prepare('DELETE FROM quizzes WHERE id = ?').run(q.id);
    removeImages(D.db.prepare(`SELECT * FROM quiz_images WHERE kind = 'answer' AND quiz_id = ?`).all(q.id));
    cleanupQuestionImages();
    res.json({ ok: true });
  }));

  app.get('/api/quizzes/:id/submissions', T, wrap((req, res) => {
    const quiz = getQuiz(req.params.id);
    const rows = D.db.prepare(`SELECT s.*, st.name, st.grade FROM submissions s JOIN students st ON st.id = s.student_id
                               WHERE s.quiz_id = ? ORDER BY s.submitted_at IS NULL, s.submitted_at DESC`).all(quiz.id);
    res.json({
      quiz: teacherQuizView(quiz, req),
      submissions: rows.map((s) => {
        const g = grade(quiz, s);
        return { id: s.id, studentId: s.student_id, name: s.name, grade: s.grade, status: s.status, late: Boolean(s.late),
          startedAt: s.started_at, submittedAt: s.submitted_at, score: g.score, max: g.max, pending: g.pending };
      }),
    });
  }));

  app.get('/api/submissions/:id', T, wrap((req, res) => {
    const s = D.db.prepare(`SELECT s.*, st.name, st.grade FROM submissions s JOIN students st ON st.id = s.student_id WHERE s.id = ?`).get(Number(req.params.id));
    if (!s) throw new HttpError(404, 'التسليم غير موجود.');
    const quiz = getQuiz(s.quiz_id);
    const g = grade(quiz, s);
    res.json({
      quiz: teacherQuizView(quiz, req),
      submission: { id: s.id, name: s.name, grade: s.grade, status: s.status, late: Boolean(s.late),
        startedAt: s.started_at, submittedAt: s.submitted_at, answers: json(s.answers, {}), essayScores: json(s.essay_scores, {}), images: answerImages(quiz.id, s.student_id),
        feedback: s.feedback || '', ...g },
    });
  }));

  app.post('/api/submissions/:id/grade', T, wrap((req, res) => {
    const s = D.db.prepare('SELECT * FROM submissions WHERE id = ?').get(Number(req.params.id));
    if (!s) throw new HttpError(404, 'التسليم غير موجود.');
    const quiz = getQuiz(s.quiz_id);
    const input = req.body?.essayScores || {};
    const scores = {};
    for (const q of quiz.questions.filter((x) => x.type === 'essay')) {
      const v = input[q.id];
      if (v === undefined || v === null || v === '') continue;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > q.points) throw new HttpError(400, `درجة السؤال المقالي يجب أن تكون بين ٠ و${ar(q.points)}.`);
      scores[q.id] = Math.round(n * 100) / 100;
    }
    D.db.prepare(`UPDATE submissions SET essay_scores = ?, feedback = ?, graded_at = datetime('now') WHERE id = ?`)
      .run(JSON.stringify(scores), String(req.body?.feedback || '').slice(0, 3000), s.id);
    res.json({ ok: true });
  }));

  // السماح للطالب بإعادة الاختبار
  app.delete('/api/submissions/:id', T, wrap((req, res) => {
    const sub = D.db.prepare('SELECT * FROM submissions WHERE id = ?').get(Number(req.params.id));
    if (!sub) throw new HttpError(404, 'التسليم غير موجود.');
    D.db.prepare('DELETE FROM submissions WHERE id = ?').run(sub.id);
    removeImages(D.db.prepare(`SELECT * FROM quiz_images WHERE kind = 'answer' AND quiz_id = ? AND student_id = ?`).all(sub.quiz_id, sub.student_id));
    res.json({ ok: true });
  }));

  // ───── الطالب: بدء الاختبار، حفظ الإجابات، التسليم ─────
  function studentSub(req, quiz) {
    return D.db.prepare('SELECT * FROM submissions WHERE quiz_id = ? AND student_id = ?').get(quiz.id, req.session.student.id);
  }
  function publishedQuiz(id, req) {
    const quiz = getQuiz(id);
    if (!quiz.published || !AC.canSee(req.session, quiz.section)) throw new HttpError(404, 'الاختبار غير متاح.');
    return quiz;
  }
  function cleanAnswers(quiz, raw) {
    const out = {};
    for (const q of quiz.questions) {
      const a = raw?.[q.id];
      if (a === undefined || a === null || a === '') continue;
      if (q.type === 'mcq') { const n = Number(a); if (Number.isInteger(n) && n >= 0 && n < q.options.length) out[q.id] = n; }
      else out[q.id] = String(a).slice(0, 20000);
    }
    return out;
  }

  app.post('/api/quizzes/:id/start', requireStudent, wrap((req, res) => {
    const quiz = publishedQuiz(req.params.id, req);
    if (!studentSub(req, quiz)) D.db.prepare('INSERT INTO submissions (quiz_id, student_id) VALUES (?, ?)').run(quiz.id, req.session.student.id);
    res.json(studentQuizView(quiz, studentSub(req, quiz)));
  }));

  app.post('/api/quizzes/:id/save', requireStudent, wrap((req, res) => {
    const quiz = publishedQuiz(req.params.id, req);
    const sub = studentSub(req, quiz);
    if (!sub) throw new HttpError(400, 'لم تبدأ الاختبار بعد.');
    if (sub.status === 'submitted') throw new HttpError(409, 'تم تسليم الاختبار مسبقًا.');
    D.db.prepare('UPDATE submissions SET answers = ? WHERE id = ?').run(JSON.stringify(cleanAnswers(quiz, req.body?.answers)), sub.id);
    res.json({ ok: true, ...deadlineInfo(quiz, sub) });
  }));

  app.post('/api/quizzes/:id/submit', requireStudent, wrap((req, res) => {
    const quiz = publishedQuiz(req.params.id, req);
    const sub = studentSub(req, quiz);
    if (!sub) throw new HttpError(400, 'لم تبدأ الاختبار بعد.');
    if (sub.status === 'submitted') throw new HttpError(409, 'تم تسليم الاختبار مسبقًا.');
    const d = deadlineInfo(quiz, sub);
    const late = d.end && Date.now() > d.end + LATE_GRACE_SEC * 1000 ? 1 : 0;
    D.db.prepare(`UPDATE submissions SET answers = ?, status = 'submitted', submitted_at = ?, late = ? WHERE id = ?`)
      .run(JSON.stringify(cleanAnswers(quiz, req.body?.answers)), now(), late, sub.id);
    res.json(studentQuizView(quiz, studentSub(req, quiz)));
  }));

  // ───── الصور ─────
  app.post('/api/quiz-images', T, upload.single('file'), wrap(async (req, res) => {
    res.status(201).json({ id: await storeImage(req, { kind: 'question' }) });
  }));

  app.post('/api/quizzes/:id/answer-images', requireStudent, upload.single('file'), wrap(async (req, res) => {
    try {
      const quiz = publishedQuiz(req.params.id, req);
      const sub = studentSub(req, quiz);
      if (!sub || sub.status !== 'in_progress') throw new HttpError(409, 'لا يمكن إرفاق صور بعد التسليم.');
      const q = quiz.questions.find((x) => x.id === String(req.body?.questionId || ''));
      if (!q || q.type !== 'essay') throw new HttpError(400, 'يمكن إرفاق الصور في الأسئلة المقالية فقط.');
      if ((answerImages(quiz.id, sub.student_id)[q.id] || []).length >= MAX_ANSWER_IMAGES)
        throw new HttpError(400, `الحد الأقصى ${MAX_ANSWER_IMAGES} صور لكل سؤال.`);
      res.status(201).json({ id: await storeImage(req, { kind: 'answer', quizId: quiz.id, studentId: sub.student_id, questionId: q.id }) });
    } catch (e) { if (req.file?.path) fs.rm(req.file.path, { force: true }, () => {}); throw e; }
  }));

  app.delete('/api/quiz-images/:id', U, wrap((req, res) => {
    const img = D.db.prepare('SELECT * FROM quiz_images WHERE id = ?').get(Number(req.params.id));
    if (!img) throw new HttpError(404, 'الصورة غير موجودة.');
    if (req.session.role === 'student') {
      const sub = img.kind === 'answer' && img.student_id === req.session.student.id
        && D.db.prepare('SELECT status FROM submissions WHERE quiz_id = ? AND student_id = ?').get(img.quiz_id, img.student_id);
      if (!sub || sub.status !== 'in_progress') throw new HttpError(403, 'لا يمكن حذف هذه الصورة.');
    } else if (img.kind !== 'question') throw new HttpError(403, 'لا يمكن حذف صور إجابات الطلاب.');
    if (img.kind === 'question') { res.json({ ok: true }); return; } // تُحذف لاحقًا إذا لم تعد مستخدمة
    removeImages([img]);
    res.json({ ok: true });
  }));

  app.get('/api/quiz-images/:id', U, wrap(async (req, res) => {
    const img = D.db.prepare('SELECT * FROM quiz_images WHERE id = ?').get(Number(req.params.id));
    if (!img) throw new HttpError(404, 'الصورة غير موجودة.');
    if (req.session.role === 'student') {
      const ok = img.kind === 'answer' ? img.student_id === req.session.student.id
        : Boolean(img.quiz_id && AC.canSee(req.session, D.db.prepare('SELECT section FROM quizzes WHERE id = ? AND published = 1').get(img.quiz_id)?.section || 'none'));
      if (!ok) throw new HttpError(404, 'الصورة غير موجودة.');
    }
    const file = await ST.filePath(img.storage_key);
    if (!file) throw new HttpError(404, 'الصورة غير موجودة.');
    res.set({ 'Content-Type': img.mime, 'Cache-Control': 'private, max-age=86400', 'Content-Disposition': 'inline' });
    res.sendFile(file);
  }));

  // ───── تقرير الطالب الفردي (المعلم) ─────
  app.get('/api/students/:id/report', T, wrap((req, res) => {
    const st = D.db.prepare('SELECT * FROM students WHERE id = ?').get(Number(req.params.id));
    if (!st) throw new HttpError(404, 'الطالب غير موجود.');
    const session = { role: 'student', student: st };
    const f = AC.sectionFilter(session);
    const quizzes = D.db.prepare(`SELECT * FROM quizzes WHERE published = 1${f.sql} ORDER BY created_at DESC`).all(...f.params);
    const subs = new Map(D.db.prepare('SELECT * FROM submissions WHERE student_id = ?').all(st.id).map((s) => [s.quiz_id, s]));
    // اختبارات حلّها الطالب ثم أصبحت مسودة تظهر أيضًا
    for (const s of subs.values()) if (!quizzes.some((q) => q.id === s.quiz_id)) { const q = D.db.prepare('SELECT * FROM quizzes WHERE id = ?').get(s.quiz_id); if (q) quizzes.push(q); }
    const rows = quizzes.map((q) => {
      q.questions = json(q.questions, []);
      const sub = subs.get(q.id);
      const base = { quizId: q.id, title: q.title, section: q.section, semester: q.semester, category: q.category, max: maxScore(q), createdAt: q.created_at };
      if (!sub) return { ...base, status: 'not_started' };
      if (sub.status !== 'submitted') return { ...base, status: 'in_progress', submissionId: sub.id };
      const g = grade(q, sub);
      return { ...base, status: 'submitted', submissionId: sub.id, score: g.score, pending: g.pending, submittedAt: sub.submitted_at, late: Boolean(sub.late) };
    });
    const works = D.db.prepare('SELECT id, title, semester, category, rating, featured, created_at FROM works WHERE student_id = ? ORDER BY created_at DESC').all(st.id)
      .map((w) => ({ id: w.id, title: w.title, semester: w.semester, category: w.category, rating: w.rating, featured: Boolean(w.featured), createdAt: w.created_at }));
    res.json({ student: require('./profile').publicProfile(st, { forTeacher: true }), quizzes: rows, works });
  }));

  // أعداد الاختبارات لكل تصنيف (لعرضها على البطاقات)
  app.get('/api/quiz-counts', U, (req, res) => {
    const teacher = A.isStaff(req.session);
    const f = AC.sectionFilter(req.session);
    res.json({ counts: D.db.prepare(`SELECT section, semester, category, COUNT(*) AS quizzes FROM quizzes WHERE 1 = 1 ${teacher ? '' : 'AND published = 1'}${f.sql}
                                     GROUP BY section, semester, category`).all(...f.params) });
  });
};
