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

// نسخة مجمّعة من مكتبة Netlify Blobs داخل المشروع: خادم Netlify لا يضمّن هذه المكتبة من node_modules
// عند التجميع، فنضعها ملفًا محليًا يُستدعى بمسار نسبي (src/vendor/netlify-blobs.cjs)
esbuild.buildSync({
  entryPoints: [require.resolve('@netlify/blobs')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: 'src/vendor/netlify-blobs.cjs',
  legalComments: 'none',
  logLevel: 'error',
});
console.log('✓ src/vendor/netlify-blobs.cjs');

// خادم Netlify: ملف واحد يضم الكود وكل المكتبات (express وغيرها)، لأن Netlify لا يرفع node_modules
esbuild.buildSync({
  entryPoints: ['src/netlify-entry.mjs'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: 'netlify/server/index.mjs',
  legalComments: 'none',
  logLevel: 'error',
  banner: { js: [
    '// ملف مُولَّد بالأمر npm run build من src/netlify-entry.mjs — لا تعدّله يدويًا',
    "import { createRequire as __nfCreateRequire } from 'node:module';",
    'globalThis.require ??= __nfCreateRequire(import.meta.url);',
  ].join('\n') },
});
const serverCode = fs.readFileSync('netlify/server/index.mjs', 'utf8');
// esbuild يحوّل كل مكتبة غير مجمّعة إلى __require("…") أو import … from "…"
const bare = [...serverCode.matchAll(/(?:__require\(|^import [^;]*? from |\bimport\()\s*["']([^"'./][^"']*)["']/gm)].map((m) => m[1])
  .filter((m) => !m.startsWith('node:') && !require('module').builtinModules.includes(m));
if (bare.length) throw new Error(`netlify/server/index.mjs still needs packages: ${[...new Set(bare)].join(', ')}`);
console.log(`✓ netlify/server/index.mjs (${Math.round(serverCode.length / 1024)} KB) — خادم Netlify بلا مكتبات خارجية`);
