import { M } from "./models";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";
import { runAs } from "./tenant";

/**
 * نظام الإنقاذ المبكر — Early Intervention & Student Rescue System
 * بيحلّل نشاط الطالب ويطلّع درجة خطورة بقواعد قابلة للتخصيص من إدارة الأكاديمية،
 * وبيعمل حالات متابعة (Student Case) بإجراءات وقياس نتيجة بعد التدخل.
 * مفيش أي رسالة خارجية بتتبعت تلقائيًا: النظام بيقترح، والمسؤول هو اللي ينفّذ.
 */

const DAY = 864e5;
/**
 * تنظيف الإعدادات القديمة اللي اتخزنت بالغلط في المجموعة العامة (Setting).
 * النسخة القديمة مكانتش مربوطة بأكاديمية، فمينفعش تتحوّل لأكاديمية معينة —
 * بنحذفها مرة واحدة عشان مفيش أكاديمية تقراها، وكل أكاديمية تبدأ بإعداداتها الافتراضية.
 */
export async function cleanupLegacyGlobalSettings() {
  const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };
  const keys = ["rescue.config", "rescue.lastScan", "parent.report"];
  try {
    await runAs(admin, async () => {
      for (const key of keys) {
        await (M.Setting as any).deleteOne({ key });
      }
    });
  } catch {}
}

/** حفظ إعدادات الأكاديمية: تحديث لو موجود وإنشاء لو مش موجود (عشان tenantId بيتحدد عند الإنشاء) */
async function saveTenantSetting(key: string, value: any) {
  const existing: any = await M.TenantSetting.findOne({ key }).select("_id").lean();
  if (existing) await M.TenantSetting.updateOne({ _id: existing._id }, { $set: { value } });
  else await M.TenantSetting.create({ key, value });
}

const isId = (v: any) => /^[a-f\d]{24}$/i.test(String(v || ""));
const num = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export const DEFAULT_RULES = [
  { key: "inactive_days", label: "مفيش دخول من فترة", weight: 25, enabled: true, params: { days: 7 }, sort: 10 },
  { key: "missing_assignments", label: "واجبات متسلّمهاش", weight: 20, enabled: true, params: { count: 2 }, sort: 20 },
  { key: "unattempted_exams", label: "امتحانات مدخلهاش", weight: 15, enabled: true, params: { count: 1 }, sort: 30 },
  { key: "low_progress", label: "نسبة إكمال الكورس قليلة", weight: 15, enabled: true, params: { pct: 30 }, sort: 40 },
  { key: "grade_drop", label: "درجاته بتنزل", weight: 20, enabled: true, params: { points: 10 }, sort: 50 },
  { key: "repeated_fail", label: "رسب في نفس الامتحان أكتر من مرة", weight: 20, enabled: true, params: { times: 2 }, sort: 60 },
  { key: "absence", label: "غياب متكرر", weight: 15, enabled: true, params: { count: 3 }, sort: 70 },
];

export const DEFAULT_LEVELS = [
  { key: "watch", label: "يحتاج متابعة", min: 20 },
  { key: "declining", label: "معرض للتراجع", min: 45 },
  { key: "urgent", label: "يحتاج تدخل عاجل", min: 70 },
];

const SEVERITY_LABEL: Record<string, string> = {
  watch: "يحتاج متابعة",
  declining: "معرض للتراجع",
  urgent: "يحتاج تدخل عاجل",
};

const ACTION_KINDS = [
  { key: "remind_student", label: "تذكير للطالب" },
  { key: "assign_teacher", label: "تكليف المدرس بالمتابعة" },
  { key: "notify_parent", label: "تنبيه لولي الأمر" },
  { key: "review_lesson", label: "اقتراح مراجعة درس معين" },
  { key: "redo_questions", label: "إعادة حل مجموعة أسئلة" },
  { key: "catchup_plan", label: "خطة تعويض للدروس المتأخرة" },
  { key: "schedule_followup", label: "تحديد موعد متابعة جديد" },
];

