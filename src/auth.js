// المصادقة: كلمة مرور المعلم مخزّنة كـ bcrypt hash، والجلسة كوكي موقّعة httpOnly
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { db, getSetting, setSetting } = require('./db');

const COOKIE = 'md_session';
const SESSION_HOURS = Number(process.env.SESSION_HOURS || 12);

function init() {
  if (!getSetting('session_secret')) setSetting('session_secret', crypto.randomBytes(48).toString('hex'));
  if (!getSetting('teacher_password_hash')) {
    const initial = process.env.TEACHER_PASSWORD || 'Teacher1234';
    setSetting('teacher_password_hash', bcrypt.hashSync(initial, 12));
    setSetting('password_version', '1');
    console.log('• تم تعيين كلمة مرور المعلم الأولية (يمكن تغييرها من لوحة التحكم).');
  }
  // المشرف ModA: كلمة مرور مستقلة
  if (!getSetting('mod_password_hash')) {
    setSetting('mod_password_hash', bcrypt.hashSync(process.env.MOD_PASSWORD || 'ModA1234', 12));
    setSetting('mod_password_version', '1');
    console.log('• تم تعيين كلمة مرور المشرف ModA الأولية (يمكن تغييرها من لوحة التحكم).');
  }
  if (process.env.RESET_MOD_PASSWORD) {
    setModPassword(process.env.RESET_MOD_PASSWORD);
    console.log('• تمت إعادة تعيين كلمة مرور المشرف من متغير البيئة RESET_MOD_PASSWORD.');
  }
  // إعادة تعيين كلمة المرور من الخادم: RESET_TEACHER_PASSWORD=... npm start
  if (process.env.RESET_TEACHER_PASSWORD) {
    setPassword(process.env.RESET_TEACHER_PASSWORD);
    console.log('• تمت إعادة تعيين كلمة مرور المعلم من متغير البيئة RESET_TEACHER_PASSWORD.');
  }
}

const secret = () => (process.env.SESSION_SECRET || getSetting('session_secret'));
const sign = (data) => crypto.createHmac('sha256', secret()).update(data).digest('base64url');

const isStaff = (s) => s?.role === 'teacher' || s?.role === 'moderator';
// هل يملك صاحب الجلسة هذا العنصر؟ المشرف يملك كل شيء، والمعلم يملك ما أضافه فقط
const owns = (s, ownerId) => s?.role === 'moderator' || (s?.role === 'teacher' && ownerId != null && ownerId === s.tid);
const ownerIdOf = (s) => (s?.role === 'teacher' ? s.tid : null);

function setPassword(plain) {
  setSetting('teacher_password_hash', bcrypt.hashSync(plain, 12));
  setSetting('password_version', String(Number(getSetting('password_version') || 1) + 1)); // يُبطل الجلسات القديمة
}

function setModPassword(plain) {
  setSetting('mod_password_hash', bcrypt.hashSync(plain, 12));
  setSetting('mod_password_version', String(Number(getSetting('mod_password_version') || 1) + 1));
}
function verifyModPassword(plain) {
  return bcrypt.compareSync(String(plain || ''), getSetting('mod_password_hash'));
}

function verifyPassword(plain) {
  return bcrypt.compareSync(String(plain || ''), getSetting('teacher_password_hash'));
}

// who = صف من جدول الطلاب، أو 'moderator' للمشرف، أو 'gate' لمن أدخل كلمة مرور المعلمين ولم يدخل حسابه بعد،
// أو { teacher: صف من جدول المعلمين } لجلسة معلم بحسابه الخاص
function issueSession(res, req, who) {
  const pv = getSetting('password_version');
  const data = who === 'moderator'
    ? { role: 'moderator', mv: getSetting('mod_password_version'), exp: Date.now() + SESSION_HOURS * 3600e3 }
    : who === 'gate'
      ? { role: 'gate', pv, exp: Date.now() + 30 * 60e3 }
      : who?.teacher
        ? { role: 'teacher', tid: who.teacher.id, tv: who.teacher.token_version, pv, exp: Date.now() + SESSION_HOURS * 3600e3 }
        : { role: 'student', sid: who.id, tv: who.token_version, exp: Date.now() + 30 * 24 * 3600e3 };
  const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
  res.cookie(COOKIE, `${payload}.${sign(payload)}`, {
    httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: data.exp - Date.now(), path: '/',
  });
}

