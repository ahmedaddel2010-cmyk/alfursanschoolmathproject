// الهيكل الأكاديمي للموقع: الأقسام الرئيسية ← الفصول الدراسية ← التصنيفات
const MATH_CATEGORIES = [
  { id: 'textbook', title: 'الكتاب المدرسي', icon: 'book', desc: 'نسخ الكتاب المدرسي المعتمدة' },
  { id: 'assessment-guide', title: 'دليل التقويم', icon: 'guide', desc: 'أدوات ومعايير التقويم' },
  { id: 'teacher-guide', title: 'دليل المعلم', icon: 'teacher', desc: 'إرشادات تدريس الدروس' },
  { id: 'preparation', title: 'التحضير', icon: 'prep', desc: 'خطط وتحضير الدروس' },
  { id: 'notebook', title: 'بديل دفتر', icon: 'notebook', desc: 'أوراق بديلة عن الدفتر' },
  { id: 'worksheets', title: 'أوراق عمل', icon: 'sheets', desc: 'أوراق عمل وتمارين' },
  { id: 'interactive', title: 'دروس تفاعلية', icon: 'interactive', desc: 'عروض ودروس تفاعلية' },
  { id: 'exams', title: 'اختبارات', icon: 'exam', desc: 'الاختبارات النهائية', quizzes: true },
  { id: 'quizzes', title: 'اختبارات فترية وقصيرة', icon: 'quiz', desc: 'اختبارات قصيرة ودورية', quizzes: true },
  { id: 'library', title: 'مكتبة الرياضيات', icon: 'library', desc: 'مراجع وكتب إثرائية' },
  { id: 'summaries', title: 'ملخصات المنهج', icon: 'summary', desc: 'ملخصات مركزة للمنهج' },
];

const TEST_CATEGORIES = [
  { id: 'foundation', title: 'مذكرات التأسيس', icon: 'memo', desc: 'مذكرات بناء الأساس' },
  { id: 'laws', title: 'القوانين', icon: 'laws', desc: 'القوانين والصيغ الرياضية' },
  { id: 'collections', title: 'التجمعات الحديثة', icon: 'collections', desc: 'أحدث التجميعات والنماذج' },
];

const WORK_CATEGORIES = [
  { id: 'projects', title: 'مشاريع الطلاب', icon: 'projects', desc: 'مشاريع رياضية من إنجاز الطلاب' },
  { id: 'activities', title: 'الأنشطة', icon: 'activities', desc: 'أنشطة صفية ولاصفية' },
  { id: 'photos', title: 'الصور', icon: 'photos', desc: 'صور من فعاليات القسم' },
  { id: 'featured', title: 'المشاركات المميزة', icon: 'featured', desc: 'أعمال متميزة تستحق الإشادة' },
];

const SECTIONS = [
  { id: 'grade-1', title: 'رياضيات الصف الأول', icon: 'g1', desc: 'جميع مصادر رياضيات الصف الأول', categories: MATH_CATEGORIES },
  { id: 'grade-2', title: 'رياضيات الصف الثاني', icon: 'g2', desc: 'جميع مصادر رياضيات الصف الثاني', categories: MATH_CATEGORIES },
  { id: 'grade-3', title: 'رياضيات الصف الثالث', icon: 'g3', desc: 'جميع مصادر رياضيات الصف الثالث', categories: MATH_CATEGORIES },
  { id: 'qudurat', title: 'القدرات', icon: 'qudurat', desc: 'الاستعداد لاختبار القدرات العامة', categories: TEST_CATEGORIES },
  { id: 'tahsili', title: 'التحصيلي', icon: 'tahsili', desc: 'الاستعداد للاختبار التحصيلي', categories: TEST_CATEGORIES },
  { id: 'student-work', title: 'أعمال الطلاب', icon: 'work', desc: 'معرض مشاريع وأنشطة الطلاب', categories: WORK_CATEGORIES },
];

const SEMESTERS = [
  { id: 'sem-1', title: 'الفصل الدراسي الأول', short: 'الفصل الأول' },
  { id: 'sem-2', title: 'الفصل الدراسي الثاني', short: 'الفصل الثاني' },
];

function findSection(id) { return SECTIONS.find((s) => s.id === id); }
function findSemester(id) { return SEMESTERS.find((s) => s.id === id); }
function findCategory(sectionId, catId) {
  const s = findSection(sectionId);
  return s ? s.categories.find((c) => c.id === catId) : undefined;
}
function isValidLocation(section, semester, category) {
  return Boolean(findSection(section) && findSemester(semester) && findCategory(section, category));
}

function allowsQuizzes(section, category) { return Boolean(findCategory(section, category)?.quizzes); }

module.exports = { allowsQuizzes, SECTIONS, SEMESTERS, findSection, findSemester, findCategory, isValidLocation };