/** إعدادات الأكاديمية: قواعد التقييم + حدود المستويات (بتتحفظ في Setting) */
async function loadConfig() {
  await cleanupLegacyGlobalSettings();
  const doc: any = await M.TenantSetting.findOne({ key: "rescue.config" }).lean();
  const rules: any[] = Array.isArray(doc?.value?.rules) && doc.value.rules.length ? doc.value.rules : DEFAULT_RULES;
  const levels: any[] = Array.isArray(doc?.value?.levels) && doc.value.levels.length ? doc.value.levels : DEFAULT_LEVELS;
  const autoCreate = doc?.value?.autoCreate !== false;
  return { rules, levels, autoCreate };
}

function severityFor(score: number, levels: any[]) {
  const sorted = [...levels].sort((a, b) => num(b.min) - num(a.min));
  for (const l of sorted) if (score >= num(l.min)) return l.key;
  return "normal";
}

/** بيحسب إشارات الخطر لكل طالب في الأكاديمية */
async function computeSignals() {
  const [students, courses, enrollments, assignments, submissions, exams, attempts, grades, attendance, cohorts] = await Promise.all([
    M.Student.find({ status: { $ne: "left" } }).select("name lastSeenAt cohortIds grade").lean() as any,
    M.Course.find({}).select("title lessons").lean() as any,
    M.Enrollment.find({}).select("studentId courseId completedLessons progressPct").lean() as any,
    M.Assignment.find({}).select("courseId title dueAt").lean() as any,
    M.Submission.find({}).select("assignmentId studentId submittedAt").lean() as any,
    M.Exam.find({ published: true }).select("courseId title").lean() as any,
    M.ExamAttempt.find({}).select("examId studentId score maxScore submittedAt").lean() as any,
    M.Grade.find({}).select("studentId courseId score max date").lean() as any,
    M.Attendance.find({}).select("studentId courseId status date").lean() as any,
    M.Cohort.find({}).select("name studentIds courseId").lean() as any,
  ]);

  const now = Date.now();
  const byStudent = new Map<string, any>();

  const courseLessons = new Map<string, number>();
  for (const c of courses) courseLessons.set(String(c._id), (c.lessons || []).length);

  const courseTitle = new Map<string, string>();
  for (const c of courses) courseTitle.set(String(c._id), String(c.title || ""));

  const cohortOf = new Map<string, string>();
  for (const g of cohorts) for (const sid of g.studentIds || []) if (!cohortOf.has(String(sid))) cohortOf.set(String(sid), String(g.name || ""));

  const enrolledCourses = new Map<string, string[]>();
  for (const e of enrollments) {
    const sid = String(e.studentId);
    if (!enrolledCourses.has(sid)) enrolledCourses.set(sid, []);
    enrolledCourses.get(sid)!.push(String(e.courseId));
  }

  const subSet = new Set(submissions.map((s: any) => `${s.assignmentId}:${s.studentId}`));
  const attemptByExam = new Map<string, any[]>();
  for (const a of attempts) {
    const k = `${a.examId}:${a.studentId}`;
    if (!attemptByExam.has(k)) attemptByExam.set(k, []);
    attemptByExam.get(k)!.push(a);
  }

  const gradesByStudent = new Map<string, any[]>();
  for (const g of grades) {
    const sid = String(g.studentId);
    if (!gradesByStudent.has(sid)) gradesByStudent.set(sid, []);
    gradesByStudent.get(sid)!.push(g);
  }

  const attendanceByStudent = new Map<string, any[]>();
  for (const a of attendance) {
    const sid = String(a.studentId);
    if (!attendanceByStudent.has(sid)) attendanceByStudent.set(sid, []);
    attendanceByStudent.get(sid)!.push(a);
  }

  for (const st of students) {
    const sid = String(st._id);
    const myCourses = enrolledCourses.get(sid) || [];
    const myEnrolls = enrollments.filter((e: any) => String(e.studentId) === sid);
    const progressPct = myEnrolls.length
      ? Math.round(myEnrolls.reduce((sum: number, e: any) => sum + num(e.progressPct), 0) / myEnrolls.length)
      : 0;

    const missingAssignments = assignments.filter((a: any) => {
      if (!myCourses.includes(String(a.courseId))) return false;
      if (!a.dueAt || new Date(a.dueAt).getTime() > now) return false;
      return !subSet.has(`${a._id}:${sid}`);
    }).length;

    const unattemptedExams = exams.filter((x: any) => myCourses.includes(String(x.courseId)) && !attemptByExam.has(`${x._id}:${sid}`)).length;

    const myGrades = (gradesByStudent.get(sid) || [])
      .filter((g: any) => g.date)
      .sort((a: any, b: any) => String(a.date).localeCompare(String(b.date)));
    let gradeDrop = 0;
    if (myGrades.length >= 4) {
      const half = Math.floor(myGrades.length / 2);
      const avg = (arr: any[]) => arr.reduce((s, g) => s + (num(g.score) / (num(g.max) || 100)) * 100, 0) / (arr.length || 1);
      gradeDrop = Math.round(avg(myGrades.slice(0, half)) - avg(myGrades.slice(half)));
    }

    let repeatedFail = 0;
    for (const [, list] of attemptByExam) {
      const mine = list.filter((a: any) => String(a.studentId) === sid);
      if (mine.length >= 2 && mine.every((a: any) => num(a.maxScore) > 0 && num(a.score) / num(a.maxScore) < 0.5)) repeatedFail = Math.max(repeatedFail, mine.length);
    }

    const absences = (attendanceByStudent.get(sid) || []).filter((a: any) => {
      const t = a.date ? new Date(a.date).getTime() : NaN;
      const recent = Number.isFinite(t) ? now - t <= 30 * DAY : true;
      return recent && (a.status === "absent" || a.status === "late");
    }).length;

    const inactiveDays = st.lastSeenAt ? Math.floor((now - new Date(st.lastSeenAt).getTime()) / DAY) : 999;

    byStudent.set(sid, {
      studentId: sid,
      name: String(st.name || ""),
      courseId: myCourses[0] ? myCourses[0] : null,
      courseTitle: myCourses[0] ? courseTitle.get(myCourses[0]) || "" : "",
      groupName: cohortOf.get(sid) || "",
      signals: {
        inactiveDays,
        progressPct,
        coursesEnrolled: myCourses.length,
        totalLessons: myCourses.reduce((s, cid) => s + (courseLessons.get(cid) || 0), 0),
        missingAssignments,
        unattemptedExams,
        gradeDrop,
        repeatedFail,
        absences,
        lastSeenAt: st.lastSeenAt || null,
      },
    });
  }
  return byStudent;
}

