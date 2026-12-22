import { M } from "./models";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";
import { computeMastery } from "./mastery";
import { cleanupLegacyGlobalSettings } from "./rescue";

/**
 * تقرير ولي الأمر الاستباقي — Proactive Parent Intelligence Report
 * تقرير أسبوعي تعليمي: نشاط الطالب، التزامه، واجباته، امتحاناته، إتقانه للموضوعات،
 * مقارنة بأدائه السابق (مش بالطلاب التانيين)، توصيات عملية لولي الأمر، وخطة الأسبوع الجاي.
 * الخصوصية: ولي الأمر بيشوف أبنائه المرتبطين بحسابه بس.
 */

const DAY = 864e5;
const num = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0);
/** حفظ إعدادات تقرير ولي الأمر (tenantId بيتحدد عند الإنشاء) */
async function saveTenantSetting(key: string, value: any) {
  const existing: any = await M.TenantSetting.findOne({ key }).select("_id").lean();
  if (existing) await M.TenantSetting.updateOne({ _id: existing._id }, { $set: { value } });
  else await M.TenantSetting.create({ key, value });
}


export const DEFAULT_REPORT_SETTINGS = {
  enabled: true,
  weekday: 5, // الجمعة
  time: "18:00",
  channel: "inapp",
  sections: {
    lessons: true,
    homework: true,
    exams: true,
    mastery: true,
    activity: true,
    recommendations: true,
    nextWeek: true,
    teacherNotes: true,
  },
  note: "",
};

async function childIds(ctx: Ctx): Promise<string[]> {
  const u: any = await M.User.findById(ctx.user!.userId).lean();
  if (!u?.parentId) return [];
  const links: any[] = await M.ParentLink.find({ parentId: u.parentId }).lean() as any[];
  return links.map((l) => String(l.studentId));
}

async function loadSettings() {
  await cleanupLegacyGlobalSettings();
  const doc: any = await M.TenantSetting.findOne({ key: "parent.report" }).lean();
  const v = doc?.value || {};
  return {
    ...DEFAULT_REPORT_SETTINGS,
    ...v,
    sections: { ...DEFAULT_REPORT_SETTINGS.sections, ...(v.sections || {}) },
  };
}

/** إعدادات التقرير: قراءة وتعديل من إدارة الأكاديمية */
export async function reportSettings(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    if (ctx.method === "PATCH") {
      const b = ctx.body || {};
      const current = await loadSettings();
      const next = {
        enabled: b.enabled !== undefined ? !!b.enabled : current.enabled,
        weekday: b.weekday !== undefined ? Math.max(0, Math.min(6, num(b.weekday))) : current.weekday,
        time: /^\d{1,2}:\d{2}$/.test(String(b.time || "")) ? String(b.time) : current.time,
        channel: ["inapp", "email", "whatsapp"].includes(String(b.channel)) ? String(b.channel) : current.channel,
        sections: { ...current.sections, ...(typeof b.sections === "object" && b.sections ? b.sections : {}) },
        note: b.note !== undefined ? String(b.note).slice(0, 500) : current.note,
      };
      await saveTenantSetting("parent.report", next);
      return ok({ settings: next });
    }
    return ok({ settings: await loadSettings(), defaults: DEFAULT_REPORT_SETTINGS });
  });
}

function pctChange(now: number | null, before: number | null) {
  if (now == null || before == null) return null;
  if (before === 0) return now === 0 ? 0 : 100;
  return Math.round(((now - before) / before) * 100);
}

