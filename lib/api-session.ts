import { M } from "./models";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";
import { signSession, setSessionCookie, sessionFromCookies, readSession } from "./auth";

const LIMITS: Record<string, number> = { student: 2, teacher: 3, parent: 2, platform_admin: 5 };

/** حماية مشاركة الحساب: عدد أجهزة/جلسات متزامنة لكل دور، والأقدم بيخرج */
export async function openSession(ctx: { uid: string; tid: string | null; role: any }, ua = "", ip = "") {
  const cap = LIMITS[ctx.role] ?? 2;
  const active = await M.Session.find({ userId: ctx.uid, revokedAt: null }).sort({ at: -1 }).lean() as any[];
  if (active.length >= cap) {
    const toRevoke = active.slice(cap - 1);
    await M.Session.updateMany({ _id: { $in: toRevoke.map((s) => s._id) } }, { $set: { revokedAt: new Date() } });
  }
  const token = signSession({ uid: ctx.uid, tid: ctx.tid, role: ctx.role });
  const payload = readSession(token)!;
  await M.Session.create({ tenantId: ctx.tid, userId: ctx.uid, jti: payload.jti, ua, ip, at: new Date() });
  return token;
}

export async function isRevoked(jti?: string) {
  if (!jti) return false;
  const s = await M.Session.findOne({ jti }).lean() as any;
  return !!s?.revokedAt;
}

export async function sessions(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const u = ctx.user!;
    const list = await M.Session.find({ userId: u.userId }).sort({ at: -1 }).lean() as any[];
    return ok({ sessions: list.map((s) => ({ id: s._id, at: s.at, revoked: !!s.revokedAt, ua: s.ua })), limit: LIMITS[u.role] ?? 2 });
  });
}

export async function revokeSession(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    const u = ctx.user!;
    const s = await M.Session.findById(id);
    if (!s) return err("NOT_FOUND", 404);
    if (String(s.userId) !== String(u.userId) && u.role !== "platform_admin") return err("FORBIDDEN", 403);
    s.revokedAt = new Date(); await s.save();
    return ok({ revoked: true });
  });
}

/* ---------------------------- فيديو تفاعلي ----------------------------- */
export async function lessonCheckpoints(ctx: Ctx, lessonId: string) {
  return inTenant(ctx, async () => {
    const course = await M.Course.findOne({ "lessons._id": lessonId }).lean() as any;
    if (!course) return err("LESSON_NOT_FOUND", 404);
    const lesson = course.lessons.find((l: any) => String(l._id) === String(lessonId));
    return ok({ checkpoints: lesson?.checkpoints ?? [] });
  });
}

export async function setCheckpoints(ctx: Ctx, lessonId: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const course = await M.Course.findOne({ "lessons._id": lessonId });
    if (!course) return err("LESSON_NOT_FOUND", 404);
    const lesson: any = (course.lessons as any).id(lessonId);
    lesson.checkpoints = ctx.body.checkpoints ?? [];
    await course.save();
    return ok({ checkpoints: lesson.checkpoints });
  });
}

/** إجابة نقطة توقف: صح = يكمّل، غلط = يرجع لثانية معينة + يُسجل في التحليلات */
export async function answerCheckpoint(ctx: Ctx, lessonId: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "student")) return err("FORBIDDEN", 403);
    const { atSec, choice } = ctx.body;
    const course = await M.Course.findOne({ "lessons._id": lessonId }).lean() as any;
    if (!course) return err("LESSON_NOT_FOUND", 404);
    const lesson = course.lessons.find((l: any) => String(l._id) === String(lessonId));
    const cp = (lesson?.checkpoints ?? []).find((c: any) => Number(c.atSec) === Number(atSec));
    if (!cp) return err("CHECKPOINT_NOT_FOUND", 404);
    const correct = Number(choice) === Number(cp.answer);
    const user = await M.User.findById(ctx.user!.userId).lean() as any;
    await M.WatchEvent.create({
      studentId: user.studentId, lessonId, positionSec: atSec,
      watchedSec: atSec, completed: false, at: new Date(),
    });
    return ok({ correct, rewindToSec: correct ? null : Math.max(0, atSec - 25), explanation: correct ? null : "ارجع للجزء اللي فات وحاول تاني" });
  });
}