/** تطبيق القواعد: كل قاعدة بتتفحص بمعاملاتها، والوزن بيتجمع */
function scoreStudent(sig: any, rules: any[]) {
  let score = 0;
  const reasons: string[] = [];
  const reasonsEn: string[] = [];
  const fired: string[] = [];
  for (const r of rules) {
    if (r.enabled === false) continue;
    const p = r.params || {};
    let hit = false;
    let text = "";
    let en = "";
    switch (r.key) {
      case "inactive_days":
        hit = num(sig.inactiveDays) >= num(p.days ?? 7);
        if (hit) { text = `مفيش دخول بقاله ${num(sig.inactiveDays)} يوم`; en = `No sign-in for ${num(sig.inactiveDays)} days`; }
        break;
      case "missing_assignments":
        hit = num(sig.missingAssignments) >= num(p.count ?? 2);
        if (hit) { text = `عنده ${num(sig.missingAssignments)} واجب مش مسلّمه`; en = `${num(sig.missingAssignments)} assignments not submitted`; }
        break;
      case "unattempted_exams":
        hit = num(sig.unattemptedExams) >= num(p.count ?? 1);
        if (hit) { text = `مدخلش ${num(sig.unattemptedExams)} امتحان`; en = `Has not taken ${num(sig.unattemptedExams)} exam(s)`; }
        break;
      case "low_progress":
        hit = num(sig.coursesEnrolled) > 0 && num(sig.progressPct) < num(p.pct ?? 30);
        if (hit) { text = `نسبة إكماله ${num(sig.progressPct)}٪ بس`; en = `Course completion is only ${num(sig.progressPct)}%`; }
        break;
      case "grade_drop":
        hit = num(sig.gradeDrop) >= num(p.points ?? 10);
        if (hit) { text = `درجاته نزلت ${num(sig.gradeDrop)} نقطة`; en = `Grades dropped by ${num(sig.gradeDrop)} points`; }
        break;
      case "repeated_fail":
        hit = num(sig.repeatedFail) >= num(p.times ?? 2);
        if (hit) { text = `رسب ${num(sig.repeatedFail)} مرات في نفس الامتحان`; en = `Failed the same exam ${num(sig.repeatedFail)} times`; }
        break;
      case "absence":
        hit = num(sig.absences) >= num(p.count ?? 3);
        if (hit) { text = `عنده ${num(sig.absences)} غياب/تأخير في آخر شهر`; en = `${num(sig.absences)} absence(s)/late arrival(s) in the last month`; }
        break;
      default:
        break;
    }
    if (hit) {
      score += num(r.weight);
      reasons.push(text || String(r.label || r.key));
      reasonsEn.push(en || String(r.label || r.key));
      fired.push(String(r.key));
    }
  }
  return { score, reasons, reasonsEn, fired };
}

