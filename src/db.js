// قاعدة البيانات (SQLite المدمجة في Node.js 22+) وعمليات الشجرة
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const ST = require('./storage');

const { STORAGE_DIR, FILES_DIR, TMP_DIR, DB_PATH } = ST;

// الاتصال الحالي — يمكن إعادة فتحه عند تحميل نسخة أحدث من Netlify Blobs،
// لذلك تستخدم بقية الملفات "db" هذا الذي يمرّر الأوامر إلى الاتصال الحالي دائمًا.
let cur = null;
const db = { prepare: (sql) => cur.prepare(sql), exec: (sql) => cur.exec(sql) };
const migrations = []; // دوال إنشاء الجداول والترحيل؛ تُعاد بعد كل إعادة فتح
function migrate(fn) { migrations.push(fn); fn(); }
function open() {
  cur = new DatabaseSync(DB_PATH);
  cur.exec(`PRAGMA journal_mode = ${ST.BLOBS ? 'DELETE' : 'WAL'}; PRAGMA foreign_keys = ON;`);
  for (const m of migrations) m();
}
open();
migrate(() => db.exec(`
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS nodes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    section     TEXT NOT NULL,
    semester    TEXT NOT NULL,
    category    TEXT NOT NULL,
    parent_id   INTEGER REFERENCES nodes(id) ON DELETE CASCADE,
    type        TEXT NOT NULL CHECK (type IN ('folder','file','link')),
    name        TEXT NOT NULL,
    ext         TEXT,
    mime        TEXT,
    size        INTEGER DEFAULT 0,
    storage_key TEXT,
    owner_id    INTEGER,
    url         TEXT,
    cover_key   TEXT,
    cover_mime  TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_nodes_loc ON nodes(section, semester, category, parent_id);
  CREATE INDEX IF NOT EXISTS idx_nodes_parent ON nodes(parent_id);
  CREATE INDEX IF NOT EXISTS idx_nodes_name ON nodes(name);
  CREATE TABLE IF NOT EXISTS teachers (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    token_version INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    last_login    TEXT
  );
  CREATE TABLE IF NOT EXISTS students (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    name_key      TEXT NOT NULL DEFAULT '',
    grade         TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    token_version INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    last_login    TEXT
  );
  CREATE TABLE IF NOT EXISTS quizzes (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    section      TEXT NOT NULL,
    semester     TEXT NOT NULL,
    category     TEXT NOT NULL,
    title        TEXT NOT NULL,
    description  TEXT,
    time_limit   INTEGER NOT NULL DEFAULT 0,
    published    INTEGER NOT NULL DEFAULT 0,
    show_answers INTEGER NOT NULL DEFAULT 0,
    questions    TEXT NOT NULL DEFAULT '[]',
    created_at   TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_quizzes_loc ON quizzes(section, semester, category);
  CREATE TABLE IF NOT EXISTS submissions (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    quiz_id      INTEGER NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
    student_id   INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    answers      TEXT NOT NULL DEFAULT '{}',
    essay_scores TEXT NOT NULL DEFAULT '{}',
    feedback     TEXT,
    status       TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','submitted')),
    late         INTEGER NOT NULL DEFAULT 0,
    started_at   TEXT NOT NULL DEFAULT (datetime('now')),
    submitted_at TEXT,
    graded_at    TEXT,
    UNIQUE (quiz_id, student_id)
  );
  CREATE TABLE IF NOT EXISTS quiz_images (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    kind         TEXT NOT NULL CHECK (kind IN ('question','answer')),
    quiz_id      INTEGER,
    student_id   INTEGER,
    question_id  TEXT,
    storage_key  TEXT NOT NULL,
    mime         TEXT NOT NULL,
    size         INTEGER NOT NULL,
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_qimg_owner ON quiz_images(quiz_id, student_id, question_id);
`));

// ترحيل: إضافة الروابط وملكية المعلم لجدول العناصر (يتطلب إعادة بناء الجدول بسبب قيد CHECK)
migrate(() => {
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'nodes'").get()?.sql || '';
  if (sql.includes("'link'")) return;
  cur.exec(`PRAGMA foreign_keys = OFF; BEGIN;
    CREATE TABLE nodes_new (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    section     TEXT NOT NULL,
    semester    TEXT NOT NULL,
    category    TEXT NOT NULL,
    parent_id   INTEGER REFERENCES nodes(id) ON DELETE CASCADE,
    type        TEXT NOT NULL CHECK (type IN ('folder','file','link')),
    name        TEXT NOT NULL,
    ext         TEXT,
    mime        TEXT,
    size        INTEGER DEFAULT 0,
    storage_key TEXT,
    owner_id    INTEGER,
    url         TEXT,
    cover_key   TEXT,
    cover_mime  TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
    INSERT INTO nodes_new (id, section, semester, category, parent_id, type, name, ext, mime, size, storage_key, created_at, updated_at)
      SELECT id, section, semester, category, parent_id, type, name, ext, mime, size, storage_key, created_at, updated_at FROM nodes;
    DROP TABLE nodes;
    ALTER TABLE nodes_new RENAME TO nodes;
    CREATE INDEX IF NOT EXISTS idx_nodes_loc ON nodes(section, semester, category, parent_id);
    CREATE INDEX IF NOT EXISTS idx_nodes_parent ON nodes(parent_id);
    CREATE INDEX IF NOT EXISTS idx_nodes_name ON nodes(name);
    COMMIT; PRAGMA foreign_keys = ON;`);
  console.log('• تم ترحيل جدول العناصر: دعم الروابط وملكية المعلمين.');
});
migrate(() => {
  if (!db.prepare('PRAGMA table_info(quizzes)').all().some((c) => c.name === 'owner_id')) db.exec('ALTER TABLE quizzes ADD COLUMN owner_id INTEGER');
});

