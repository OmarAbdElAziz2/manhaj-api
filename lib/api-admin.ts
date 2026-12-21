import { M } from "./models";
import { inTenant, ok, err, type Ctx } from "./api-core";

const isId = (v: any) => /^[a-f\d]{24}$/i.test(String(v || ""));

async function asAdmin(ctx: Ctx) {
  await inTenant(ctx, async () => null);
  if (!ctx.user || ctx.user.role !== "platform_admin") return false;
  return true;
}

/** كل الطلاب على المنصة، بكل الأكاديميات */
export async function adminStudents(ctx: Ctx) {
  if (!(await asAdmin(ctx))) return err("FORBIDDEN", 403);
  return inTenant(ctx, async () => {
    const tenants: any[] = await M.Tenant.find({}).lean() as any[];
    const students: any[] = await M.Student.find({}).lean() as any[];
    const enrs: any[] = await M.Enrollment.find({}).lean() as any[];
    const payments: any[] = await M.Payment.find({ status: "paid" }).lean() as any[];
    const tName = (id: any) => tenants.find((t) => String(t._id) === String(id))?.name ?? "—";
    return ok({
      students: students.map((s) => {
        const mine = enrs.filter((e) => String(e.studentId) === String(s._id));
        const paid = payments.filter((p) => String(p.studentId) === String(s._id)).reduce((n, p) => n + (p.amount || 0), 0);
        return {
          _id: String(s._id), name: s.name, phone: s.phone, email: s.email, grade: s.grade,
          tenantId: String(s.tenantId), tenantName: tName(s.tenantId),
          courses: mine.length, paidTotal: paid / 100,
          progress: mine.length ? Math.round(mine.reduce((n, e) => n + (e.progressPct || 0), 0) / mine.length) : 0,
          createdAt: s.createdAt,
        };
      }),
      count: students.length,
    });
  });
}

/** المدرسون: كل أكاديمية ومدرسها وأرقامها */
export async function adminTeachers(ctx: Ctx) {
  if (!(await asAdmin(ctx))) return err("FORBIDDEN", 403);
  return inTenant(ctx, async () => {
    const tenants: any[] = await M.Tenant.find({}).lean() as any[];
    const users: any[] = await M.User.find({ role: "teacher" }).lean() as any[];
    const students: any[] = await M.Student.find({}).lean() as any[];
    const courses: any[] = await M.Course.find({}).lean() as any[];
    const payments: any[] = await M.Payment.find({ status: "paid" }).lean() as any[];
    return ok({
      teachers: users.map((u) => {
        const tid = String(u.tenantId);
        const t = tenants.find((x) => String(x._id) === tid);
        return {
          _id: String(u._id), name: u.name, email: u.email, phone: u.phone, active: u.active !== false,
          tenantId: tid, tenantName: t?.name ?? "—", tenantSlug: t?.slug ?? "", plan: t?.plan ?? "trial", status: t?.status ?? "trial",
          students: students.filter((s) => String(s.tenantId) === tid).length,
          courses: courses.filter((c) => String(c.tenantId) === tid).length,
          revenue: payments.filter((p) => String(p.tenantId) === tid).reduce((n, p) => n + (p.amount || 0), 0) / 100,
          createdAt: u.createdAt,
        };
      }),
      tenants: tenants.map((t) => ({
        _id: String(t._id), name: t.name, slug: t.slug, plan: t.plan, status: t.status,
        limits: t.limits, students: students.filter((s) => String(s.tenantId) === String(t._id)).length,
        courses: courses.filter((c) => String(c.tenantId) === String(t._id)).length,
        revenue: payments.filter((p) => String(p.tenantId) === String(t._id)).reduce((n, p) => n + (p.amount || 0), 0) / 100,
      })),
    });
  });
}

/** الاشتراكات والأرباح على مستوى المنصة */
export async function adminRevenue(ctx: Ctx) {
  if (!(await asAdmin(ctx))) return err("FORBIDDEN", 403);
  return inTenant(ctx, async () => {
    const payments: any[] = await M.Payment.find({}).sort({ createdAt: -1 }).limit(500).lean() as any[];
    const ledger: any[] = await M.LedgerEntry.find({}).lean() as any[];
    const tenants: any[] = await M.Tenant.find({}).lean() as any[];
    const students: any[] = await M.Student.find({}).lean() as any[];
    const byMonth = new Map<string, { gross: number; commission: number; net: number; count: number }>();
    payments.filter((p) => p.status === "paid").forEach((p) => {
      const k = String(p.createdAt || p.updatedAt || "").slice(0, 7) || "—";
      const row = byMonth.get(k) ?? { gross: 0, commission: 0, net: 0, count: 0 };
      row.gross += (p.amount || 0) / 100;
      row.count += 1;
      byMonth.set(k, row);
    });
    ledger.forEach((e) => {
      const k = String(e.at || "").slice(0, 7) || "—";
      const row = byMonth.get(k) ?? { gross: 0, commission: 0, net: 0, count: 0 };
      if (e.type === "commission") row.commission += Math.abs(e.amount || 0) / 100;
      byMonth.set(k, row);
    });
    const gross = payments.filter((p) => p.status === "paid").reduce((n, p) => n + (p.amount || 0), 0) / 100;
    const commission = ledger.filter((e) => e.type === "commission").reduce((n, e) => n + Math.abs(e.amount || 0), 0) / 100;
    return ok({
      totals: {
        gross, commission, net: gross - commission,
        paidCount: payments.filter((p) => p.status === "paid").length,
        pendingCount: payments.filter((p) => p.status === "pending").length,
        tenants: tenants.length, students: students.length,
      },
      months: [...byMonth.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(-12).map(([month, v]) => ({ month, ...v })),
      recent: payments.slice(0, 40).map((p) => ({
        _id: String(p._id), amount: (p.amount || 0) / 100, status: p.status, method: p.method,
        at: p.createdAt, tenantName: tenants.find((t) => String(t._id) === String(p.tenantId))?.name ?? "—",
      })),
    });
  });
}

/** تحكم: تغيير باقة/حالة أكاديمية */
export async function adminTenantUpdate(ctx: Ctx) {
  if (!(await asAdmin(ctx))) return err("FORBIDDEN", 403);
  return inTenant(ctx, async () => {
    const { tenantId, plan, status, limits } = ctx.body;
    if (!isId(tenantId)) return err("NOT_FOUND", 404);
    const t: any = await M.Tenant.findById(tenantId);
    if (!t) return err("NOT_FOUND", 404);
    if (plan) t.plan = String(plan);
    if (status) t.status = String(status);
    if (limits && typeof limits === "object") {
      t.limits = {
        students: Number(limits.students ?? t.limits.students),
        courses: Number(limits.courses ?? t.limits.courses),
        storageGb: Number(limits.storageGb ?? t.limits.storageGb),
      };
    }
    await t.save();
    return ok({ tenant: t });
  });
}

/** تحكم: تعليق/تفعيل مستخدم */
export async function adminUserUpdate(ctx: Ctx) {
  if (!(await asAdmin(ctx))) return err("FORBIDDEN", 403);
  return inTenant(ctx, async () => {
    const { userId, active } = ctx.body;
    if (!isId(userId)) return err("NOT_FOUND", 404);
    const u: any = await M.User.findById(userId);
    if (!u) return err("NOT_FOUND", 404);
    if (active !== undefined) u.active = !!active;
    await u.save();
    return ok({ user: { _id: String(u._id), active: u.active } });
  });
}
