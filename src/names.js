// أسماء الطلاب: تحقق من الاسم الحقيقي وتوحيد الكتابة للمقارنة (أ/إ/آ، ة/ه، ى/ي، التشكيل)
function cleanName(raw) {
  return String(raw ?? '').normalize('NFC').replace(/[ـ]/g, '').replace(/\s+/g, ' ').trim();
}
function nameKey(raw) {
  return cleanName(raw).toLowerCase()
    .replace(/[ً-ٰٟ]/g, '')   // التشكيل
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي');
}
// يعيد رسالة خطأ أو null
function nameProblem(name) {
  if (!name) return 'يرجى كتابة اسمك الحقيقي.';
  if (name.length > 80) return 'الاسم طويل جدًا.';
  if (!/^[\p{L}ً-ٰٟ ]+$/u.test(name)) return 'الاسم يجب أن يحتوي على حروف فقط، بدون أرقام أو رموز.';
  const parts = name.split(' ').filter(Boolean);
  if (parts.length < 3) return 'اكتب اسمك الثلاثي على الأقل (اسمك واسم والدك واسم العائلة).';
  if (parts.some((p) => p.length < 2)) return 'يرجى كتابة الاسم كاملًا بدون اختصارات.';
  return null;
}
module.exports = { cleanName, nameKey, nameProblem };
