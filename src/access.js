// صلاحيات الطلاب: كل طالب يرى رياضيات صفّه فقط (مع القدرات والتحصيلي)،
// وأعمال الطلاب لها نظامها الخاص (كل طالب يرى أعماله فقط).
const isGradeSection = (section) => /^grade-\d$/.test(section);

function canSee(session, section) {
  if (session?.role === 'teacher' || session?.role === 'moderator') return true;
  if (session?.role !== 'student') return false;
  if (section === 'student-work') return false;
  return !isGradeSection(section) || section === session.student.grade;
}

// شرط SQL لتصفية الصفوف حسب صلاحيات الطالب
function sectionFilter(session, column = 'section') {
  if (session?.role === 'teacher' || session?.role === 'moderator') return { sql: '', params: [] };
  return { sql: ` AND ${column} != 'student-work' AND (${column} NOT LIKE 'grade-%' OR ${column} = ?)`, params: [session.student.grade] };
}

module.exports = { canSee, sectionFilter, isGradeSection };
