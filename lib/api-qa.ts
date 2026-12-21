import { M } from "./models";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";

const isId = (v: any) => /^[a-f\d]{24}$/i.test(String(v || ""));

/** أسئلة الطالب نفسه — عشان يشوف تاريخ محادثاته مع المساعد/المدرس */
export async function myQuestions(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const u: any = await M.User.findById(ctx.user!.userId).lean();
    if (!u?.studentId) return ok({ questions: [] });
    const list: any[] = await M.TutorQuestion.find({ studentId: u.studentId }).sort({ at: -1 }).limit(100).lean() as any[];
    const courses: any[] = await M.Course.find({}).select("title lessons").lean() as any[];
    const lessonTitle = (cid: any, lid: any) =>
      ((courses.find((c) => String(c._id) === String(cid))?.lessons) || []).find((l: any) => String(l._id) === String(lid))?.title ?? null;
    return ok({
      questions: list.map((q) => ({ ...q, lessonTitle: lessonTitle(q.courseId, q.lessonId) })),
    });
  });
}

/** رد المدرس على سؤال متصعّد */
export async function answerQuestion(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    if (!isId(id)) return err("NOT_FOUND", 404);
    const answer = String(ctx.body.answer || "").trim();
    if (!answer) return err("ANSWER_REQUIRED", 400);
    const q: any = await M.TutorQuestion.findById(id);
    if (!q) return err("NOT_FOUND", 404);
    q.answer = q.answer ? `${q.answer}\n\n— رد المدرس:\n${answer}` : `— رد المدرس:\n${answer}`;
    q.answered = true;
    q.escalated = false;
    q.answeredBy = ctx.user!.userId;
    q.answeredAt = new Date();
    await q.save();
    return ok({ question: q });
  });
}

/** حذف سؤال من الصندوق (تنظيف) */
export async function dismissQuestion(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    if (!isId(id)) return err("NOT_FOUND", 404);
    await M.TutorQuestion.findByIdAndUpdate(id, { $set: { escalated: false } });
    return ok({ dismissed: true });
  });
}
