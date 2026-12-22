import { M } from "./models";
import { inTenant, ok, err, needRole, isId, type Ctx } from "./api-core";

/** نقاط السلوك: قراءة الإجمالي لكل طالب + إضافة نقاط */
export async function behaviorPoints(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const rows: any[] = await (M.BehaviorPoint as any).find({}).sort({ at: -1 }).lean();
    const students: any[] = await (M.Student as any).find({}).select("name").lean();
    const nameOf = (id: any) => students.find((s) => String(s._id) === String(id))?.name ?? "طالب";
    const totals: Record<string, number> = {};
    for (const r of rows) {
      const k = String(r.studentId);
      totals[k] = (totals[k] || 0) + (r.points || 0);
    }
    return ok({
      totals: students.map((s) => ({ studentId: String(s._id), name: s.name, points: totals[String(s._id)] || 0 }))
        .sort((a, b) => b.points - a.points),
      recent: rows.slice(0, 50).map((r) => ({ ...r, studentName: nameOf(r.studentId) })),
    });
  });
}

export async function awardBehaviorPoints(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const b = ctx.body || {};
    if (!isId(b.studentId)) return err("STUDENT_REQUIRED", 400);
    const delta = Number(b.points ?? 1);
    if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 100) return err("POINTS_INVALID", 400);
    const doc = await (M.BehaviorPoint as any).create({
      tenantId: ctx.user!.tenantId,
      studentId: b.studentId,
      points: Math.round(delta),
      reason: String(b.reason || "مشاركة").slice(0, 120),
      byUserId: ctx.user!.userId,
      at: new Date(),
    });
    const all: any[] = await (M.BehaviorPoint as any).find({ studentId: b.studentId }).lean();
    const total = all.reduce((n, r) => n + (r.points || 0), 0);
    return ok({ point: doc, total }, 201);
  });
}