// جلسة "البوابة": أدخل كلمة مرور المعلمين المشتركة، وعليه الآن الدخول بحسابه أو إنشاء حساب
function readGate(req) {
  const s = readRaw(req);
  return s && (s.role === 'gate' || s.role === 'teacher') && s.pv === getSetting('password_version') ? s : null;
}
function readSession(req) {
  const s = readRaw(req);
  if (!s) return null;
  if (s.role === 'teacher') {
    if (s.pv !== getSetting('password_version')) return null;
    const t = db.prepare('SELECT id, name, username, token_version FROM teachers WHERE id = ?').get(s.tid);
    return t && t.token_version === s.tv ? { ...s, teacher: t } : null; // حذف الحساب أو تغيير كلمة مروره يُنهي الجلسة
  }
  if (s.role === 'moderator') return s.mv === getSetting('mod_password_version') ? s : null;
  if (s.role === 'student') {
    const st = db.prepare('SELECT id, name, grade, token_version FROM students WHERE id = ?').get(s.sid);
    return st && st.token_version === s.tv ? { ...s, student: st } : null; // حذف الحساب أو تغيير كلمة مروره يُنهي الجلسة
  }
  return null;
}
function readRaw(req) {
  const raw = parseCookies(req.headers.cookie)[COOKIE];
  if (!raw || !raw.includes('.')) return null;
  const [payload, sig] = raw.split('.');
  const expected = sign(payload);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const s = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return s.exp < Date.now() ? null : s;
  } catch { return null; }
}

function parseCookies(header = '') {
  return Object.fromEntries(header.split(';').map((p) => p.trim().split('=')).filter((p) => p[0])
    .map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
}

function clearSession(res) { res.clearCookie(COOKIE, { path: '/' }); }

function requireTeacher(req, res, next) {
  const s = readSession(req);
  if (isStaff(s)) { req.session = s; return next(); } // المشرف لديه كل صلاحيات المعلم
  res.status(401).json({ error: 'هذه العملية متاحة للمعلمين فقط. يرجى تسجيل الدخول.' });
}

function requireMod(req, res, next) {
  const s = readSession(req);
  if (s?.role === 'moderator') { req.session = s; return next(); }
  res.status(403).json({ error: 'هذه العملية متاحة للمشرف ModA فقط.' });
}

function requireUser(req, res, next) {
  const s = readSession(req);
  if (s) { req.session = s; return next(); }
  res.status(401).json({ error: 'يجب تسجيل الدخول لعرض المحتوى.' });
}

// حد بسيط لمحاولات الدخول لكل عنوان IP
const attempts = new Map();
// في Netlify يصل عنوان الزائر الحقيقي في هذا الترويسة
const clientIp = (req) => req.headers['x-nf-client-connection-ip'] || req.ip;
function loginRateLimit(req, res, next) {
  const now = Date.now();
  const rec = attempts.get(clientIp(req)) || { count: 0, since: now };
  if (now - rec.since > 15 * 60e3) { rec.count = 0; rec.since = now; }
  if (rec.count >= 10) return res.status(429).json({ error: 'محاولات كثيرة. يرجى المحاولة بعد ١٥ دقيقة.' });
  rec.count++; attempts.set(clientIp(req), rec);
  req.resetLoginAttempts = () => attempts.delete(clientIp(req));
  next();
}

module.exports = { readGate, owns, ownerIdOf, init, verifyPassword, setPassword, verifyModPassword, setModPassword, isStaff, issueSession, readSession, clearSession, requireTeacher, requireMod, requireUser, loginRateLimit };
