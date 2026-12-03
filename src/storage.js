// طبقة التخزين: إما قرص محلي (Railway أو جهازك)، أو Netlify Blobs (استضافة Netlify)
// في وضع Netlify: الخادم لا يملك قرصًا دائمًا، فتُحفظ قاعدة البيانات نسخةً كاملة في Blobs بعد كل تعديل،
// وتُحفظ الملفات المرفوعة في Blobs، ويُبقي الخادم نسخًا مؤقتة منها في /tmp لتسريع العرض.
const path = require('path');
const fs = require('fs');
const { pipeline } = require('stream/promises');
const { Readable } = require('stream');

const BLOBS = process.env.STORAGE_MODE === 'blobs';
const STORAGE_DIR = path.resolve(process.env.STORAGE_DIR || path.join(__dirname, '..', 'storage'));
const FILES_DIR = path.join(STORAGE_DIR, 'files'); // في وضع Blobs: ذاكرة مؤقتة فقط
const TMP_DIR = path.join(STORAGE_DIR, 'tmp');
const DB_PATH = path.join(STORAGE_DIR, 'data.db');
for (const d of [STORAGE_DIR, FILES_DIR, TMP_DIR]) fs.mkdirSync(d, { recursive: true });

const CACHE_BYTES = Number(process.env.FILE_CACHE_MB || 200) * 1024 * 1024;
const DB_KEY = 'data.db';

// ───────── Netlify Blobs ─────────
let lib = null;
const stores = {};
let strongOk = true;
function store(name, strong) {
  lib ||= require('./vendor/netlify-blobs.cjs'); // نسخة مجمّعة داخل المشروع (انظر build.js)
  const k = `${name}:${strong && strongOk}`;
  stores[k] ||= lib.getStore(strong && strongOk ? { name, consistency: 'strong' } : { name });
  return stores[k];
}
// القراءة "القوية" تضمن أحدث نسخة؛ إن لم تكن متاحة في البيئة نرجع للقراءة العادية
async function strongly(fn) {
  try { return await fn(true); } catch (e) {
    if (strongOk && /strong consistency|uncachedEdgeURL/i.test(String(e?.message))) { strongOk = false; return fn(false); }
    throw e;
  }
}
const dbStore = (strong) => store('math-db', strong);
const fileStore = () => store('math-files', false);

let dbEtag = null; // نسخة قاعدة البيانات المحمّلة حاليًا

// يُنزّل قاعدة البيانات من Blobs إلى القرص المؤقت (إن وُجدت)
async function loadDb() {
  if (!BLOBS) return false;
  const r = await strongly((s) => dbStore(s).getWithMetadata(DB_KEY, { type: 'arrayBuffer' }));
  for (const f of [DB_PATH, `${DB_PATH}-journal`, `${DB_PATH}-wal`, `${DB_PATH}-shm`]) fs.rmSync(f, { force: true });
  if (!r) { dbEtag = null; return false; }
  fs.writeFileSync(DB_PATH, Buffer.from(r.data));
  dbEtag = r.etag;
  return true;
}

// يرفع نسخة قاعدة البيانات بشرط ألا تكون قد تغيّرت في Blobs منذ تحميلها (لمنع ضياع تعديلات نسخة أخرى من الخادم)
let lastBackupDay = '';
async function saveDb(buf) {
  const opts = dbEtag ? { onlyIfMatch: dbEtag } : { onlyIfNew: true };
  const r = await dbStore(false).set(DB_KEY, buf, opts);
  if (!r.modified) return false;
  dbEtag = r.etag || (await remoteDbEtag());
  // نسخة احتياطية يومية تُحفظ ١٤ يومًا
  const day = new Date().toISOString().slice(0, 10);
  if (day !== lastBackupDay) {
    lastBackupDay = day;
    const old = new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10);
    Promise.all([dbStore(false).set(`backups/${day}.db`, buf), dbStore(false).delete(`backups/${old}.db`)])
      .catch((e) => console.error('backup failed', e.message));
  }
  return true;
}
async function remoteDbEtag() {
  const m = await strongly((s) => dbStore(s).getMetadata(DB_KEY));
  return m ? m.etag : null;
}
const localDbEtag = () => dbEtag;
const normEtag = (e) => String(e || '').replace(/^W\//, '').replace(/"/g, '');
const sameEtag = (a, b) => normEtag(a) === normEtag(b);

// ───────── الملفات ─────────
const local = (key) => path.join(FILES_DIR, path.basename(key));

// ينقل ملفًا مرفوعًا (مؤقتًا) إلى التخزين الدائم
async function putFile(key, src) {
  if (BLOBS) {
    await fileStore().set(key, await fs.openAsBlob(src));
  }
  fs.renameSync(src, local(key));
  if (BLOBS) pruneCache();
}

// يعيد مسار الملف على القرص (ينزّله من Blobs إن لم يكن موجودًا)، أو null إن لم يوجد
const downloading = new Map();
async function filePath(key) {
  const p = local(key);
  if (fs.existsSync(p)) {
    if (BLOBS) { const now = new Date(); try { fs.utimesSync(p, now, now); } catch {} }
    return p;
  }
  if (!BLOBS) return null;
  if (!downloading.has(key)) {
    downloading.set(key, (async () => {
      const body = await fileStore().get(key, { type: 'stream' });
      if (!body) return null;
      const tmp = path.join(TMP_DIR, `dl-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
      try {
        await pipeline(Readable.fromWeb(body), fs.createWriteStream(tmp));
        fs.renameSync(tmp, p);
      } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
      pruneCache(p);
      return p;
    })().finally(() => downloading.delete(key)));
  }
  return downloading.get(key);
}

async function removeFile(key) {
  fs.rmSync(local(key), { force: true });
  if (BLOBS) await fileStore().delete(key);
}

// يحذف الأقدم استخدامًا من الذاكرة المؤقتة حتى لا يمتلئ قرص الخادم المؤقت
function pruneCache(keep) {
  let files;
  try {
    files = fs.readdirSync(FILES_DIR).map((n) => { const p = path.join(FILES_DIR, n); const s = fs.statSync(p); return { p, size: s.size, t: s.mtimeMs }; });
  } catch { return; }
  let total = files.reduce((s, f) => s + f.size, 0);
  files.sort((a, b) => a.t - b.t);
  for (const f of files) {
    if (total <= CACHE_BYTES) break;
    if (f.p === keep) continue;
    fs.rmSync(f.p, { force: true });
    total -= f.size;
  }
}

module.exports = {
  BLOBS, STORAGE_DIR, FILES_DIR, TMP_DIR, DB_PATH,
  loadDb, saveDb, remoteDbEtag, localDbEtag, sameEtag, putFile, filePath, removeFile,
};