async function tenantName() {
  const t: any = await M.Tenant.findOne({}).select("name").lean();
  return String(t?.name || "");
}

/** تشغيل الفحص: بيحدّث الحالات المفتوحة ويعمل حالات جديدة */
export async function rescueScan(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const { rules, levels } = await loadConfig();
    const byStudent = await computeSignals();
    const out = await upsertCases(byStudent, rules, levels);
    await saveTenantSetting("rescue.lastScan", { at: new Date().toISOString() });
    return ok(out);
  });
}

/** إنشاء/تحديث/قفل الحالات حسب الدرجات — بتستخدمها الفحص اليدوي والفحص التلقائي */
async function upsertCases(byStudent: Map<string, any>, rules: any[], levels: any[]) {
  const openCases: any[] = await M.RescueCase.find({ status: { $in: ["open", "in_progress"] } }).lean() as any[];
  const openByStudent = new Map<string, any>();
  for (const c of openCases) openByStudent.set(String(c.studentId), c);

  const academy = await tenantName();
  let created = 0;
  let updated = 0;
  let closed = 0;
  const now = new Date();

  for (const [sid, s] of byStudent) {
    const { score, reasons, reasonsEn } = scoreStudent(s.signals, rules);
    const severity = severityFor(score, levels);
    const existing = openByStudent.get(sid);

    if (severity === "normal") {
      if (existing && existing.status !== "dismissed") {
        const outcome = { ...(existing.outcome || {}), autoResolvedAt: now.toISOString(), note: "المؤشرات رجعت طبيعية" };
        const history = [...(existing.history || []), { at: now, kind: "auto_resolved", text: "الحالة اتقفلت تلقائيًا: المؤشرات رجعت طبيعية", byName: "النظام" }];
        await M.RescueCase.updateOne({ _id: existing._id }, { $set: { status: "resolved", resolvedAt: now, outcome, history } });
        closed++;
      }
      continue;
    }

    if (existing) {
      const changed = Number(existing.score) !== score || String(existing.severity) !== severity;
      const history = changed
        ? [...(existing.history || []), { at: now, kind: "rescan", text: `إعادة فحص: الخطورة بقت «${SEVERITY_LABEL[severity] || severity}» (${score})`, byName: "النظام" }]
        : existing.history || [];
      await M.RescueCase.updateOne({ _id: existing._id }, { $set: { score, severity, reasons, reasonsEn, signals: s.signals, lastScanAt: now, history } });
      updated++;
      continue;
    }

    await M.RescueCase.create({
      studentId: sid,
      studentName: s.name,
      courseId: s.courseId,
      courseTitle: s.courseTitle,
      groupName: s.groupName,
      type: "engagement",
      score,
      severity,
      reasons,
      reasonsEn,
      signals: s.signals,
      detectedAt: now,
      lastScanAt: now,
      status: "open",
      history: [{ at: now, kind: "detected", text: `اتكشفت الحالة (${SEVERITY_LABEL[severity] || severity}) — الأكاديمية: ${academy}`, byName: "النظام" }],
    });
    created++;
  }

  return { scanned: byStudent.size, created, updated, closed, rulesUsed: rules.filter((r) => r.enabled !== false).length };
}

