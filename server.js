// خادم موقع قسم الرياضيات — Express + SQLite + تخزين ملفات دائم على القرص
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');

const bcrypt = require('bcryptjs');
const S = require('./src/structure');
const D = require('./src/db');
const A = require('./src/auth');

A.init();
const app = express();
app.set('trust proxy', process.env.TRUST_PROXY === '1' ? 1 : false);
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'SAMEORIGIN' });
  next();
});

// ───────── أدوات مساعدة ─────────
const ALLOWED = {
  pdf: 'application/pdf', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
};
const INLINE = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp']);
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
function publicNode(n, withStats = false) {
  const o = {
    id: n.id, type: n.type, name: n.name, ext: n.ext, size: n.size, parentId: n.parent_id,
    section: n.section, semester: n.semester, category: n.category, createdAt: n.created_at, updatedAt: n.updated_at,
  };
  if (withStats && n.type === 'folder') o.stats = D.folderStats(n.id);
  return o;
}

// ───────── الهيكل والمصادقة ─────────
app.get('/api/structure', (req, res) => res.json({ sections: S.SECTIONS, semesters: S.SEMESTERS }));
app.get('/api/me', (req, res) => {
  const s = A.readSession(req);
  if (!s) return res.json({ role: 'guest' });
  if (s.role === 'teacher') return res.json({ role: 'teacher', name: 'المعلم' });
  res.json({ role: 'student', name: s.student.name, username: s.student.username, grade: s.student.grade });
});

// ───────── حسابات الطلاب ─────────
const GRADES = ['grade-1', 'grade-2', 'grade-3'];
function readStudentInput(body, { requirePassword = true } = {}) {
  const name = String(body?.name || '').replace(/\s+/g, ' ').trim();
  const username = String(body?.username || '').trim().toLowerCase();
  const password = String(body?.password || '');
  const grade = body?.grade ? String(body.grade) : null;
  if (name.length < 3 || name.length > 60) throw new HttpError(400, 'يرجى كتابة الاسم الكامل (من ٣ إلى ٦٠ حرفًا).');
  if (!/^[a-z0-9_.]{3,30}$/.test(username)) throw new HttpError(400, 'اسم المستخدم يجب أن يكون من ٣ إلى ٣٠ حرفًا إنجليزيًا أو رقمًا (مثل: ahmed_2010).');
  if (requirePassword && password.length < 6) throw new HttpError(400, 'كلمة المرور يجب أن تكون ٦ أحرف على الأقل.');
  if (grade && !GRADES.includes(grade)) throw new HttpError(400, 'الصف غير صالح.');
  return { name, username, password, grade };
}
const publicStudent = (st) => ({ id: st.id, name: st.name, username: st.username, grade: st.grade, createdAt: st.created_at, lastLogin: st.last_login });

app.post('/api/students/register', A.loginRateLimit, wrap((req, res) => {
  const { name, username, password, grade } = readStudentInput(req.body);
  if (D.db.prepare('SELECT 1 FROM students WHERE username = ?').get(username)) throw new HttpError(409, 'اسم المستخدم مستخدم من قبل. اختر اسمًا آخر.');
  const r = D.db.prepare(`INSERT INTO students (name, username, grade, password_hash, last_login) VALUES (?, ?, ?, ?, datetime('now'))`)
    .run(name, username, grade, bcrypt.hashSync(password, 10));
  const st = D.db.prepare('SELECT * FROM students WHERE id = ?').get(Number(r.lastInsertRowid));
  A.issueSession(res, req, st);
  res.status(201).json({ ok: true, role: 'student', name: st.name });
}));

app.post('/api/students/login', A.loginRateLimit, wrap((req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const st = D.db.prepare('SELECT * FROM students WHERE username = ?').get(username);
  if (!st || !bcrypt.compareSync(String(req.body?.password || ''), st.password_hash))
    throw new HttpError(401, 'اسم المستخدم أو كلمة المرور غير صحيحة.');
  req.resetLoginAttempts();
  D.db.prepare(`UPDATE students SET last_login = datetime('now') WHERE id = ?`).run(st.id);
  A.issueSession(res, req, st);
  res.json({ ok: true, role: 'student', name: st.name });
}));

