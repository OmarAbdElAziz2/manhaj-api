import { M } from "./models";

/**
 * إعادة حساب نسبة تقدم كل طالب في كورس من (المكتمل / إجمالي الدروس).
 * النسبة كانت مخزّنة وبتتحسب وقت إكمال الدرس بس، فلما درس جديد يتضاف للكورس
 * النسبة القديمة بتفضل غلط (مثال: طالب 2 من 3 لسه شايف 100%).
 * بتتنادى بعد أي تغيير في عدد دروس الكورس (إضافة/حذف/نسخ).
 */
export async function recalcCourseProgress(course: any): Promise<number> {
  if (!course?._id) return 0;
  const lessons: any[] = Array.isArray(course.lessons) ? course.lessons : [];
  const total = Math.max(1, lessons.length);
  const ids = new Set(lessons.map((l: any) => String(l._id)));
  const enrs: any[] = await (M.Enrollment as any).find({ courseId: course._id }).lean();
  let changed = 0;
  for (const e of enrs) {
    const done = (e.completedLessons || []).filter((x: any) => ids.has(String(x))).length;
    const pct = Math.round((done / total) * 100);
    if (pct !== (e.progressPct ?? -1)) {
      await (M.Enrollment as any).updateOne({ _id: e._id }, { $set: { progressPct: pct } });
      changed += 1;
    }
  }
  return changed;
}