/** لوحة الإنقاذ: الإحصائيات + الحالات + الإعدادات في رد واحد */
export async function rescueDashboard(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const { rules, levels } = await loadConfig();
    // فحص تلقائي: لو آخر فحص عدّى ٦ ساعات بنفحص قبل ما نعرض اللوحة (بيتخطى أي خطأ بهدوء)
    let autoScan: any = null;
    try {
      const last: any = await M.TenantSetting.findOne({ key: "rescue.lastScan" }).lean();
      const lastAt = last?.value?.at ? new Date(last.value.at).getTime() : 0;
      if (Date.now() - lastAt > 6 * 3600e3) {
        autoScan = await upsertCases(await computeSignals(), rules, levels);
        await saveTenantSetting("rescue.lastScan", { at: new Date().toISOString() });
      }
    } catch {}
    const cases: any[] = await M.RescueCase.find({}).sort({ detectedAt: -1 }).limit(300).lean() as any[];
    const now = Date.now();

    const openCases = cases.filter((c) => c.status === "open" || c.status === "in_progress");
    const resolved = cases.filter((c) => c.status === "resolved");
    const resolvedWithOutcome = resolved.filter((c) => c.outcome?.improved !== undefined);
    const improved = resolvedWithOutcome.filter((c) => c.outcome?.improved === true).length;
    const handleTimes = resolved
      .filter((c) => c.resolvedAt && c.detectedAt)
      .map((c) => (new Date(c.resolvedAt).getTime() - new Date(c.detectedAt).getTime()) / DAY);

    const byCourse = new Map<string, number>();
    for (const c of openCases) {
      const k = c.courseTitle || "من غير كورس";
      byCourse.set(k, (byCourse.get(k) || 0) + 1);
    }

    const stats = {
      atRisk: new Set(openCases.filter((c) => c.severity !== "watch").map((c) => String(c.studentId))).size,
      needsFollowUp: new Set(openCases.map((c) => String(c.studentId))).size,
      newCases: cases.filter((c) => now - new Date(c.detectedAt).getTime() <= 7 * DAY).length,
      open: cases.filter((c) => c.status === "open").length,
      inProgress: cases.filter((c) => c.status === "in_progress").length,
      resolved: resolved.length,
      avgHandleDays: handleTimes.length ? Math.round((handleTimes.reduce((a, b) => a + b, 0) / handleTimes.length) * 10) / 10 : null,
      successRate: resolvedWithOutcome.length ? Math.round((improved / resolvedWithOutcome.length) * 100) : null,
      byCourse: [...byCourse.entries()].map(([course, count]) => ({ course, count })).sort((a, b) => b.count - a.count).slice(0, 8),
    };

    return ok({
      stats,
      cases: cases.slice(0, 100),
      rules,
      levels,
      actions: ACTION_KINDS,
      severityLabels: SEVERITY_LABEL,
      autoScan,
    });
  });
}

