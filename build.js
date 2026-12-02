// يجمع كود الواجهة في ملف واحد متوافق مع المتصفحات القديمة (مثل Firefox 68 على سبورة BenQ)
// الاستخدام: npm run build  (يجب تشغيله بعد أي تعديل على public/js)
const esbuild = require('esbuild');
const acorn = require('acorn');
const fs = require('fs');

esbuild.buildSync({
  entryPoints: ['public/js/app.js'],
  bundle: true,
  format: 'iife',
  target: ['firefox68', 'chrome70', 'safari12'],
  outfile: 'public/build/app.js',
  minify: true,
  charset: 'utf8',
  banner: { js: '/* أنشطة قسم الرياضيات — نسخة مجمّعة متوافقة مع المتصفحات القديمة. المصدر في public/js */' },
  legalComments: 'none',
});

// تحقق: يجب أن يُقرأ الملف بمعيار ES2019 (ما يدعمه Firefox 68)
const code = fs.readFileSync('public/build/app.js', 'utf8');
acorn.parse(code, { ecmaVersion: 2019, sourceType: 'script' });
console.log(`✓ public/build/app.js (${Math.round(code.length / 1024)} KB) متوافق مع ES2019 / Firefox 68`);
