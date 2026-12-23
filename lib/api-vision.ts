import { M } from "./models";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";
import { connect } from "./db";
import { runAs } from "./tenant";
import { PROVIDERS, activeProvider, providerReady } from "./providers";

/** الدروس اللي بتظهر لجمهور (زائر/طالب/ولي أمر) = المنشور بس. لوحة المدرس بتعدّ الكل. */
const publicLessons = (c: any) => ((c?.lessons ?? []) as any[]).filter((l: any) => l.published === true);

/**
 * تصحيح ورقة بالقلم من صورة. الواجهة كاملة، والتنفيذ الحقيقي محتاج مزود رؤية.
 * بدون مفتاح: بيرجّع نتيجة محاكاة موسومة بوضوح، والمدرس لازم يعتمدها.
 */
export async function gradeSheet(ctx: Ctx, submissionId: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const sub = await M.Submission.findById(submissionId);
    if (!sub) return err("NOT_FOUND", 404);
    if (!sub.images?.length) return err("NO_IMAGES", 409);
    const provider = activeProvider(process.env.AI_PROVIDER);
    const visionCapable = provider.capabilities.includes("vision");
    const ready = providerReady(provider);

    if (visionCapable && ready) {
      // العقد: POST /v1/vision/grade {images, questions, rubric} → {marks[], confidence}
      const res = await fetch(`${process.env.AI_BASE_URL || "https://api.example.invalid"}/v1/vision/grade`, {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${process.env[provider.keyEnv]}` },
        body: JSON.stringify({ images: sub.images, submissionId: String(sub._id) }),
      }).then((r) => r.json()).catch(() => null);
      if (res?.marks) {
        sub.set("autoGrade", { marks: res.marks, confidence: res.confidence ?? 0, model: provider.model, mode: "model", at: new Date() });
        sub.markModified("autoGrade");
        await sub.save();
        return ok({ submission: sub, mode: "model" });
      }
    }

    // محاكاة محلية: علامات مقترحة من عدد الصور، موسومة إنها محاكاة
    const marks = sub.images.map((_, i) => Math.min(10, 6 + (i % 4)));
    sub.set("autoGrade", { marks, confidence: 0, model: "simulation", mode: "simulated", at: new Date() });
    sub.markModified("autoGrade");
    await sub.save();
    return ok({
      submission: sub, mode: "simulated",
      note: "تصحيح محاكاة — مفيش مزود رؤية مضبوط. اعتمد العلامات يدويًا. للتفعيل: مفتاح GEMINI_API_KEY أو OPENAI_API_KEY مع AI_PROVIDER.",
      providers: PROVIDERS.filter((p) => p.capabilities.includes("vision")).map((p) => ({ id: p.id, ready: providerReady(p), note: p.note })),
    });
  });
}

/** المدرس يعتمد أو يعدّل العلامات المقترحة */
export async function acceptAutoGrade(ctx: Ctx, submissionId: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const sub = await M.Submission.findById(submissionId);
    if (!sub) return err("NOT_FOUND", 404);
    if (!sub.autoGrade?.marks?.length) return err("NO_AUTO_GRADE", 409);
    const mark = ctx.body.mark ?? sub.autoGrade.marks.reduce((a, b) => a + b, 0);
    sub.mark = mark; sub.comment = ctx.body.comment ?? "معتمد من التصحيح الآلي"; sub.gradedAt = new Date(); sub.status = "graded";
    await sub.save();
    return ok({ submission: sub });
  });
}

/** صفحة هبوط لكل كورس: بيانات عامة بدون تسجيل */
export async function publicCourse(ctx: Ctx, courseId: string) {
  await connect();
  const admin = { tenantId: null, userId: "public", role: "platform_admin" as const };
  const slug = ctx.query.get("tenant") || "";
  let tenantId: string | null = null;
  if (slug) {
    const t: any = await runAs(admin, () => M.Tenant.findOne({ slug }).lean());
    if (!t) return err("TENANT_NOT_FOUND", 404);
    tenantId = String(t._id);
  } else {
    const anyCourse: any = await runAs(admin, () => M.Course.findById(courseId).lean());
    if (!anyCourse) return err("NOT_FOUND", 404);
    tenantId = String(anyCourse.tenantId);
  }
  return runAs({ tenantId, userId: "public", role: "student" }, async () => {
    const c: any = await M.Course.findById(courseId).lean();
    if (!c || !c.published) return err("NOT_FOUND", 404);
    const exams = await M.Exam.countDocuments({ courseId, published: true });
    const pub = publicLessons(c);
    return ok({
      course: {
        id: c._id, title: c.title, subtitle: c.subtitle, price: c.price, monthlyPrice: c.monthlyPrice || 0, grade: c.grade, subject: c.subject,
        chapters: (c.chapters ?? []).map((ch: any) => ({
          title: ch.title,
          units: (c.units ?? []).filter((u: any) => String(u.chapterId) === String(ch._id)).map((u: any) => ({
            title: u.title,
            lessons: pub.filter((l: any) => String(l.unitId) === String(u._id)).map((l: any) => ({ title: l.title, free: !!l.free, durationSec: l.durationSec })),
          })),
        })),
        exams,
        freeLessons: pub.filter((l: any) => l.free).length,
        // قايمة الدروس المسطّحة: الصفحة العامة بتحسب منها العدد لو مفيش أبواب — المنشور بس
        lessons: pub.map((l: any) => ({
          id: String(l._id), title: l.title, free: !!l.free,
          durationSec: l.durationSec || 0, unitId: l.unitId ? String(l.unitId) : null, kind: l.kind || null,
        })),
        lessonCount: pub.length,
      },
    });
  });
}

export async function publicCourses(ctx: Ctx) {
  await connect();
  const admin = { tenantId: null, userId: "public", role: "platform_admin" as const };
  const slug = ctx.query.get("tenant") || "";
  if (!slug) return err("TENANT_REQUIRED", 400);
  const t: any = await runAs(admin, () => M.Tenant.findOne({ slug }).lean());
  if (!t) return err("TENANT_NOT_FOUND", 404);
  const tenantId = String(t._id);
  return runAs({ tenantId, userId: "public", role: "student" }, async () => {
    const items: any[] = await M.Course.find({ published: true }).lean() as any[];
    return ok({
      tenant: {
        slug: t.slug, name: t.name, theme: t.theme, kind: t.kind ?? "teacher",
        brandColor: t.site?.brandColor ?? null,
        site: t.site?.published ? {
          published: true, sections: t.site.sections ?? null,
          content: t.site.content ?? null, brandColor: t.site.brandColor ?? null,
        } : null,
      },
      courses: items.map((c) => ({
        id: c._id, title: c.title, subtitle: c.subtitle, price: c.price, grade: c.grade, subject: c.subject,
        lessons: publicLessons(c).length, freeLessons: publicLessons(c).filter((l: any) => l.free).length,
      })),
    });
  });
}

/** صفحة المدرس العامة: بياناته، كورساته، مسابقاته، وأرقامه الحقيقية */
export async function publicTeacher(ctx: Ctx) {
  await connect();
  const admin = { tenantId: null, userId: "public", role: "platform_admin" as const };
  const slug = ctx.query.get("tenant") || "";
  if (!slug) return err("TENANT_REQUIRED", 400);
  const t: any = await runAs(admin, () => (M.Tenant as any).findOne({ slug }).lean());
  if (!t) return err("TENANT_NOT_FOUND", 404);
  const tenantId = String(t._id);
  return runAs({ tenantId, userId: "public", role: "student" }, async () => {
    const courses: any[] = await M.Course.find({ published: true }).lean() as any[];
    const contests: any[] = await M.Contest.find({ published: { $ne: false } }).sort({ startsAt: -1 }).lean() as any[];
    const students = await M.Student.countDocuments({});
    const teacher: any = await M.User.findOne({ role: "teacher" }).lean();
    return ok({
      tenant: {
        slug: t.slug, name: t.name, kind: t.kind ?? "teacher", theme: t.theme,
        teacherName: teacher?.name ?? null, teacherPhone: null,
        site: t.site?.published ? { content: t.site.content ?? null, brandColor: t.site.brandColor ?? null } : null,
      },
      stats: { courses: courses.length, students, contests: contests.length },
      courses: courses.map((c) => ({
        id: c._id, title: c.title, subtitle: c.subtitle, price: c.price, grade: c.grade,
        lessons: publicLessons(c).length, freeLessons: publicLessons(c).filter((l: any) => l.free).length,
      })),
      contests: contests.map((c) => ({
        id: String(c._id), title: c.title, description: c.description, prize: c.prize,
        startsAt: c.startsAt, endsAt: c.endsAt, durationMin: c.durationMin,
        questionsCount: (c.questions ?? []).length,
      })),
    });
  });
}
