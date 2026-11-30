// الملف الشخصي للطالب (بأسلوب ديسكورد): الاسم، كلمة المرور، الصورة الشخصية، البانر (يدعم GIF)، الألوان، النبذة
// + تقييم المعلم للطالب من ٥ نجوم
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const D = require('./db');
const A = require('./auth');
const N = require('./names');

// أعمدة جديدة لجدول الطلاب (ترحيل آمن للقواعد الموجودة)
const COLS = {
  bio: 'TEXT', color1: 'TEXT', color2: 'TEXT',
  avatar_key: 'TEXT', avatar_mime: 'TEXT', banner_key: 'TEXT', banner_mime: 'TEXT',
  teacher_rating: 'INTEGER', teacher_note: 'TEXT', rated_at: 'TEXT',
};
const have = new Set(D.db.prepare('PRAGMA table_info(students)').all().map((c) => c.name));
for (const [c, t] of Object.entries(COLS)) if (!have.has(c)) D.db.exec(`ALTER TABLE students ADD COLUMN ${c} ${t}`);

const MIME = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
const LIMIT_MB = { avatar: 4, banner: 8 };
const HEX = /^#[0-9a-f]{6}$/i;

function imageType(file) {
  const fd = fs.openSync(file, 'r'); const b = Buffer.alloc(12); fs.readSync(fd, b, 0, 12, 0); fs.closeSync(fd);
  const hex = b.toString('hex'); const txt = b.toString('latin1');
  if (hex.startsWith('89504e47')) return 'png';
  if (hex.startsWith('ffd8ff')) return 'jpg';
  if (txt.startsWith('GIF87a') || txt.startsWith('GIF89a')) return 'gif';
  if (txt.startsWith('RIFF') && txt.slice(8, 12) === 'WEBP') return 'webp';
  return null;
}

// شكل الملف الشخصي كما يُرسل للواجهة
function publicProfile(st, { forTeacher = false } = {}) {
  return {
    id: st.id, name: st.name, grade: st.grade, bio: st.bio || '', color1: st.color1 || null, color2: st.color2 || null,
    avatar: st.avatar_key ? `/api/students/${st.id}/avatar?v=${st.avatar_key.replace(/\W/g, '').slice(-10)}` : null,
    banner: st.banner_key ? `/api/students/${st.id}/banner?v=${st.banner_key.replace(/\W/g, '').slice(-10)}` : null,
    rating: st.teacher_rating || null, ratedAt: st.rated_at || null,
    ...(forTeacher ? { note: st.teacher_note || '' } : {}),
    createdAt: st.created_at, lastLogin: st.last_login,
  };
}

