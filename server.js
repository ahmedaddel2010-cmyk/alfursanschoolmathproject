// خادم موقع قسم الرياضيات — Express + SQLite، والتخزين على القرص (Railway) أو Netlify Blobs (Netlify)
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');

const bcrypt = require('bcryptjs');
const S = require('./src/structure');
const D = require('./src/db');
const ST = require('./src/storage');
const A = require('./src/auth');
const AC = require('./src/access');
const { AsyncLocalStorage } = require('async_hooks');
const reqCtx = new AsyncLocalStorage(); // لمعرفة صاحب الطلب داخل publicNode

A.init();
const app = express();
app.set('trust proxy', process.env.TRUST_PROXY === '1' ? 1 : false);
app.disable('x-powered-by');
// في وضع Netlify: نتأكد أن البيانات محدّثة، ونحفظ أي تعديل قبل إرسال الرد
app.use((req, res, next) => {
  if (!D.BLOBS) return next();
  D.refresh().catch((e) => console.error('refresh failed', e.message)).then(() => {
    const gen = D.currentGeneration();
    const end = res.end;
    res.end = function (...args) {
      res.end = end;
      D.persist(gen).then(() => end.apply(res, args), (e) => {
        if (!e.retry) console.error('save failed', e);
        if (res.headersSent) return end.apply(res, args);
        const body = JSON.stringify({ error: e.retry ? e.message : 'تعذّر حفظ البيانات، أعد المحاولة.', retry: true });
        res.statusCode = 503;
        for (const h of ['Content-Disposition', 'ETag', 'Last-Modified', 'Content-Range']) res.removeHeader(h);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Length', Buffer.byteLength(body));
        end.call(res, body);
      });
      return res;
    };
    next();
  });
});
app.use((req, res, next) => reqCtx.run(req, next));
app.use(express.json({ limit: '1mb' }));
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'SAMEORIGIN' });
  next();
});

// ───────── أدوات مساعدة ─────────
const { ALLOWED, INLINE, checkSignature } = require('./src/filetypes');
const MAX_MB = Number(process.env.MAX_UPLOAD_MB || 500);

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const wrap = (fn) => (req, res, next) => { try { const r = fn(req, res, next); if (r?.catch) r.catch(next); } catch (e) { next(e); } };