// ترحيل: حذف عمود اسم المستخدم من قواعد البيانات القديمة مع الإبقاء على الحسابات والتسليمات
migrate(() => { if (db.prepare('PRAGMA table_info(students)').all().some((c) => c.name === 'username')) {
  db.exec(`
    PRAGMA foreign_keys = OFF;
    BEGIN;
    CREATE TABLE students_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, name_key TEXT NOT NULL DEFAULT '', grade TEXT NOT NULL,
      password_hash TEXT NOT NULL, token_version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')), last_login TEXT);
    INSERT INTO students_new (id, name, grade, password_hash, token_version, created_at, last_login)
      SELECT id, name, COALESCE(grade, 'grade-1'), password_hash, token_version, created_at, last_login FROM students;
    DROP TABLE students;
    ALTER TABLE students_new RENAME TO students;
    COMMIT;
    PRAGMA foreign_keys = ON;
  `);
  console.log('• تم ترحيل جدول الطلاب: الدخول الآن بالاسم والصف بدل اسم المستخدم.');
} });
migrate(() => {
  const { nameKey } = require('./names');
  const upd = db.prepare('UPDATE students SET name_key = ? WHERE id = ?');
  for (const r of db.prepare(`SELECT id, name FROM students WHERE name_key = ''`).all()) upd.run(nameKey(r.name), r.id);
  db.exec('CREATE INDEX IF NOT EXISTS idx_students_key ON students(name_key, grade)');
});

const getSetting = (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value;
const setSetting = (k, v) =>
  db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));

function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

const getNode = (id) => db.prepare('SELECT * FROM nodes WHERE id = ?').get(id);

function listChildren(loc, parentId) {
  const sql = `SELECT * FROM nodes WHERE section = ? AND semester = ? AND category = ? AND parent_id IS ?
               ORDER BY type = 'folder' DESC, name COLLATE NOCASE`;
  return db.prepare(sql).all(loc.section, loc.semester, loc.category, parentId ?? null);
}

function findChild(loc, parentId, name, type) {
  return db.prepare(`SELECT * FROM nodes WHERE section = ? AND semester = ? AND category = ? AND parent_id IS ?
                     AND type = ? AND name = ? COLLATE NOCASE`)
    .get(loc.section, loc.semester, loc.category, parentId ?? null, type, name);
}

function nameExists(loc, parentId, name, excludeId = -1) {
  return Boolean(db.prepare(`SELECT 1 FROM nodes WHERE section = ? AND semester = ? AND category = ? AND parent_id IS ?
                             AND name = ? COLLATE NOCASE AND id != ?`)
    .get(loc.section, loc.semester, loc.category, parentId ?? null, name, excludeId));
}

// يولّد اسمًا فريدًا مثل: "ملف (2).pdf"
function uniqueName(loc, parentId, name, excludeId = -1) {
  if (!nameExists(loc, parentId, name, excludeId)) return name;
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 2; ; i++) {
    const candidate = `${base} (${i})${ext}`;
    if (!nameExists(loc, parentId, candidate, excludeId)) return candidate;
  }
}

