// أنواع الملفات المسموحة والتحقق من محتواها الفعلي
const fs = require('fs');

const ALLOWED = {
  pdf: 'application/pdf', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
};
const INLINE = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp']);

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

module.exports = { ALLOWED, INLINE, checkSignature };
