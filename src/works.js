// أعمال الطلاب: كل طالب يرفع أعماله ويراها وحده، والمعلم يراها جميعًا ويقيّمها (لا يرفع فيها)
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const S = require('./structure');
const D = require('./db');
const ST = require('./storage');
const C = require('./chunks');
const A = require('./auth');
const { ALLOWED, INLINE, checkSignature } = require('./filetypes');

const UPLOAD_CATEGORIES = ['projects', 'activities', 'photos']; // «المشاركات المميزة» يختارها المعلم
const MAX_FILES = 10;
const MAX_MB = Number(process.env.MAX_UPLOAD_MB || 500);

D.migrate(() => D.db.exec(`
  CREATE TABLE IF NOT EXISTS works (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id  INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    semester    TEXT NOT NULL,
    category    TEXT NOT NULL,
    title       TEXT NOT NULL,
    description TEXT,
    rating      INTEGER,
    comment     TEXT,
    featured    INTEGER NOT NULL DEFAULT 0,
    rated_at    TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_works_student ON works(student_id, semester, category);
  CREATE TABLE IF NOT EXISTS work_files (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    work_id     INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    ext         TEXT NOT NULL,
    size        INTEGER NOT NULL,
    storage_key TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_work_files ON work_files(work_id);
`));

