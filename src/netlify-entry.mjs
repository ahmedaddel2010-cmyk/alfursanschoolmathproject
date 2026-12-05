// نقطة تشغيل الموقع على Netlify Server (المصدر)
// يُجمَّع مع كل المكتبات في netlify/server/index.mjs بالأمر npm run build، لأن Netlify لا يرفع مجلد node_modules مع الخادم
// Netlify لا يحتفظ بقرص دائم، لذلك تُحفظ قاعدة البيانات والملفات في Netlify Blobs (انظر src/storage.js)
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';

process.env.STORAGE_MODE = 'blobs';
process.env.STORAGE_DIR ||= path.join(os.tmpdir(), 'math-site');
process.env.MAX_UPLOAD_MB ||= '100'; // قرص الخادم المؤقت صغير
process.env.NO_LISTEN = '1';

// ١) تنزيل أحدث نسخة من قاعدة البيانات قبل فتحها
const { default: storage } = await import('./storage.js');
await storage.loadDb();
// ٢) تشغيل التطبيق نفسه المستخدم في Railway
const { default: db } = await import('./db.js');
const { default: app } = await import('../server.js');
// ٣) حفظ الإعدادات الأولية (كلمات المرور الافتراضية ومفتاح الجلسات) إن كانت قاعدة البيانات جديدة
await db.saveNow();

export default createServer(app);