/** التقرير الأسبوعي لولي الأمر — لكل ابن على حدة */
export async function parentProactiveReport(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "parent")) return err("FORBIDDEN", 403);
    const settings = await loadSettings();
    const sids = await childIds(ctx);
    if (!sids.length) return ok({ children: [], settings, from: null, to: null, note: "مفيش أبناء مرتبطين بحسابك لسه." });

    const now = Date.now();
    const weekStart = now - 7 * DAY;
    const prevStart = now - 14 * DAY;
    const monthStart = now - 30 * DAY;

    const [students, enrollments, watches, submissions, attempts, grades, meetings, notes, exams, assignments, courses, skills, tags] = await Promise.all([
      M.Student.find({ _id: { $in: sids } }).select("name grade").lean() as any,
      M.Enrollment.find({ studentId: { $in: sids } }).lean() as any,
      M.WatchEvent.find({ studentId: { $in: sids } }).select("studentId lessonId completed watchedSec at").lean() as any,
      M.Submission.find({ studentId: { $in: sids } }).select("studentId assignmentId submittedAt late mark").lean() as any,
      M.ExamAttempt.find({ studentId: { $in: sids } }).select("studentId examId score maxScore answers submittedAt gradedAt startedAt").lean() as any,
      M.Grade.find({ studentId: { $in: sids } }).select("studentId score max date").lean() as any,
      M.Meeting.find({}).select("startsAt attendance courseId").lean() as any,
      M.StudentNote.find({ studentId: { $in: sids } }).sort({ createdAt: -1 }).limit(20).lean() as any,
      M.Exam.find({ published: true }).select("courseId title questions").lean() as any,
      M.Assignment.find({}).select("courseId title dueAt").lean() as any,
      M.Course.find({}).select("title lessons").lean() as any,
      M.Skill.find({}).lean() as any,
      M.QuestionSkill.find({}).lean() as any,
    ]);

    const examsById = new Map<string, any>();
    for (const e of exams) examsById.set(String(e._id), e);
    const tagsByExam = new Map<string, any[]>();
    for (const t of tags) {
      const k = String(t.examId);
      if (!tagsByExam.has(k)) tagsByExam.set(k, []);
      tagsByExam.get(k)!.push(t);
    }
    const courseTitle = new Map<string, string>();
    const lessonTitle = new Map<string, string>();
    for (const c of courses) {
      courseTitle.set(String(c._id), String(c.title || ""));
      for (const l of c.lessons || []) lessonTitle.set(String(l._id), String(l.title || ""));
    }

    const children = students.map((st: any) => {
      const sid = String(st._id);
      const myEnrolls = enrollments.filter((e: any) => String(e.studentId) === sid);
      const myCourseIds = myEnrolls.map((e: any) => String(e.courseId));

      const weekWatches = watches.filter((w: any) => String(w.studentId) === sid && +new Date(w.at || 0) >= weekStart);
      const prevWatches = watches.filter((w: any) => String(w.studentId) === sid && +new Date(w.at || 0) >= prevStart && +new Date(w.at || 0) < weekStart);
      const lessonsThisWeek = new Set(weekWatches.filter((w: any) => w.completed).map((w: any) => String(w.lessonId))).size;
      const lessonsPrevWeek = new Set(prevWatches.filter((w: any) => w.completed).map((w: any) => String(w.lessonId))).size;

      const mySubs = submissions.filter((s: any) => String(s.studentId) === sid);
      const hwThisWeek = mySubs.filter((s: any) => +new Date(s.submittedAt || 0) >= weekStart);
      const hwPrevWeek = mySubs.filter((s: any) => +new Date(s.submittedAt || 0) >= prevStart && +new Date(s.submittedAt || 0) < weekStart);
      const lateThisWeek = hwThisWeek.filter((s: any) => s.late).length;

      const myAssignments = assignments.filter((a: any) => myCourseIds.includes(String(a.courseId)));
      const submittedIds = new Set(mySubs.map((s: any) => String(s.assignmentId)));
      const overdue = myAssignments.filter((a: any) => a.dueAt && new Date(a.dueAt).getTime() < now && !submittedIds.has(String(a._id)));

      const myAttempts = attempts.filter((a: any) => String(a.studentId) === sid);
      const exThisWeek = myAttempts.filter((a: any) => +new Date(a.submittedAt || a.gradedAt || 0) >= weekStart);
      const exPrevWeek = myAttempts.filter((a: any) => +new Date(a.submittedAt || a.gradedAt || 0) >= prevStart && +new Date(a.submittedAt || a.gradedAt || 0) < weekStart);
      const avg = (arr: any[]) => (arr.length ? Math.round(arr.reduce((n, a) => n + (num(a.maxScore) ? (num(a.score) / num(a.maxScore)) * 100 : 0), 0) / arr.length) : null);

      const myGrades = grades.filter((g: any) => String(g.studentId) === sid);
      const gradesMonth = myGrades.filter((g: any) => g.date && +new Date(g.date) >= monthStart);
      const gradesBefore = myGrades.filter((g: any) => g.date && +new Date(g.date) < monthStart);

      // الالتزام بالخطة: نسبة الدروس المكتملة من إجمالي دروس الكورسات المسجّلة
      const totalLessons = myCourseIds.reduce((n, cid) => n + ((courses.find((c: any) => String(c._id) === cid)?.lessons || []).length), 0);
      const doneLessons = new Set(myEnrolls.flatMap((e: any) => (e.completedLessons || []).map(String))).size;
      const commitment = totalLessons ? Math.round((doneLessons / totalLessons) * 100) : null;

      // الإتقان
      const mastery = computeMastery(myAttempts, examsById, tagsByExam, skills).filter((m) => m.mastery != null);
      const mastered = mastery.filter((m) => num(m.mastery) >= 85).map((m) => m.name);
      const needReview = mastery.filter((m) => num(m.mastery) < 70).sort((a, b) => num(a.mastery) - num(b.mastery)).map((m) => m.name);

      // مستوى النشاط: أيام نشاط مختلفة خلال الأسبوع
      const activeDays = new Set<string>();
      for (const w of weekWatches) activeDays.add(new Date(w.at || 0).toISOString().slice(0, 10));
      for (const a of exThisWeek) activeDays.add(new Date(a.submittedAt || a.gradedAt || 0).toISOString().slice(0, 10));
      for (const s of hwThisWeek) activeDays.add(new Date(s.submittedAt || 0).toISOString().slice(0, 10));
      const lastActive = [...watches.filter((w: any) => String(w.studentId) === sid).map((w: any) => +new Date(w.at || 0)), ...myAttempts.map((a: any) => +new Date(a.submittedAt || a.gradedAt || 0))].sort((a, b) => b - a)[0] || null;
      const inactiveDays = lastActive ? Math.floor((now - lastActive) / DAY) : null;

      // الحصص المباشرة
      const meetingsAttended = meetings.filter((m: any) => +new Date(m.startsAt) >= weekStart && (m.attendance || []).some((a: any) => String(a.studentId) === sid)).length;

      // المقارنة بأدائه هو (مش بالطلاب التانيين)
      const comparison = [
        { label: "الدروس المكتملة", labelEn: "Lessons completed", now: lessonsThisWeek, before: lessonsPrevWeek, change: pctChange(lessonsThisWeek, lessonsPrevWeek) },
        { label: "الواجبات المسلّمة", labelEn: "Homework handed in", now: hwThisWeek.length, before: hwPrevWeek.length, change: pctChange(hwThisWeek.length, hwPrevWeek.length) },
        { label: "متوسط الامتحانات", labelEn: "Exam average", now: avg(exThisWeek), before: avg(exPrevWeek), change: pctChange(avg(exThisWeek), avg(exPrevWeek)) },
        { label: "متوسط الدرجات (٣٠ يوم)", labelEn: "Average mark (30 days)", now: avg(gradesMonth.map((g: any) => ({ score: g.score, maxScore: g.max }))), before: avg(gradesBefore.map((g: any) => ({ score: g.score, maxScore: g.max }))), change: pctChange(avg(gradesMonth.map((g: any) => ({ score: g.score, maxScore: g.max }))), avg(gradesBefore.map((g: any) => ({ score: g.score, maxScore: g.max })))) },
      ].filter((c) => c.now != null || c.before != null);

      // توصيات عملية لولي الأمر
      const recommendations: string[] = [];
      const recommendationsEn: string[] = [];
      const rec = (ar: string, en: string) => { recommendations.push(ar); recommendationsEn.push(en); };
      if (overdue.length) rec(
        `تابع ${overdue.length} واجب متأخر مع ابنك النهاردة (${overdue.slice(0, 2).map((a: any) => a.title).join(" • ")}).`,
        `Sit with your child on ${overdue.length} overdue homework today (${overdue.slice(0, 2).map((a: any) => a.title).join(" • ")}).`);
      if (lessonsThisWeek === 0) rec("مفيش دروس اتكملت الأسبوع ده — اتفق معاه على وقت ثابت للمذاكرة.", "No lessons were finished this week — agree a fixed study time with them.");
      if (inactiveDays != null && inactiveDays >= 4) rec(
        `بقاله ${inactiveDays} يوم مش نشط على المنصة — اسأله لو محتاج مساعدة في حاجة.`,
        `They have been inactive on the platform for ${inactiveDays} days — ask whether they need help with anything.`);
      if (needReview.length) rec(
        `راجع معاه الموضوعات دي: ${needReview.slice(0, 3).join(" • ")}.`,
        `Review these topics with them: ${needReview.slice(0, 3).join(" • ")}.`);
      if (avg(exThisWeek) != null && avg(exThisWeek)! < 60) rec("نتايج الامتحانات ضعيفة — اتفق مع المدرس على مراجعة إضافية.", "The exam results are weak — agree an extra revision session with the teacher.");
      if (!recommendations.length) rec("كل حاجة ماشية كويس — شجّعه يكمل بنفس الالتزام.", "Everything is going well — encourage them to keep it up.");

      // خطة الأسبوع الجاي
      const upcomingExams = exams
        .filter((x: any) => myCourseIds.includes(String(x.courseId)) && !myAttempts.some((a: any) => String(a.examId) === String(x._id)))
        .map((x: any) => ({ title: x.title, course: courseTitle.get(String(x.courseId)) || "" }))
        .slice(0, 5);
      const upcomingAssignments = myAssignments
        .filter((a: any) => !submittedIds.has(String(a._id)))
        .map((a: any) => ({ title: a.title, dueAt: a.dueAt }))
        .slice(0, 5);
      const nextLessons = myEnrolls
        .flatMap((e: any) => {
          const c = courses.find((x: any) => String(x._id) === String(e.courseId));
          const completed = new Set((e.completedLessons || []).map(String));
          return (c?.lessons || []).filter((l: any) => !completed.has(String(l._id))).map((l: any) => ({ title: l.title, course: c?.title || "" }));
        })
        .slice(0, 5);

      const teacherNotes = notes
        .filter((n: any) => String(n.studentId) === sid)
        .slice(0, 3)
        .map((n: any) => ({ kind: n.kind, body: n.body, authorName: n.authorName || "", at: n.createdAt }));

      return {
        studentId: sid,
        name: st.name,
        grade: st.grade,
        week: {
          lessonsCompleted: lessonsThisWeek,
          planCommitment: commitment,
          homeworkSubmitted: hwThisWeek.length,
          homeworkLate: lateThisWeek,
          homeworkOverdue: overdue.length,
          examsTaken: exThisWeek.length,
          avgScore: avg(exThisWeek),
          meetingsAttended,
          activeDays: activeDays.size,
          inactiveDays,
        },
        mastery: { mastered: mastered.slice(0, 6), needReview: needReview.slice(0, 6), skillsMeasured: mastery.length },
        comparison,
        recommendations,
        recommendationsEn,
        nextWeek: { upcomingExams, upcomingAssignments, nextLessons, teacherNotes },
      };
    });

    return ok({
      from: new Date(weekStart).toISOString(),
      to: new Date(now).toISOString(),
      settings: { sections: settings.sections, enabled: settings.enabled, note: settings.note },
      children,
    });
  });
}