app.post('/api/auth/login', A.loginRateLimit, (req, res) => {
  if (!A.verifyPassword(req.body?.password)) return res.status(401).json({ error: 'كلمة المرور غير صحيحة.' });
  req.resetLoginAttempts();
  A.issueSession(res, req);
  res.json({ ok: true, role: 'teacher' });
});
app.post('/api/auth/logout', (req, res) => { A.clearSession(res); res.json({ ok: true }); });
app.post('/api/auth/password', A.requireTeacher, wrap((req, res) => {
  const { current, next } = req.body || {};
  if (!A.verifyPassword(current)) throw new HttpError(400, 'كلمة المرور الحالية غير صحيحة.');
  if (typeof next !== 'string' || next.length < 8) throw new HttpError(400, 'يجب أن تتكون كلمة المرور الجديدة من ٨ أحرف على الأقل.');
  A.setPassword(next);
  A.issueSession(res, req);
  res.json({ ok: true });
}));

// ───────── تصفح المحتوى (للطلاب المسجلين والمعلمين) ─────────
app.get('/api/nodes', A.requireUser, wrap((req, res) => {
  const loc = readLoc(req.query);
  const parentId = readParent(loc, req.query.parent);
  res.json({
    items: D.listChildren(loc, parentId).map((n) => publicNode(n, true)),
    breadcrumb: D.breadcrumb(parentId),
    folder: parentId ? publicNode(D.getNode(parentId)) : null,
  });
}));

app.get('/api/nodes/:id', A.requireUser, wrap((req, res) => {
  const n = mustNode(req.params.id);
  res.json({ node: publicNode(n, true), breadcrumb: D.breadcrumb(n.parent_id), location: locationLabel(n) });
}));

app.get('/api/counts', A.requireUser, wrap((req, res) => {
  const rows = D.db.prepare(`SELECT section, semester, category, COUNT(*) AS files FROM nodes WHERE type = 'file'
                             GROUP BY section, semester, category`).all();
  res.json({ counts: rows });
}));

app.get('/api/search', A.requireUser, wrap((req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 1) return res.json({ results: [] });
  const like = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
  const rows = D.db.prepare(`SELECT * FROM nodes WHERE name LIKE ? ESCAPE '\\' ORDER BY type DESC, updated_at DESC LIMIT 150`).all(like);
  res.json({
    results: rows.map((n) => ({ ...publicNode(n), location: locationLabel(n), path: D.breadcrumb(n.parent_id) })),
  });
}));

app.get('/api/recent', A.requireUser, wrap((req, res) => {
  const rows = D.db.prepare(`SELECT * FROM nodes WHERE type = 'file' ORDER BY created_at DESC, id DESC LIMIT ?`)
    .all(Math.min(Number(req.query.limit) || 12, 50));
  res.json({ items: rows.map((n) => ({ ...publicNode(n), location: locationLabel(n), path: D.breadcrumb(n.parent_id) })) });
}));