function insertNode(n) {
  const r = db.prepare(`INSERT INTO nodes (section, semester, category, parent_id, type, name, ext, mime, size, storage_key, owner_id, url, cover_key, cover_mime)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(n.section, n.semester, n.category, n.parent_id ?? null, n.type, n.name, n.ext ?? null, n.mime ?? null, n.size ?? 0, n.storage_key ?? null,
      n.owner_id ?? null, n.url ?? null, n.cover_key ?? null, n.cover_mime ?? null);
  return getNode(Number(r.lastInsertRowid));
}

// ينشئ مسار مجلدات (أو يعيد الموجود منها) ويعيد معرّف آخر مجلد
function ensureFolderPath(loc, parentId, segments, ownerId = null) {
  let current = parentId ?? null;
  for (const seg of segments) {
    const existing = findChild(loc, current, seg, 'folder');
    if (existing) { current = existing.id; continue; }
    const name = uniqueName(loc, current, seg); // لو وُجد ملف بنفس الاسم
    current = insertNode({ ...loc, parent_id: current, type: 'folder', name, owner_id: ownerId }).id;
  }
  return current;
}

function breadcrumb(id) {
  const trail = [];
  let n = id ? getNode(id) : null;
  while (n) { trail.unshift({ id: n.id, name: n.name }); n = n.parent_id ? getNode(n.parent_id) : null; }
  return trail;
}

function descendants(id) {
  return db.prepare(`WITH RECURSIVE t(id) AS (SELECT ? UNION ALL SELECT n.id FROM nodes n JOIN t ON n.parent_id = t.id)
                     SELECT nodes.* FROM nodes JOIN t ON nodes.id = t.id`).all(id);
}

function isDescendant(candidateId, ancestorId) {
  return descendants(ancestorId).some((n) => n.id === candidateId);
}

function folderStats(id) {
  const all = descendants(id).filter((n) => n.id !== id);
  return { files: all.filter((n) => n.type !== 'folder').length, size: all.reduce((s, n) => s + (n.size || 0), 0) };
}

// ───────── الحفظ في Netlify Blobs (وضع Netlify فقط) ─────────
// كل تعديل يُحفظ قبل إرسال الرد، فلا يُبلَّغ المستخدم بالنجاح إلا بعد حفظ البيانات فعلًا.
class ConflictError extends Error {
  constructor() { super('تم تحديث البيانات من نسخة أخرى من الخادم، أعد المحاولة.'); this.status = 503; this.retry = true; }
}
const totalChanges = () => cur.prepare('SELECT total_changes() AS c').get().c;
let saved = 0;        // عدد التعديلات المحفوظة حتى الآن في الاتصال الحالي
let generation = 0;   // يزيد مع كل إعادة تحميل
let chain = Promise.resolve();
const queue = (fn) => { const p = chain.then(fn); chain = p.catch(() => {}); return p; };
const dirty = () => ST.BLOBS && totalChanges() !== saved;

async function reload(why) {
  console.log(`• إعادة تحميل قاعدة البيانات من Blobs (${why})`);
  try { cur.close(); } catch {}
  await ST.loadDb();
  open();
  saved = totalChanges();
  generation++;
}
async function saveNow() {
  if (!dirty()) return;
  const target = totalChanges();
  if (await ST.saveDb(fs.readFileSync(DB_PATH))) { saved = target; return; }
  await reload('تعارض عند الحفظ');
  throw new ConflictError();
}
// يحفظ التعديلات؛ ويرفض إن أُعيد تحميل البيانات بعد بدء الطلب (لأن تعديلاته ضاعت ويجب إعادته)
function persist(startGen = generation) {
  if (!ST.BLOBS) return Promise.resolve();
  return queue(async () => {
    await saveNow();
    if (generation !== startGen) { console.log('• طلب بدأ قبل إعادة التحميل؛ يُطلب إعادته'); throw new ConflictError(); }
  });
}
// يتحقق كل بضع ثوانٍ من أن البيانات المحمّلة هي الأحدث (مثلًا بعد نشر نسخة جديدة من الموقع)
let lastCheck = Date.now();
function refresh() {
  if (!ST.BLOBS || Date.now() - lastCheck < 10000) return Promise.resolve();
  lastCheck = Date.now();
  return queue(async () => {
    if (dirty()) return;
    const remote = await ST.remoteDbEtag();
    if (remote && ST.sameEtag(remote, ST.localDbEtag()) === false) await reload('نسخة أحدث');
  });
}
const currentGeneration = () => generation;

// ───────── حذف الملفات غير المستخدمة ─────────
// قد يشترك أكثر من عنصر في الملف نفسه (مثلًا بعد النسخ)، فلا يُحذف الملف إلا إن لم يعد مستخدمًا
function keyInUse(key) {
  return Boolean(db.prepare('SELECT 1 FROM nodes WHERE storage_key = ? OR cover_key = ?').get(key, key)
    || db.prepare('SELECT 1 FROM work_files WHERE storage_key = ?').get(key)
    || db.prepare('SELECT 1 FROM quiz_images WHERE storage_key = ?').get(key)
    || db.prepare('SELECT 1 FROM students WHERE avatar_key = ? OR banner_key = ?').get(key, key));
}
function releaseFiles(keys) {
  const list = [...new Set(keys.map((k) => (typeof k === 'string' ? k : k?.storage_key)).filter(Boolean))];
  if (!list.length) return Promise.resolve();
  const run = async () => {
    await saveNow(); // نحفظ الحذف أولًا؛ فإن فشل الحفظ لا نحذف ملفات ما زالت مستخدمة
    for (const k of list) if (!keyInUse(k)) await ST.removeFile(k).catch((e) => console.error('remove failed', k, e.message));
  };
  return (ST.BLOBS ? queue(run) : run()).catch(() => {});
}

module.exports = {
  db, tx, FILES_DIR, TMP_DIR, STORAGE_DIR, migrate, persist, refresh, currentGeneration, releaseFiles, ConflictError,
  saveNow: () => queue(saveNow), BLOBS: ST.BLOBS, getSetting, setSetting, getNode, listChildren, findChild,
  uniqueName, insertNode, ensureFolderPath, breadcrumb, descendants, isDescendant, folderStats,
};