function cleanName(raw) {
  const name = String(raw ?? '').normalize('NFC').replace(/[\u0000-\u001f<>:"/\\|?*]/g, '').replace(/\s+/g, ' ').trim();
  if (!name || name === '.' || name === '..') throw new HttpError(400, 'الاسم غير صالح.');
  if (name.length > 180) throw new HttpError(400, 'الاسم طويل جدًا.');
  return name;
}
function splitPath(rel) {
  return String(rel || '').split(/[\\/]+/).map((s) => s.trim()).filter((s) => s && s !== '.' && s !== '..').map(cleanName);
}
const extOf = (name) => (name.includes('.') ? name.split('.').pop().toLowerCase() : '');

function readLoc(src) {
  const loc = { section: String(src.section || ''), semester: String(src.semester || ''), category: String(src.category || '') };
  if (!S.isValidLocation(loc.section, loc.semester, loc.category)) throw new HttpError(400, 'الموقع (القسم أو الفصل أو التصنيف) غير صالح.');
  return loc;
}
function mustSee(req, section) {
  if (!AC.canSee(req.session, section)) throw new HttpError(404, 'هذا المحتوى غير متاح لصفّك.');
}
// أعمال الطلاب يرفعها الطلاب فقط عبر نظام الأعمال، لا عبر مدير الملفات
function readWriteLoc(src) {
  const loc = readLoc(src);
  if (loc.section === 'student-work') throw new HttpError(400, 'أعمال الطلاب يرفعها الطلاب أنفسهم، ويستطيع المعلم عرضها وتقييمها.');
  return loc;
}
function readParent(loc, raw) {
  if (raw === undefined || raw === null || raw === '' || raw === 'root') return null;
  const p = D.getNode(Number(raw));
  if (!p || p.type !== 'folder' || p.section !== loc.section || p.semester !== loc.semester || p.category !== loc.category)
    throw new HttpError(404, 'المجلد الوجهة غير موجود.');
  return p.id;
}
function mustNode(id) { const n = D.getNode(Number(id)); if (!n) throw new HttpError(404, 'العنصر غير موجود.'); return n; }

function locationLabel(n) {
  const sec = S.findSection(n.section); const sem = S.findSemester(n.semester); const cat = S.findCategory(n.section, n.category);
  return { section: sec?.title, semester: sem?.title, category: cat?.title };
}
const teacherName = (id) => (id ? D.db.prepare('SELECT name FROM teachers WHERE id = ?').get(id)?.name || 'معلم محذوف' : null);
function publicNode(n, withStats = false) {
  const sess = reqCtx.getStore()?.session;
  const o = {
    id: n.id, type: n.type, name: n.name, ext: n.ext, size: n.size, parentId: n.parent_id,
    section: n.section, semester: n.semester, category: n.category, createdAt: n.created_at, updatedAt: n.updated_at,
  };
  if (n.type === 'link') { o.url = n.url; o.hasCover = Boolean(n.cover_key); }
  if (A.isStaff(sess)) { o.owner = teacherName(n.owner_id); o.mine = A.owns(sess, n.owner_id); }
  if (withStats && n.type === 'folder') o.stats = D.folderStats(n.id);
  return o;
}

// ───────── الهيكل والمصادقة ─────────
app.get('/api/structure', (req, res) => res.json({ sections: S.SECTIONS, semesters: S.SEMESTERS }));
app.get('/api/me', (req, res) => {
  const s = A.readSession(req);
  if (!s) return res.json({ role: A.readGate(req) ? 'gate' : 'guest' });
  if (s.role === 'teacher') return res.json({ role: 'teacher', id: s.teacher.id, name: s.teacher.name, username: s.teacher.username });
  if (s.role === 'moderator') return res.json({ role: 'moderator', name: 'المشرف ModA' });
  const st = D.db.prepare('SELECT * FROM students WHERE id = ?').get(s.student.id);
  const p = require('./src/profile').publicProfile(st);
  res.json({ role: 'student', id: st.id, name: st.name, grade: st.grade, avatar: p.avatar, color1: p.color1 });
});

// ───────── حسابات الطلاب (الاسم الحقيقي + الصف + كلمة المرور) ─────────
const N = require('./src/names');
const GRADES = ['grade-1', 'grade-2', 'grade-3'];
function readGrade(raw) {
  const grade = String(raw || '');
  if (!GRADES.includes(grade)) throw new HttpError(400, 'يرجى اختيار الصف.');
  return grade;
}
const publicStudent = (st) => require('./src/profile').publicProfile(st, { forTeacher: true });

app.post('/api/students/register', A.loginRateLimit, wrap((req, res) => {
  const name = N.cleanName(req.body?.name);
  const problem = N.nameProblem(name);
  if (problem) throw new HttpError(400, problem);
  const grade = readGrade(req.body?.grade);
  const password = String(req.body?.password || '');
  if (password.length < 6) throw new HttpError(400, 'كلمة المرور يجب أن تكون ٦ أحرف على الأقل.');
  const key = N.nameKey(name);
  if (D.db.prepare('SELECT 1 FROM students WHERE name_key = ? AND grade = ?').get(key, grade))
    throw new HttpError(409, 'يوجد حساب بهذا الاسم في هذا الصف. إذا كان حسابك فسجّل الدخول، وإلا فاكتب اسمك الرباعي.');
  const r = D.db.prepare(`INSERT INTO students (name, name_key, grade, password_hash, last_login) VALUES (?, ?, ?, ?, datetime('now'))`)
    .run(name, key, grade, bcrypt.hashSync(password, 10));
  const st = D.db.prepare('SELECT * FROM students WHERE id = ?').get(Number(r.lastInsertRowid));
  A.issueSession(res, req, st);
  res.status(201).json({ ok: true, role: 'student', name: st.name });
}));

app.post('/api/students/login', A.loginRateLimit, wrap((req, res) => {
  const grade = String(req.body?.grade || '');
  const key = N.nameKey(req.body?.name);
  const pw = String(req.body?.password || '');
  const st = D.db.prepare('SELECT * FROM students WHERE name_key = ? AND grade = ?').all(key, grade)
    .find((x) => bcrypt.compareSync(pw, x.password_hash));
  if (!st) throw new HttpError(401, 'الاسم أو الصف أو كلمة المرور غير صحيحة.');
  req.resetLoginAttempts();
  D.db.prepare(`UPDATE students SET last_login = datetime('now') WHERE id = ?`).run(st.id);
  A.issueSession(res, req, st);
  res.json({ ok: true, role: 'student', name: st.name });
}));

app.post('/api/auth/login', A.loginRateLimit, (req, res) => {
  if (!A.verifyPassword(req.body?.password)) return res.status(401).json({ error: 'كلمة المرور غير صحيحة.' });
  req.resetLoginAttempts();
  A.issueSession(res, req, 'gate'); // الخطوة الثانية: الدخول بحساب المعلم الخاص أو إنشاء حساب
  res.json({ ok: true, role: 'gate' });
});

// ───────── حسابات المعلمين ─────────
// لا يمكن إنشاء حساب أو الدخول إليه إلا بعد إدخال كلمة مرور المعلمين المشتركة
const USERNAME = /^[A-Za-z0-9_.-]{3,24}$/;
const publicTeacher = (t) => ({
  id: t.id, name: t.name, username: t.username, createdAt: t.created_at, lastLogin: t.last_login,
  items: D.db.prepare("SELECT COUNT(*) AS c FROM nodes WHERE owner_id = ? AND type != 'folder'").get(t.id).c,
  quizzes: D.db.prepare('SELECT COUNT(*) AS c FROM quizzes WHERE owner_id = ?').get(t.id).c,
});
function mustGate(req) {
  if (!A.readGate(req)) throw new HttpError(401, 'أدخل كلمة مرور المعلمين أولًا.');
}
app.post('/api/teachers/register', A.loginRateLimit, wrap((req, res) => {
  mustGate(req);
  const name = String(req.body?.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  if (name.length < 3) throw new HttpError(400, 'اكتب اسمك كما سيظهر للطلاب (٣ أحرف على الأقل).');
  if (!USERNAME.test(username)) throw new HttpError(400, 'اسم المستخدم من ٣ إلى ٢٤ حرفًا إنجليزيًا أو رقمًا (مسموح . _ -).');
  if (password.length < 6) throw new HttpError(400, 'كلمة المرور يجب أن تكون ٦ أحرف على الأقل.');
  if (D.db.prepare('SELECT 1 FROM teachers WHERE username = ?').get(username)) throw new HttpError(409, 'اسم المستخدم مستخدم من قبل، اختر اسمًا آخر.');
  const r = D.db.prepare(`INSERT INTO teachers (name, username, password_hash, last_login) VALUES (?, ?, ?, datetime('now'))`)
    .run(name, username, bcrypt.hashSync(password, 10));
  const t = D.db.prepare('SELECT * FROM teachers WHERE id = ?').get(Number(r.lastInsertRowid));
  A.issueSession(res, req, { teacher: t });
  res.status(201).json({ ok: true, role: 'teacher', name: t.name });
}));
app.post('/api/teachers/login', A.loginRateLimit, wrap((req, res) => {
  mustGate(req);
  const t = D.db.prepare('SELECT * FROM teachers WHERE username = ?').get(String(req.body?.username || '').trim());
  if (!t || !bcrypt.compareSync(String(req.body?.password || ''), t.password_hash))
    throw new HttpError(401, 'اسم المستخدم أو كلمة المرور غير صحيحة.');
  req.resetLoginAttempts();
  D.db.prepare(`UPDATE teachers SET last_login = datetime('now') WHERE id = ?`).run(t.id);
  A.issueSession(res, req, { teacher: t });
  res.json({ ok: true, role: 'teacher', name: t.name });
}));
app.post('/api/teachers/me/password', A.requireTeacher, wrap((req, res) => {
  if (req.session.role !== 'teacher') throw new HttpError(400, 'هذه العملية لحسابات المعلمين.');
  const t = D.db.prepare('SELECT * FROM teachers WHERE id = ?').get(req.session.tid);
  if (!bcrypt.compareSync(String(req.body?.current || ''), t.password_hash)) throw new HttpError(400, 'كلمة المرور الحالية غير صحيحة.');
  const next = String(req.body?.next || '');
  if (next.length < 6) throw new HttpError(400, 'كلمة المرور الجديدة يجب أن تكون ٦ أحرف على الأقل.');
  D.db.prepare('UPDATE teachers SET password_hash = ?, token_version = token_version + 1 WHERE id = ?').run(bcrypt.hashSync(next, 10), t.id);
  A.issueSession(res, req, { teacher: D.db.prepare('SELECT * FROM teachers WHERE id = ?').get(t.id) });
  res.json({ ok: true });
}));
app.get('/api/teachers', A.requireMod, (req, res) => {
  res.json({ teachers: D.db.prepare('SELECT * FROM teachers ORDER BY name').all().map(publicTeacher) });
});
app.post('/api/teachers/:id/password', A.requireMod, wrap((req, res) => {
  const pw = String(req.body?.password || '');
  if (pw.length < 6) throw new HttpError(400, 'كلمة المرور يجب أن تكون ٦ أحرف على الأقل.');
  const r = D.db.prepare('UPDATE teachers SET password_hash = ?, token_version = token_version + 1 WHERE id = ?').run(bcrypt.hashSync(pw, 10), Number(req.params.id));
  if (!r.changes) throw new HttpError(404, 'الحساب غير موجود.');
  res.json({ ok: true });
}));
// حذف حساب معلم: يبقى ما أضافه في الموقع، ولا يستطيع حذفه بعد ذلك إلا المشرف
app.delete('/api/teachers/:id', A.requireMod, wrap((req, res) => {
  const r = D.db.prepare('DELETE FROM teachers WHERE id = ?').run(Number(req.params.id));
  if (!r.changes) throw new HttpError(404, 'الحساب غير موجود.');
  res.json({ ok: true });
}));
// ───────── المشرف ModA ─────────
app.post('/api/auth/mod-login', A.loginRateLimit, (req, res) => {
  if (!A.verifyModPassword(req.body?.password)) return res.status(401).json({ error: 'كلمة مرور المشرف غير صحيحة.' });
  req.resetLoginAttempts();
  A.issueSession(res, req, 'moderator');
  res.json({ ok: true, role: 'moderator' });
});
// تعيين كلمة مرور جديدة للمعلمين (بدون معرفة القديمة) — يُخرج جميع المعلمين
app.post('/api/mod/teacher-password', A.requireMod, wrap((req, res) => {
  const next = String(req.body?.next || '');
  if (next.length < 8) throw new HttpError(400, 'كلمة مرور المعلمين يجب أن تكون ٨ أحرف على الأقل.');
  A.setPassword(next);
  res.json({ ok: true });
}));
app.post('/api/mod/password', A.requireMod, wrap((req, res) => {
  const { current, next } = req.body || {};
  if (!A.verifyModPassword(current)) throw new HttpError(400, 'كلمة المرور الحالية غير صحيحة.');
  if (typeof next !== 'string' || next.length < 8) throw new HttpError(400, 'كلمة المرور الجديدة يجب أن تكون ٨ أحرف على الأقل.');
  A.setModPassword(next);
  A.issueSession(res, req, 'moderator');
  res.json({ ok: true });
}));
app.post('/api/auth/logout', (req, res) => { A.clearSession(res); res.json({ ok: true }); });
// تغيير كلمة مرور المعلمين متاح للمشرف ModA فقط (/api/mod/teacher-password)

// ───────── تصفح المحتوى (للطلاب المسجلين والمعلمين) ─────────
app.get('/api/nodes', A.requireUser, wrap((req, res) => {
  const loc = readLoc(req.query);
  mustSee(req, loc.section);
  const parentId = readParent(loc, req.query.parent);
  res.json({
    items: D.listChildren(loc, parentId).map((n) => publicNode(n, true)),
    breadcrumb: D.breadcrumb(parentId),
    folder: parentId ? publicNode(D.getNode(parentId)) : null,
  });
}));

app.get('/api/nodes/:id', A.requireUser, wrap((req, res) => {
  const n = mustNode(req.params.id);
  mustSee(req, n.section);
  res.json({ node: publicNode(n, true), breadcrumb: D.breadcrumb(n.parent_id), location: locationLabel(n) });
}));

app.get('/api/counts', A.requireUser, wrap((req, res) => {
  const f = AC.sectionFilter(req.session);
  const rows = D.db.prepare(`SELECT section, semester, category, COUNT(*) AS files FROM nodes WHERE type != 'folder'${f.sql}
                             GROUP BY section, semester, category`).all(...f.params);
  res.json({ counts: rows });
}));

app.get('/api/search', A.requireUser, wrap((req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 1) return res.json({ results: [] });
  const like = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
  const f = AC.sectionFilter(req.session);
  const rows = D.db.prepare(`SELECT * FROM nodes WHERE name LIKE ? ESCAPE '\\'${f.sql} ORDER BY type DESC, updated_at DESC LIMIT 150`).all(like, ...f.params);
  res.json({
    results: rows.map((n) => ({ ...publicNode(n), location: locationLabel(n), path: D.breadcrumb(n.parent_id) })),
  });
}));

app.get('/api/recent', A.requireUser, wrap((req, res) => {
  const f = AC.sectionFilter(req.session);
  const rows = D.db.prepare(`SELECT * FROM nodes WHERE type != 'folder'${f.sql} ORDER BY created_at DESC, id DESC LIMIT ?`)
    .all(...f.params, Math.min(Number(req.query.limit) || 12, 50));
  res.json({ items: rows.map((n) => ({ ...publicNode(n), location: locationLabel(n), path: D.breadcrumb(n.parent_id) })) });
}));

async function sendFile(req, res, inline) {
  const n = mustNode(req.params.id);
  mustSee(req, n.section);
  if (n.type !== 'file') throw new HttpError(400, 'العنصر ليس ملفًا.');
  const full = await ST.filePath(n.storage_key);
  if (!full) throw new HttpError(404, 'الملف غير موجود على الخادم.');
  const disp = inline && INLINE.has(n.ext) ? 'inline' : 'attachment';
  const ascii = n.name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
  res.set({
    'Content-Type': ALLOWED[n.ext] || 'application/octet-stream',
    'Content-Disposition': `${disp}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(n.name)}`,
    'Cache-Control': 'private, max-age=300',
  });
  res.sendFile(full);
}
app.get('/api/files/:id/view', A.requireUser, wrap((req, res) => sendFile(req, res, true)));
app.get('/api/files/:id/download', A.requireUser, wrap((req, res) => sendFile(req, res, false)));

// ───────── إدارة المحتوى (للمعلمين فقط) ─────────
const T = A.requireTeacher;

app.get('/api/stats', T, wrap((req, res) => {
  const t = D.db.prepare(`SELECT
      SUM(type != 'folder') AS files, SUM(type = 'folder') AS folders, COALESCE(SUM(size), 0) AS bytes FROM nodes`).get();
  const bySection = D.db.prepare(`SELECT section, COUNT(*) AS files FROM nodes WHERE type != 'folder' GROUP BY section`).all();
  const students = D.db.prepare('SELECT COUNT(*) AS c FROM students').get().c;
  res.json({ files: t.files || 0, folders: t.folders || 0, bytes: t.bytes || 0, students, bySection });
}));

app.get('/api/students', T, (req, res) => {
  res.json({ students: D.db.prepare('SELECT * FROM students ORDER BY created_at DESC, id DESC').all().map(publicStudent) });
});
app.post('/api/students/:id/password', T, wrap((req, res) => {
  const pw = String(req.body?.password || '');
  if (pw.length < 6) throw new HttpError(400, 'كلمة المرور يجب أن تكون ٦ أحرف على الأقل.');
  const r = D.db.prepare('UPDATE students SET password_hash = ?, token_version = token_version + 1 WHERE id = ?').run(bcrypt.hashSync(pw, 10), Number(req.params.id));
  if (!r.changes) throw new HttpError(404, 'الطالب غير موجود.');
  res.json({ ok: true });
}));
app.delete('/api/students/:id', A.requireMod, wrap((req, res) => {
  const id = Number(req.params.id);
  // ملفات الطالب (أعماله وصور إجاباته) تُحذف مع حسابه
  const keys = [
    ...D.db.prepare('SELECT f.storage_key FROM work_files f JOIN works w ON w.id = f.work_id WHERE w.student_id = ?').all(id),
    ...D.db.prepare(`SELECT storage_key FROM quiz_images WHERE kind = 'answer' AND student_id = ?`).all(id),
    ...D.db.prepare('SELECT avatar_key AS storage_key FROM students WHERE id = ? AND avatar_key IS NOT NULL').all(id),
    ...D.db.prepare('SELECT banner_key AS storage_key FROM students WHERE id = ? AND banner_key IS NOT NULL').all(id),
  ];
  const r = D.db.prepare('DELETE FROM students WHERE id = ?').run(id);
  if (!r.changes) throw new HttpError(404, 'الطالب غير موجود.');
  D.db.prepare(`DELETE FROM quiz_images WHERE kind = 'answer' AND student_id = ?`).run(id);
  D.releaseFiles(keys);
  res.json({ ok: true });
}));

app.post('/api/folders', T, wrap((req, res) => {
  const loc = readWriteLoc(req.body);
  const parentId = readParent(loc, req.body.parentId);
  const name = cleanName(req.body.name);
  if (D.findChild(loc, parentId, name, 'folder')) throw new HttpError(409, 'يوجد مجلد بالاسم نفسه في هذا المكان.');
  const node = D.insertNode({ ...loc, parent_id: parentId, type: 'folder', name: D.uniqueName(loc, parentId, name), owner_id: A.ownerIdOf(req.session) });
  res.status(201).json({ node: publicNode(node) });
}));

// إنشاء مسار مجلدات كامل (يُستخدم لحفظ المجلدات الفارغة عند رفع مجلد)
app.post('/api/folders/path', T, wrap((req, res) => {
  const loc = readWriteLoc(req.body);
  const parentId = readParent(loc, req.body.parentId);
  const segs = splitPath(req.body.path);
  if (!segs.length) throw new HttpError(400, 'المسار فارغ.');
  const id = D.tx(() => D.ensureFolderPath(loc, parentId, segs, A.ownerIdOf(req.session)));
  res.status(201).json({ node: publicNode(D.getNode(id)) });
}));

const upload = multer({
  storage: multer.diskStorage({
    destination: D.TMP_DIR,
    filename: (req, file, cb) => cb(null, crypto.randomUUID()),
  }),
  limits: { fileSize: MAX_MB * 1024 * 1024, files: 1, fields: 20 },
});

app.post('/api/upload', T, upload.single('file'), wrap(async (req, res) => {
  if (!req.file && req.body?.chunk) req.file = C.take(req, req.body.chunk); // ملف كبير رُفع على أجزاء
  const tmp = req.file?.path;
  try {
    if (!req.file) throw new HttpError(400, 'لم يتم إرسال أي ملف.');
    const loc = readWriteLoc(req.body);
    const parentId = readParent(loc, req.body.parentId);
    // نأخذ الاسم من حقل relativePath (UTF-8 مضمون) للحفاظ على الأسماء العربية ومسار المجلدات
    const segs = splitPath(req.body.relativePath || req.file.originalname);
    if (!segs.length) throw new HttpError(400, 'اسم الملف غير صالح.');
    const fileName = segs.pop();
    const ext = extOf(fileName);
    if (!ALLOWED[ext]) throw new HttpError(415, `نوع الملف غير مدعوم (.${ext || '؟'}). الأنواع المسموحة: ${Object.keys(ALLOWED).join(', ')}`);
    if (!checkSignature(tmp, ext)) throw new HttpError(415, 'محتوى الملف لا يطابق امتداده.');

    const storageKey = `${crypto.randomUUID()}.${ext}`;
    await ST.putFile(storageKey, tmp);
    let node;
    try { node = D.tx(() => {
      const folderId = segs.length ? D.ensureFolderPath(loc, parentId, segs, A.ownerIdOf(req.session)) : parentId;
      const name = D.uniqueName(loc, folderId, fileName);
      return D.insertNode({ ...loc, parent_id: folderId, type: 'file', name, ext, mime: ALLOWED[ext], size: req.file.size, storage_key: storageKey, owner_id: A.ownerIdOf(req.session) });
    }); } catch (e) { D.releaseFiles([storageKey]); throw e; }
    res.status(201).json({ node: publicNode(node) });
  } catch (e) {
    if (tmp) fs.rm(tmp, { force: true }, () => {});
    throw e;
  }
}));


// المعلم يعدّل ويحذف ما أضافه هو فقط؛ المشرف يدير كل شيء
function mustOwn(req, n) {
  if (!A.owns(req.session, n.owner_id)) throw new HttpError(403, `لا يمكنك تعديل «${n.name}» لأنه من إضافة ${teacherName(n.owner_id) || 'المشرف'}.`);
}
function mustOwnTree(req, n) {
  mustOwn(req, n);
  const other = D.descendants(n.id).find((d) => !A.owns(req.session, d.owner_id));
  if (other) throw new HttpError(403, `لا يمكن حذف «${n.name}» لأنه يحتوي على «${other.name}» من إضافة ${teacherName(other.owner_id) || 'المشرف'}.`);
}
app.patch('/api/nodes/:id', T, wrap((req, res) => {
  const n = mustNode(req.params.id);
  mustOwn(req, n);
  let name = cleanName(req.body.name);
  if (n.type === 'file') {
    const ext = extOf(name);
    if (ext !== n.ext) name = `${name}.${n.ext}`; // نحافظ على الامتداد الأصلي
  }
  if (D.uniqueName(n, n.parent_id, name, n.id) !== name) throw new HttpError(409, 'يوجد عنصر بالاسم نفسه في هذا المجلد.');
  D.db.prepare(`UPDATE nodes SET name = ?, updated_at = datetime('now') WHERE id = ?`).run(name, n.id);
  res.json({ node: publicNode(D.getNode(n.id)) });
}));

app.post('/api/nodes/:id/move', T, wrap((req, res) => {
  const n = mustNode(req.params.id);
  mustOwnTree(req, n);
  const loc = readWriteLoc(req.body);
  const parentId = readParent(loc, req.body.parentId);
  if (parentId && (parentId === n.id || (n.type === 'folder' && D.isDescendant(parentId, n.id))))
    throw new HttpError(400, 'لا يمكن نقل المجلد إلى داخل نفسه.');
  D.tx(() => {
    const name = D.uniqueName(loc, parentId, n.name, n.id);
    D.db.prepare(`UPDATE nodes SET parent_id = ?, name = ?, updated_at = datetime('now') WHERE id = ?`).run(parentId, name, n.id);
    const ids = D.descendants(n.id).map((d) => d.id);
    const upd = D.db.prepare('UPDATE nodes SET section = ?, semester = ?, category = ? WHERE id = ?');
    for (const id of ids) upd.run(loc.section, loc.semester, loc.category, id);
  });
  res.json({ node: publicNode(D.getNode(n.id)) });
}));

app.post('/api/nodes/:id/copy', T, wrap((req, res) => {
  const n = mustNode(req.params.id);
  const loc = readWriteLoc(req.body);
  const parentId = readParent(loc, req.body.parentId);
  if (parentId && n.type === 'folder' && (parentId === n.id || D.isDescendant(parentId, n.id)))
    throw new HttpError(400, 'لا يمكن نسخ المجلد إلى داخل نفسه.');
  {
    // النسخة تشترك في الملف المخزَّن نفسه (لا يُحذف الملف إلا بعد حذف كل العناصر التي تستخدمه)
    const root = D.tx(() => {
      const copyRec = (src, targetParent, name) => {
        const storageKey = src.type === 'file' ? src.storage_key : null;
        const c = D.insertNode({ ...loc, parent_id: targetParent, type: src.type, name, ext: src.ext, mime: src.mime, size: src.size, storage_key: storageKey,
          owner_id: A.ownerIdOf(req.session), url: src.url, cover_key: src.cover_key, cover_mime: src.cover_mime }); // النسخة ملك لمن نسخها
        if (src.type === 'folder') {
          for (const child of D.db.prepare('SELECT * FROM nodes WHERE parent_id = ?').all(src.id)) copyRec(child, c.id, child.name);
        }
        return c;
      };
      return copyRec(n, parentId, D.uniqueName(loc, parentId, n.name));
    });
    res.status(201).json({ node: publicNode(root) });
  }
}));

// ───────── الروابط (اسم + صورة + رابط يُفتح في نافذة جديدة) ─────────
const COVER_TYPES = ['png', 'jpg', 'webp'];
const coverUpload = multer({
  storage: multer.diskStorage({ destination: D.TMP_DIR, filename: (req, file, cb) => cb(null, crypto.randomUUID()) }),
  limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 20 },
});
function readUrl(raw) {
  let u = String(raw || '').trim();
  if (/^(javascript|data|vbscript|file|blob):/i.test(u)) throw new HttpError(400, 'الرابط يجب أن يبدأ بـ https://');
  if (u && !/^https?:\/\//i.test(u)) u = `https://${u}`; // مثل drive.google.com/… بدون https
  let parsed; try { parsed = new URL(u); } catch { throw new HttpError(400, 'الرابط غير صالح.'); }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new HttpError(400, 'الرابط يجب أن يبدأ بـ https://');
  return parsed.href.slice(0, 2000);
}
async function storeCover(file) {
  if (!file) return null;
  const ext = COVER_TYPES.find((e) => checkSignature(file.path, e));
  if (!ext) { fs.rm(file.path, { force: true }, () => {}); throw new HttpError(415, 'الصورة يجب أن تكون PNG أو JPG أو WEBP.'); }
  const key = `cover-${crypto.randomUUID()}.${ext}`;
  await ST.putFile(key, file.path);
  return { key, mime: ALLOWED[ext] };
}
app.post('/api/links', T, coverUpload.single('cover'), wrap(async (req, res) => {
  try {
    const loc = readWriteLoc(req.body);
    const parentId = readParent(loc, req.body.parentId);
    const name = cleanName(req.body.name);
    const url = readUrl(req.body.url);
    const cover = await storeCover(req.file);
    const node = D.insertNode({ ...loc, parent_id: parentId, type: 'link', name: D.uniqueName(loc, parentId, name), url,
      cover_key: cover?.key, cover_mime: cover?.mime, owner_id: A.ownerIdOf(req.session) });
    res.status(201).json({ node: publicNode(node) });
  } finally { if (req.file) fs.rm(req.file.path, { force: true }, () => {}); }
}));
app.patch('/api/links/:id', T, coverUpload.single('cover'), wrap(async (req, res) => {
  try {
    const n = mustNode(req.params.id);
    if (n.type !== 'link') throw new HttpError(400, 'العنصر ليس رابطًا.');
    mustOwn(req, n);
    const name = cleanName(req.body.name);
    if (D.uniqueName(n, n.parent_id, name, n.id) !== name) throw new HttpError(409, 'يوجد عنصر بالاسم نفسه في هذا المجلد.');
    const url = readUrl(req.body.url);
    let { cover_key: key, cover_mime: mime } = n;
    const cover = await storeCover(req.file);
    if (cover || req.body.removeCover === '1') { key = cover?.key || null; mime = cover?.mime || null; }
    D.db.prepare(`UPDATE nodes SET name = ?, url = ?, cover_key = ?, cover_mime = ?, updated_at = datetime('now') WHERE id = ?`).run(name, url, key, mime, n.id);
    if (key !== n.cover_key) D.releaseFiles([n.cover_key]);
    res.json({ node: publicNode(D.getNode(n.id)) });
  } finally { if (req.file) fs.rm(req.file.path, { force: true }, () => {}); }
}));
app.get('/api/nodes/:id/cover', A.requireUser, wrap(async (req, res) => {
  const n = mustNode(req.params.id);
  mustSee(req, n.section);
  const file = n.cover_key && await ST.filePath(n.cover_key);
  if (!file) throw new HttpError(404, 'لا توجد صورة.');
  res.set({ 'Content-Type': n.cover_mime, 'Cache-Control': 'private, max-age=86400' });
  res.sendFile(file);
}));

function deleteNodes(ids) {
  const all = new Map();
  for (const id of ids) { const n = D.getNode(Number(id)); if (n) for (const d of D.descendants(n.id)) all.set(d.id, d); }
  D.tx(() => { const del = D.db.prepare('DELETE FROM nodes WHERE id = ?'); for (const id of ids) del.run(Number(id)); }); // الحذف المتسلسل عبر ON DELETE CASCADE
  D.releaseFiles([...all.values()].flatMap((n) => [n.storage_key, n.cover_key]));
  return all.size;
}
app.delete('/api/nodes/:id', T, wrap((req, res) => {
  const n = mustNode(req.params.id);
  mustOwnTree(req, n);
  res.json({ ok: true, deleted: deleteNodes([n.id]) });
}));
app.post('/api/nodes/delete', T, wrap((req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Number.isInteger).slice(0, 1000) : [];
  if (!ids.length) throw new HttpError(400, 'لم يتم تحديد أي عناصر.');
  for (const id of ids) { const n = D.getNode(id); if (n) mustOwnTree(req, n); }
  res.json({ ok: true, deleted: deleteNodes(ids) });
}));

// ───────── رفع الملفات الكبيرة على أجزاء ─────────
const C = require('./src/chunks');
C.register(app, { HttpError, wrap });

// ───────── الاختبارات الإلكترونية ─────────
require('./src/quizzes')(app, { HttpError, wrap });
require('./src/works')(app, { HttpError, wrap });
require('./src/profile')(app, { HttpError, wrap });

// ───────── الواجهة الأمامية ─────────
// الكود (HTML/JS/CSS) يُعاد التحقق منه في كل زيارة حتى تظهر التحديثات فورًا؛ الخطوط والصور تُخزَّن طويلًا
const PUBLIC_DIR = [process.env.PUBLIC_DIR, typeof __dirname === 'string' && path.join(__dirname, 'public')].find((d) => d && fs.existsSync(path.join(d, 'index.html')));
if (PUBLIC_DIR) app.use(express.static(PUBLIC_DIR, {
  index: 'index.html',
  setHeaders(res, file) {
    if (/\.(html|js|css)$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
    else res.setHeader('Cache-Control', 'public, max-age=604800');
  },
}));
app.use('/api', (req, res) => res.status(404).json({ error: 'المسار غير موجود.' }));
// في Netlify تُخدَم الواجهة من شبكة Netlify مباشرة، فأي مسار آخر يعود للصفحة الرئيسية
app.get('*', (req, res) => (PUBLIC_DIR
  ? res.set('Cache-Control', 'no-cache').sendFile(path.join(PUBLIC_DIR, 'index.html'))
  : res.redirect('/')));

// معالجة الأخطاء
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? `حجم الملف يتجاوز الحد المسموح (${MAX_MB} ميجابايت).` : 'خطأ في رفع الملف.';
    return res.status(413).json({ error: msg });
  }
  if (err.status) return res.status(err.status).json(err.retry ? { error: err.message, retry: true } : { error: err.message });
  console.error(err);
  res.status(500).json({ error: 'حدث خطأ غير متوقع في الخادم.' });
});

// تنظيف الملفات المؤقتة القديمة عند التشغيل
for (const f of fs.readdirSync(D.TMP_DIR)) fs.rm(path.join(D.TMP_DIR, f), { force: true }, () => {});

// نستمع على المنفذ الذي تحدده الاستضافة (PORT)، وعلى 3000 أيضًا في Railway
// حتى يعمل الرابط سواء وُجّه إلى المنفذ المحقون تلقائيًا أو إلى 3000.
module.exports = app;
// في Netlify تتولى نقطة التشغيل (netlify/server/index.mjs) تشغيل الخادم
if (process.env.NO_LISTEN !== '1') {
  const PORT = Number(process.env.PORT || 3000);
  const ports = new Set([PORT]);
  if (process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PROJECT_ID) ports.add(3000);
  for (const p of ports) {
    app.listen(p, '0.0.0.0', () => console.log(`✓ Math department site listening on port ${p} — الموقع يعمل على المنفذ ${p}`))
      .on('error', (e) => console.error(`✗ Could not listen on port ${p}: ${e.message}`));
  }
}