/** إعدادات القواعد: قراءة وتعديل */
export async function rescueRules(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    if (ctx.method === "PATCH") {
      const body = ctx.body || {};
      const incoming = Array.isArray(body.rules) ? body.rules : null;
      if (incoming) {
        const clean = incoming
          .filter((r: any) => r && DEFAULT_RULES.some((d) => d.key === r.key))
          .map((r: any) => ({
            key: String(r.key),
            label: String(r.label || DEFAULT_RULES.find((d) => d.key === r.key)?.label || r.key),
            weight: Math.max(0, Math.min(100, num(r.weight))),
            enabled: r.enabled !== false,
            params: typeof r.params === "object" && r.params ? r.params : {},
            sort: num(r.sort) || 100,
          }));
        if (!clean.length) return err("NO_VALID_RULES", 400);
        const levels = Array.isArray(body.levels) && body.levels.length
          ? body.levels
              .filter((l: any) => l && l.key)
              .map((l: any) => ({ key: String(l.key), label: String(l.label || SEVERITY_LABEL[l.key] || l.key), min: Math.max(0, Math.min(100, num(l.min))) }))
          : DEFAULT_LEVELS;
        await saveTenantSetting("rescue.config", { rules: clean, levels, autoCreate: body.autoCreate !== false });
        return ok({ rules: clean, levels });
      }
      return err("RULES_REQUIRED", 400);
    }
    const cfg = await loadConfig();
    return ok({ ...cfg, actions: ACTION_KINDS, severityLabels: SEVERITY_LABEL, defaults: DEFAULT_RULES });
  });
}

/** حالة واحدة: تفاصيل + تحديث (إجراء/مسؤول/حالة/نتيجة) */
export async function rescueCase(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    if (!isId(id)) return err("NOT_FOUND", 404);
    const doc: any = await M.RescueCase.findById(id);
    if (!doc) return err("NOT_FOUND", 404);

    if (ctx.method === "PATCH") {
      const b = ctx.body || {};
      const now = new Date();
      const history = [...(doc.history || [])];
      const actor = String((ctx.user as any)?.name || "المسؤول");

      if (b.action && ACTION_KINDS.some((a) => a.key === b.action)) {
        const label = ACTION_KINDS.find((a) => a.key === b.action)!.label;
        history.push({ at: now, kind: "action", text: `إجراء: ${label}${b.actionNote ? ` — ${String(b.actionNote).slice(0, 300)}` : ""}`, byName: actor });
        if (doc.status === "open") doc.status = "in_progress";
      }
      if (b.actionRequired !== undefined) doc.actionRequired = String(b.actionRequired).slice(0, 500);
      if (b.ownerName !== undefined) doc.ownerName = String(b.ownerName).slice(0, 120);
      if (b.status && ["open", "in_progress", "resolved", "dismissed"].includes(b.status)) {
        doc.status = b.status;
        if (b.status === "resolved") doc.resolvedAt = now;
        history.push({ at: now, kind: "status", text: `حالة المتابعة: ${b.status}`, byName: actor });
      }
      if (b.outcome && typeof b.outcome === "object") {
        const o = b.outcome;
        doc.outcome = {
          ...(doc.outcome || {}),
          assignmentsSubmitted: o.assignmentsSubmitted === true,
          backToLessons: o.backToLessons === true,
          gradeDelta: num(o.gradeDelta),
          stillNeedsHelp: o.stillNeedsHelp === true,
          improved: o.improved === true,
          note: String(o.note || "").slice(0, 500),
          checkedAt: now.toISOString(),
        };
        history.push({ at: now, kind: "outcome", text: `قياس نتيجة التدخل: ${o.improved ? "اتحسن" : "لسه محتاج متابعة"}`, byName: actor });
      }
      doc.history = history;
      await doc.save();
      return ok({ case: doc });
    }

    return ok({ case: doc, actions: ACTION_KINDS, severityLabels: SEVERITY_LABEL });
  });
}