module.exports = function registerWorks(app, { HttpError, wrap }) {
  const T = A.requireTeacher;
  const U = A.requireUser;
  const isTeacher = (req) => A.isStaff(req.session);
  const files = (workId) => D.db.prepare('SELECT id, name, ext, size FROM work_files WHERE work_id = ? ORDER BY id').all(workId);
  const pub = (w) => ({
    id: w.id, semester: w.semester, category: w.category, title: w.title, description: w.description || '',
    rating: w.rating, comment: w.comment || '', featured: Boolean(w.featured), ratedAt: w.rated_at, createdAt: w.created_at,
    student: w.student_name ? { id: w.student_id, name: w.student_name, grade: w.student_grade } : undefined,
    files: files(w.id),
  });
  const getWork = (id) => {
    const w = D.db.prepare(`SELECT w.*, s.name AS student_name, s.grade AS student_grade FROM works w JOIN students s ON s.id = w.student_id WHERE w.id = ?`).get(Number(id));
    if (!w) throw new HttpError(404, 'العمل غير موجود.');
    return w;
  };
  // الطالب يصل لأعماله فقط؛ المعلم يصل للجميع
  const mustOwnOrTeacher = (req, w) => {
    if (!isTeacher(req) && w.student_id !== req.session.student?.id) throw new HttpError(404, 'العمل غير موجود.');
  };

  // ───── القائمة ─────
  app.get('/api/works', U, wrap((req, res) => {
    const semester = String(req.query.semester || '');
    const category = String(req.query.category || '');
    if (!S.findSemester(semester) || !S.findCategory('student-work', category)) throw new HttpError(400, 'الموقع غير صالح.');
    const where = ['w.semester = ?']; const params = [semester];
    if (category === 'featured') where.push('w.featured = 1'); else { where.push('w.category = ?'); params.push(category); }
    if (!isTeacher(req)) { where.push('w.student_id = ?'); params.push(req.session.student.id); }
    else {
      if (req.query.grade) { where.push('s.grade = ?'); params.push(String(req.query.grade)); }
      if (req.query.studentId) { where.push('w.student_id = ?'); params.push(Number(req.query.studentId)); }
    }
    const rows = D.db.prepare(`SELECT w.*, s.name AS student_name, s.grade AS student_grade FROM works w JOIN students s ON s.id = w.student_id
                               WHERE ${where.join(' AND ')} ORDER BY w.created_at DESC, w.id DESC LIMIT 500`).all(...params);
    res.json({ items: rows.map(pub) });
  }));

  app.get('/api/works/counts', U, wrap((req, res) => {
    const mine = isTeacher(req) ? '' : 'WHERE student_id = ?';
    const p = isTeacher(req) ? [] : [req.session.student.id];
    const rows = D.db.prepare(`SELECT semester, category, COUNT(*) AS works FROM works ${mine} GROUP BY semester, category`).all(...p);
    const featured = D.db.prepare(`SELECT semester, 'featured' AS category, COUNT(*) AS works FROM works WHERE featured = 1 ${mine ? 'AND student_id = ?' : ''} GROUP BY semester`).all(...p);
    const unrated = isTeacher(req) ? D.db.prepare('SELECT COUNT(*) AS c FROM works WHERE rating IS NULL').get().c : undefined;
    res.json({ counts: [...rows, ...featured], unrated });
  }));

  // ───── رفع عمل جديد (الطالب فقط) ─────
  const upload = multer({
    storage: multer.diskStorage({ destination: D.TMP_DIR, filename: (req, file, cb) => cb(null, crypto.randomUUID()) }),
    limits: { fileSize: MAX_MB * 1024 * 1024, files: MAX_FILES, fields: 20 },
  });
  function requireStudent(req, res, next) {
    const s = A.readSession(req);
    if (s?.role === 'student') { req.session = s; return next(); }
    res.status(403).json({ error: 'رفع الأعمال متاح للطلاب فقط، ويستطيع المعلم عرضها وتقييمها.' });
  }

  app.post('/api/works', requireStudent, upload.array('files', MAX_FILES), wrap(async (req, res) => {
    if (!req.files?.length && req.body?.chunks) { // ملفات كبيرة رُفعت على أجزاء
      let ids = []; try { ids = JSON.parse(req.body.chunks); } catch {}
      req.files = (Array.isArray(ids) ? ids : []).slice(0, MAX_FILES).map((id) => C.take(req, id));
    }
    const tmp = (req.files || []).map((f) => f.path);
    const saved = [];
    try {
      const semester = String(req.body?.semester || '');
      const category = String(req.body?.category || '');
      if (!S.findSemester(semester)) throw new HttpError(400, 'الفصل الدراسي غير صالح.');
      if (!UPLOAD_CATEGORIES.includes(category)) throw new HttpError(400, 'اختر تصنيفًا صالحًا (مشاريع، أنشطة، صور).');
      const title = String(req.body?.title || '').replace(/\s+/g, ' ').trim();
      if (title.length < 2 || title.length > 120) throw new HttpError(400, 'اكتب عنوانًا لعملك (من ٢ إلى ١٢٠ حرفًا).');
      const description = String(req.body?.description || '').trim().slice(0, 2000);
      if (!req.files?.length) throw new HttpError(400, 'أرفق ملفًا واحدًا على الأقل.');
      // أسماء الملفات تأتي في حقل names بترميز UTF-8 لتجنب تشويه الأسماء العربية
      let names = []; try { names = JSON.parse(req.body?.names || '[]'); } catch {}
      const prepared = req.files.map((f, i) => {
        const name = String(names[i] || f.originalname || 'file').replace(/[\u0000-\u001f<>:"/\\|?*]/g, '').trim().slice(0, 150) || 'ملف';
        const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
        if (!ALLOWED[ext]) throw new HttpError(415, `«${name}»: نوع غير مدعوم. المسموح: PDF وWord وPowerPoint والصور.`);
        if (!checkSignature(f.path, ext)) throw new HttpError(415, `«${name}»: محتوى الملف لا يطابق امتداده.`);
        return { f, name, ext };
      });
      for (const p of prepared) {
        p.key = `work-${crypto.randomUUID()}.${p.ext}`;
        await ST.putFile(p.key, p.f.path); saved.push(p.key);
      }
      const id = D.tx(() => {
        const r = D.db.prepare('INSERT INTO works (student_id, semester, category, title, description) VALUES (?, ?, ?, ?, ?)')
          .run(req.session.student.id, semester, category, title, description);
        const wid = Number(r.lastInsertRowid);
        const ins = D.db.prepare('INSERT INTO work_files (work_id, name, ext, size, storage_key) VALUES (?, ?, ?, ?, ?)');
        for (const p of prepared) ins.run(wid, p.name, p.ext, p.f.size, p.key);
        return wid;
      });
      res.status(201).json({ work: pub(getWork(id)) });
    } catch (e) {
      for (const t of tmp) fs.rm(t, { force: true }, () => {});
      D.releaseFiles(saved);
      throw e;
    }
  }));

  // حذف العمل: صاحبه فقط
  app.delete('/api/works/:id', requireStudent, wrap((req, res) => {
    const w = getWork(req.params.id);
    if (w.student_id !== req.session.student.id) throw new HttpError(404, 'العمل غير موجود.');
    const keys = D.db.prepare('SELECT storage_key FROM work_files WHERE work_id = ?').all(w.id);
    D.db.prepare('DELETE FROM works WHERE id = ?').run(w.id);
    D.releaseFiles(keys);
    res.json({ ok: true });
  }));

  // ───── التقييم (المعلم فقط) ─────
  app.post('/api/works/:id/rate', T, wrap((req, res) => {
    const w = getWork(req.params.id);
    const rating = req.body?.rating === null || req.body?.rating === '' ? null : Number(req.body?.rating);
    if (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 5)) throw new HttpError(400, 'التقييم من ١ إلى ٥ نجوم.');
    D.db.prepare(`UPDATE works SET rating = ?, comment = ?, featured = ?, rated_at = datetime('now') WHERE id = ?`)
      .run(rating, String(req.body?.comment || '').trim().slice(0, 2000), req.body?.featured ? 1 : 0, w.id);
    res.json({ work: pub(getWork(w.id)) });
  }));

  // ───── عرض الملفات ─────
  async function sendWorkFile(req, res, inline) {
    const f = D.db.prepare('SELECT * FROM work_files WHERE id = ?').get(Number(req.params.id));
    if (!f) throw new HttpError(404, 'الملف غير موجود.');
    mustOwnOrTeacher(req, getWork(f.work_id));
    const file = await ST.filePath(f.storage_key);
    if (!file) throw new HttpError(404, 'الملف غير موجود على الخادم.');
    const disp = inline && INLINE.has(f.ext) ? 'inline' : 'attachment';
    const ascii = f.name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
    res.set({ 'Content-Type': ALLOWED[f.ext], 'Cache-Control': 'private, max-age=300',
      'Content-Disposition': `${disp}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name)}` });
    res.sendFile(file);
  }
  app.get('/api/work-files/:id/view', U, wrap((req, res) => sendWorkFile(req, res, true)));
  app.get('/api/work-files/:id/download', U, wrap((req, res) => sendWorkFile(req, res, false)));
};