function sendFile(req, res, inline) {
  const n = mustNode(req.params.id);
  if (n.type !== 'file') throw new HttpError(400, 'العنصر ليس ملفًا.');
  const full = path.join(D.FILES_DIR, n.storage_key);
  if (!fs.existsSync(full)) throw new HttpError(404, 'الملف غير موجود على الخادم.');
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
      SUM(type = 'file') AS files, SUM(type = 'folder') AS folders, COALESCE(SUM(size), 0) AS bytes FROM nodes`).get();
  const bySection = D.db.prepare(`SELECT section, COUNT(*) AS files FROM nodes WHERE type = 'file' GROUP BY section`).all();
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
app.delete('/api/students/:id', T, wrap((req, res) => {
  const r = D.db.prepare('DELETE FROM students WHERE id = ?').run(Number(req.params.id));
  if (!r.changes) throw new HttpError(404, 'الطالب غير موجود.');
  res.json({ ok: true });
}));

app.post('/api/folders', T, wrap((req, res) => {
  const loc = readLoc(req.body);
  const parentId = readParent(loc, req.body.parentId);
  const name = cleanName(req.body.name);
  if (D.findChild(loc, parentId, name, 'folder')) throw new HttpError(409, 'يوجد مجلد بالاسم نفسه في هذا المكان.');
  const node = D.insertNode({ ...loc, parent_id: parentId, type: 'folder', name: D.uniqueName(loc, parentId, name) });
  res.status(201).json({ node: publicNode(node) });
}));

// إنشاء مسار مجلدات كامل (يُستخدم لحفظ المجلدات الفارغة عند رفع مجلد)
app.post('/api/folders/path', T, wrap((req, res) => {
  const loc = readLoc(req.body);
  const parentId = readParent(loc, req.body.parentId);
  const segs = splitPath(req.body.path);
  if (!segs.length) throw new HttpError(400, 'المسار فارغ.');
  const id = D.tx(() => D.ensureFolderPath(loc, parentId, segs));
  res.status(201).json({ node: publicNode(D.getNode(id)) });
}));

const upload = multer({
  storage: multer.diskStorage({
    destination: D.TMP_DIR,
    filename: (req, file, cb) => cb(null, crypto.randomUUID()),
  }),
  limits: { fileSize: MAX_MB * 1024 * 1024, files: 1, fields: 20 },
});

app.post('/api/upload', T, upload.single('file'), wrap((req, res) => {
  const tmp = req.file?.path;
  try {
    if (!req.file) throw new HttpError(400, 'لم يتم إرسال أي ملف.');
    const loc = readLoc(req.body);
    const parentId = readParent(loc, req.body.parentId);
    // نأخذ الاسم من حقل relativePath (UTF-8 مضمون) للحفاظ على الأسماء العربية ومسار المجلدات
    const segs = splitPath(req.body.relativePath || req.file.originalname);
    if (!segs.length) throw new HttpError(400, 'اسم الملف غير صالح.');
    const fileName = segs.pop();
    const ext = extOf(fileName);
    if (!ALLOWED[ext]) throw new HttpError(415, `نوع الملف غير مدعوم (.${ext || '؟'}). الأنواع المسموحة: ${Object.keys(ALLOWED).join(', ')}`);
    if (!checkSignature(tmp, ext)) throw new HttpError(415, 'محتوى الملف لا يطابق امتداده.');

    const storageKey = `${crypto.randomUUID()}.${ext}`;
    const node = D.tx(() => {
      const folderId = segs.length ? D.ensureFolderPath(loc, parentId, segs) : parentId;
      const name = D.uniqueName(loc, folderId, fileName);
      return D.insertNode({ ...loc, parent_id: folderId, type: 'file', name, ext, mime: ALLOWED[ext], size: req.file.size, storage_key: storageKey });
    });
    fs.renameSync(tmp, path.join(D.FILES_DIR, storageKey));
    res.status(201).json({ node: publicNode(node) });
  } catch (e) {
    if (tmp) fs.rm(tmp, { force: true }, () => {});
    throw e;
  }
}));

// فحص بسيط للتوقيع (magic bytes) لمنع رفع ملفات متنكرة
function checkSignature(file, ext) {
  const fd = fs.openSync(file, 'r'); const b = Buffer.alloc(12); fs.readSync(fd, b, 0, 12, 0); fs.closeSync(fd);
  const hex = b.toString('hex');
  switch (ext) {
    case 'pdf': return b.slice(0, 5).toString() === '%PDF-';
    case 'png': return hex.startsWith('89504e47');
    case 'jpg': case 'jpeg': return hex.startsWith('ffd8ff');
    case 'webp': return b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP';
    case 'docx': case 'pptx': return hex.startsWith('504b');
    case 'doc': case 'ppt': return hex.startsWith('d0cf11e0');
    default: return false;
  }
}

app.patch('/api/nodes/:id', T, wrap((req, res) => {
  const n = mustNode(req.params.id);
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
  const loc = readLoc(req.body);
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
  const loc = readLoc(req.body);
  const parentId = readParent(loc, req.body.parentId);
  if (parentId && n.type === 'folder' && (parentId === n.id || D.isDescendant(parentId, n.id)))
    throw new HttpError(400, 'لا يمكن نسخ المجلد إلى داخل نفسه.');
  const copied = [];
  try {
    const root = D.tx(() => {
      const copyRec = (src, targetParent, name) => {
        let storageKey = null;
        if (src.type === 'file') {
          storageKey = `${crypto.randomUUID()}.${src.ext}`;
          fs.copyFileSync(path.join(D.FILES_DIR, src.storage_key), path.join(D.FILES_DIR, storageKey));
          copied.push(storageKey);
        }
        const c = D.insertNode({ ...loc, parent_id: targetParent, type: src.type, name, ext: src.ext, mime: src.mime, size: src.size, storage_key: storageKey });
        if (src.type === 'folder') {
          for (const child of D.db.prepare('SELECT * FROM nodes WHERE parent_id = ?').all(src.id)) copyRec(child, c.id, child.name);
        }
        return c;
      };
      return copyRec(n, parentId, D.uniqueName(loc, parentId, n.name));
    });
    res.status(201).json({ node: publicNode(root) });
  } catch (e) {
    for (const k of copied) fs.rm(path.join(D.FILES_DIR, k), { force: true }, () => {});
    throw e;
  }
}));

function deleteNodes(ids) {
  const all = new Map();
  for (const id of ids) { const n = D.getNode(Number(id)); if (n) for (const d of D.descendants(n.id)) all.set(d.id, d); }
  D.tx(() => { const del = D.db.prepare('DELETE FROM nodes WHERE id = ?'); for (const id of ids) del.run(Number(id)); }); // الحذف المتسلسل عبر ON DELETE CASCADE
  for (const f of all.values()) if (f.storage_key) fs.rm(path.join(D.FILES_DIR, f.storage_key), { force: true }, () => {});
  return all.size;
}
app.delete('/api/nodes/:id', T, wrap((req, res) => {
  const n = mustNode(req.params.id);
  res.json({ ok: true, deleted: deleteNodes([n.id]) });
}));
app.post('/api/nodes/delete', T, wrap((req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Number.isInteger).slice(0, 1000) : [];
  if (!ids.length) throw new HttpError(400, 'لم يتم تحديد أي عناصر.');
  res.json({ ok: true, deleted: deleteNodes(ids) });
}));

// ───────── الاختبارات الإلكترونية ─────────
require('./src/quizzes')(app, { HttpError, wrap });

// ───────── الواجهة الأمامية ─────────
// الكود (HTML/JS/CSS) يُعاد التحقق منه في كل زيارة حتى تظهر التحديثات فورًا؛ الخطوط والصور تُخزَّن طويلًا
app.use(express.static(path.join(__dirname, 'public'), {
  index: 'index.html',
  setHeaders(res, file) {
    if (/\.(html|js|css)$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
    else res.setHeader('Cache-Control', 'public, max-age=604800');
  },
}));
app.use('/api', (req, res) => res.status(404).json({ error: 'المسار غير موجود.' }));
app.get('*', (req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(__dirname, 'public', 'index.html')));

// معالجة الأخطاء
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? `حجم الملف يتجاوز الحد المسموح (${MAX_MB} ميجابايت).` : 'خطأ في رفع الملف.';
    return res.status(413).json({ error: msg });
  }
  if (err.status) return res.status(err.status).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: 'حدث خطأ غير متوقع في الخادم.' });
});

// تنظيف الملفات المؤقتة القديمة عند التشغيل
for (const f of fs.readdirSync(D.TMP_DIR)) fs.rm(path.join(D.TMP_DIR, f), { force: true }, () => {});

// نستمع على المنفذ الذي تحدده الاستضافة (PORT)، وعلى 3000 أيضًا في Railway
// حتى يعمل الرابط سواء وُجّه إلى المنفذ المحقون تلقائيًا أو إلى 3000.
const PORT = Number(process.env.PORT || 3000);
const ports = new Set([PORT]);
if (process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PROJECT_ID) ports.add(3000);
for (const p of ports) {
  app.listen(p, '0.0.0.0', () => console.log(`✓ Math department site listening on port ${p} — الموقع يعمل على المنفذ ${p}`))
    .on('error', (e) => console.error(`✗ Could not listen on port ${p}: ${e.message}`));
}
