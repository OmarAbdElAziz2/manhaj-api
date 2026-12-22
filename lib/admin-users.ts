import { M } from "./models";
import { connect } from "./db";
import { runAs } from "./tenant";
import { requireUser, ok, err, isId, type Ctx } from "./api-core";

const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };

/**
 * حذف مستخدم من السوبر بانل.
 * - cascade=1: يحذف سجل الطالب والتسجيلات والمحاولات والمشاهدات المرتبطة.
 * - لو عليه مدفوعات/فواتير مدفوعة → ممنوع الحذف، والبديل أرشفة (active=false) عشان السجل المالي مايضيعش.
 */
export async function adminDeleteUser(ctx: Ctx, id: string) {
  await connect();
  const me = await requireUser();
  if (!me || me.role !== "platform_admin") return err("FORBIDDEN", 403);
  if (!isId(id)) return err("NOT_FOUND", 404);
  const cascade = String(ctx.query.get("cascade") || "") === "1";

  return runAs(admin, async () => {
    let user: any = await M.User.findById(id).lean();
    if (!user) {
      // ممكن اللي جاي يكون id طالب مش مستخدم — بنجيب المستخدم المرتبط
      const stu: any = await M.Student.findById(id).lean();
      if (stu) user = await M.User.findOne({ studentId: stu._id }).lean();
    }
    if (!user) return err("NOT_FOUND", 404);

    const paidPayments = await M.Payment.countDocuments({ studentId: user.studentId, status: "paid" });
    const paidInvoices = await M.Invoice.countDocuments({ studentId: user.studentId, status: "paid" });
    if (user.studentId && (paidPayments > 0 || paidInvoices > 0)) {
      return err("HAS_PAYMENTS", 409, {
        hint: "المستخدم ده عليه مدفوعات/فواتير مدفوعة — مينفعش يتمسح. اعمله أرشفة بدل الحذف.",
        canArchive: true,
      });
    }

    const removed: Record<string, number> = {};
    if (cascade && user.studentId) {
      const sid = user.studentId;
      removed.enrollments = (await M.Enrollment.deleteMany({ studentId: sid })).deletedCount || 0;
      removed.attempts = (await M.ExamAttempt.deleteMany({ studentId: sid })).deletedCount || 0;
      removed.watchEvents = (await M.WatchEvent.deleteMany({ studentId: sid })).deletedCount || 0;
      removed.submissions = (await M.Submission.deleteMany({ studentId: sid })).deletedCount || 0;
      removed.behaviorPoints = (await (M as any).BehaviorPoint.deleteMany({ studentId: sid })).deletedCount || 0;
      removed.students = (await M.Student.deleteMany({ _id: sid })).deletedCount || 0;
    }
    await (M.Session as any).deleteMany({ userId: user._id });
    removed.users = (await M.User.deleteMany({ _id: user._id })).deletedCount || 0;

    await (M as any).ActivityLog.create({
      tenantId: user.tenantId || null,
      actorUserId: me.uid,
      action: "admin.user.delete",
      entity: "user",
      entityId: user._id,
      meta: { email: user.email, role: user.role, cascade, removed },
      at: new Date(),
    });

    return ok({ deleted: true, removed });
  });
}

/** أرشفة بديلة: بتقفل الحساب من غير ما تمسح أي سجل */
export async function adminArchiveUser(ctx: Ctx, id: string) {
  await connect();
  const me = await requireUser();
  if (!me || me.role !== "platform_admin") return err("FORBIDDEN", 403);
  if (!isId(id)) return err("NOT_FOUND", 404);
  return runAs(admin, async () => {
    const user: any = await M.User.findByIdAndUpdate(id, { $set: { active: false, archivedAt: new Date() } }, { new: true }).lean();
    if (!user) return err("NOT_FOUND", 404);
    await (M as any).ActivityLog.create({
      tenantId: user.tenantId || null, actorUserId: me.uid, action: "admin.user.archive",
      entity: "user", entityId: user._id, meta: { email: user.email }, at: new Date(),
    });
    return ok({ archived: true });
  });
}