module.exports = function registerProfile(app, { HttpError, wrap }) {
  const T = A.requireTeacher;
  const U = A.requireUser;
  const getStudent = (id) => {
    const st = D.db.prepare('SELECT * FROM students WHERE id = ?').get(Number(id));
    if (!st) throw new HttpError(404, 'الطالب غير موجود.');
    return st;
  };
  function requireStudent(req, res, next) {
    const s = A.readSession(req);
    if (s?.role === 'student') { req.session = s; return next(); }
    res.status(403).json({ error: 'هذه الصفحة مخصصة للطلاب.' });
  }

  // ───── ملفي ─────
  app.get('/api/profile', requireStudent, wrap((req, res) => {
    res.json({ profile: publicProfile(getStudent(req.session.student.id)) });
  }));

  app.patch('/api/profile', requireStudent, wrap((req, res) => {
    const st = getStudent(req.session.student.id);
    const b = req.body || {};
    const upd = {};
    if (b.name !== undefined) {
      const name = N.cleanName(b.name);
      const problem = N.nameProblem(name);
      if (problem) throw new HttpError(400, problem);
      const key = N.nameKey(name);
      if (key !== st.name_key && D.db.prepare('SELECT 1 FROM students WHERE name_key = ? AND grade = ? AND id != ?').get(key, st.grade, st.id))
        throw new HttpError(409, 'يوجد طالب آخر بهذا الاسم في صفّك. أضف اسمك الرباعي.');
      Object.assign(upd, { name, name_key: key });
    }
    if (b.bio !== undefined) upd.bio = String(b.bio).replace(/\r/g, '').trim().slice(0, 190);
    for (const c of ['color1', 'color2']) {
      if (b[c] === undefined) continue;
      if (b[c] === null || b[c] === '') upd[c] = null;
      else if (HEX.test(b[c])) upd[c] = b[c].toLowerCase();
      else throw new HttpError(400, 'لون غير صالح.');
    }
    const keys = Object.keys(upd);
    if (keys.length) D.db.prepare(`UPDATE students SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => upd[k]), st.id);
    res.json({ profile: publicProfile(getStudent(st.id)) });
  }));

  app.post('/api/profile/password', requireStudent, wrap((req, res) => {
    const st = getStudent(req.session.student.id);
    const { current, next } = req.body || {};
    if (!bcrypt.compareSync(String(current || ''), st.password_hash)) throw new HttpError(400, 'كلمة المرور الحالية غير صحيحة.');
    if (typeof next !== 'string' || next.length < 6) throw new HttpError(400, 'كلمة المرور الجديدة يجب أن تكون ٦ أحرف على الأقل.');
    D.db.prepare('UPDATE students SET password_hash = ?, token_version = token_version + 1 WHERE id = ?').run(bcrypt.hashSync(next, 10), st.id);
    A.issueSession(res, req, getStudent(st.id)); // الأجهزة الأخرى تخرج، وهذا الجهاز يبقى داخلًا
    res.json({ ok: true });
  }));

  // ───── الصورة الشخصية والبانر (PNG/JPG/WEBP/GIF) ─────
  const upload = multer({
    storage: multer.diskStorage({ destination: D.TMP_DIR, filename: (req, file, cb) => cb(null, crypto.randomUUID()) }),
    limits: { fileSize: LIMIT_MB.banner * 1024 * 1024, files: 1, fields: 2 },
  });
  for (const kind of ['avatar', 'banner']) {
    app.post(`/api/profile/${kind}`, requireStudent, upload.single('file'), wrap((req, res) => {
      const tmp = req.file?.path;
      try {
        if (!req.file) throw new HttpError(400, 'لم يتم إرسال صورة.');
        if (req.file.size > LIMIT_MB[kind] * 1024 * 1024) throw new HttpError(413, `حجم ${kind === 'avatar' ? 'الصورة الشخصية' : 'البانر'} يجب ألا يتجاوز ${LIMIT_MB[kind]} ميجابايت.`);
        const ext = imageType(tmp);
        if (!ext) throw new HttpError(415, 'الملف ليس صورة مدعومة (PNG أو JPG أو WEBP أو GIF).');
        const st = getStudent(req.session.student.id);
        const key = `${kind}-${crypto.randomUUID()}.${ext}`;
        fs.renameSync(tmp, path.join(D.FILES_DIR, key));
        D.db.prepare(`UPDATE students SET ${kind}_key = ?, ${kind}_mime = ? WHERE id = ?`).run(key, MIME[ext], st.id);
        if (st[`${kind}_key`]) fs.rm(path.join(D.FILES_DIR, st[`${kind}_key`]), { force: true }, () => {});
        res.json({ profile: publicProfile(getStudent(st.id)) });
      } catch (e) { if (tmp) fs.rm(tmp, { force: true }, () => {}); throw e; }
    }));
    app.delete(`/api/profile/${kind}`, requireStudent, wrap((req, res) => {
      const st = getStudent(req.session.student.id);
      if (st[`${kind}_key`]) fs.rm(path.join(D.FILES_DIR, st[`${kind}_key`]), { force: true }, () => {});
      D.db.prepare(`UPDATE students SET ${kind}_key = NULL, ${kind}_mime = NULL WHERE id = ?`).run(st.id);
      res.json({ profile: publicProfile(getStudent(st.id)) });
    }));
    // يراها صاحبها والمعلم فقط
    app.get(`/api/students/:id/${kind}`, U, wrap((req, res) => {
      const st = getStudent(req.params.id);
      if (req.session.role !== 'teacher' && req.session.student.id !== st.id) throw new HttpError(404, 'غير موجود.');
      if (!st[`${kind}_key`]) throw new HttpError(404, 'لا توجد صورة.');
      res.set({ 'Content-Type': st[`${kind}_mime`], 'Cache-Control': 'private, max-age=604800' });
      res.sendFile(path.join(D.FILES_DIR, st[`${kind}_key`]));
    }));
  }

  // ───── تقييم المعلم للطالب ─────
  app.post('/api/students/:id/rating', T, wrap((req, res) => {
    const st = getStudent(req.params.id);
    const r = req.body?.rating === null || req.body?.rating === '' || req.body?.rating === 0 ? null : Number(req.body?.rating);
    if (r !== null && (!Number.isInteger(r) || r < 1 || r > 5)) throw new HttpError(400, 'التقييم من ١ إلى ٥ نجوم.');
    D.db.prepare(`UPDATE students SET teacher_rating = ?, teacher_note = ?, rated_at = datetime('now') WHERE id = ?`)
      .run(r, String(req.body?.note || '').trim().slice(0, 1000), st.id);
    res.json({ profile: publicProfile(getStudent(st.id), { forTeacher: true }) });
  }));
};

module.exports.publicProfile = publicProfile;
