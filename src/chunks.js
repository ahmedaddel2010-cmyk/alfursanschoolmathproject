// رفع الملفات الكبيرة على أجزاء صغيرة
// في استضافة Netlify يجب أن يرد الخادم خلال ٢٠ ثانية من بدء الطلب، فالملف الكبير على اتصال بطيء
// يُرسل على أجزاء (٤ ميجابايت لكل جزء)، ثم يُشار إليه في طلب الرفع العادي بمعرّفه.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const D = require('./db');
const A = require('./auth');

const MAX_MB = Number(process.env.MAX_UPLOAD_MB || 500);
const pending = new Map(); // id → { owner, path, next, size, t }

const ownerOf = (s) => (!s ? null : s.role === 'student' ? `s${s.student.id}` : s.role);

function purge() {
  const old = Date.now() - 3600e3;
  for (const [id, r] of pending) if (r.t < old) { fs.rmSync(r.path, { force: true }); pending.delete(id); }
}

function register(app, { HttpError, wrap }) {
  app.post('/api/chunks', express.raw({ type: () => true, limit: '8mb' }), wrap((req, res) => {
    const who = ownerOf(A.readSession(req));
    if (!who) throw new HttpError(401, 'يرجى تسجيل الدخول أولًا.');
    purge();
    const index = Number(req.get('X-Chunk-Index'));
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    let id = String(req.get('X-Chunk-Id') || '');
    if (index === 0 && !id) {
      id = crypto.randomUUID();
      pending.set(id, { owner: who, path: path.join(D.TMP_DIR, `chunk-${id}`), next: 0, size: 0, t: Date.now() });
      fs.writeFileSync(pending.get(id).path, '');
    }
    const r = pending.get(id);
    if (!r || r.owner !== who) throw new HttpError(404, 'انتهت مهلة الرفع، أعد رفع الملف.');
    if (index === r.next - 1) return res.json({ id }); // جزء أُعيد إرساله بعد انقطاع
    if (index !== r.next) throw new HttpError(409, 'ترتيب أجزاء الملف غير صحيح، أعد رفع الملف.');
    if (r.size + body.length > MAX_MB * 1024 * 1024) {
      fs.rmSync(r.path, { force: true }); pending.delete(id);
      throw new HttpError(413, `حجم الملف يتجاوز الحد المسموح (${MAX_MB} ميجابايت).`);
    }
    fs.appendFileSync(r.path, body);
    r.next++; r.size += body.length; r.t = Date.now();
    res.json({ id });
  }));
}

// يحوّل معرّف ملف مرفوع على أجزاء إلى ملف بنفس شكل ملفات multer
function take(req, id) {
  const r = pending.get(String(id || ''));
  if (!r || r.owner !== ownerOf(req.session || A.readSession(req))) throw new HttpError(400, 'انتهت مهلة الرفع، أعد رفع الملف.');
  pending.delete(String(id));
  return { path: r.path, size: r.size, originalname: 'upload', mimetype: 'application/octet-stream' };
}
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

module.exports = { register, take };
