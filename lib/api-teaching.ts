import { M } from "./models";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";
import { toPiastres, toEgp } from "./money";

const studentOf = async (ctx: Ctx) => {
  const u = await M.User.findById(ctx.user!.userId).lean() as any;
  return u?.studentId;
};

/* -------------------------------- المجموعات ------------------------------ */
export async function groups(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const list = await M.Group.find({}).lean() as any[];
    const students = await M.Student.find({}).lean() as any[];
    return ok({ groups: list.map((g) => ({ ...g, studentNames: (g.studentIds ?? []).map((id: any) => students.find((s) => String(s._id) === String(id))?.name ?? "—") })), students });
  });
}

export async function createGroup(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const g = await M.Group.create({ ...ctx.body, studentIds: ctx.body.studentIds ?? [] });
    return ok({ group: g }, 201);
  });
}

export async function addMembers(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const g = await M.Group.findById(id);
    if (!g) return err("NOT_FOUND", 404);
    const ids = (ctx.body.studentIds ?? []).filter(Boolean);
    g.studentIds = Array.from(new Set([...(g.studentIds as any[]).map(String), ...ids.map(String)])) as any;
    await g.save();
    return ok({ group: g });
  });
}

/* ------------------------------- الشهادات -------------------------------- */
export async function issueCertificate(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const { studentId, courseId } = ctx.body;
    const enr = await M.Enrollment.findOne({ studentId, courseId }).lean() as any;
    if (!enr) return err("NOT_ENROLLED", 409);
    if ((enr.progressPct ?? 0) < 100) return err("COURSE_NOT_COMPLETED", 409, { progressPct: enr.progressPct ?? 0 });
    const existing = await M.Certificate.findOne({ studentId, courseId }).lean() as any;
    if (existing) return ok({ certificate: existing, already: true });
    const course = await M.Course.findById(courseId).lean() as any;
    const serial = `MHJ-${new Date().getFullYear()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
    const c = await M.Certificate.create({ studentId, courseId, serial, title: course?.title, progressAtIssue: enr.progressPct });
    return ok({ certificate: c }, 201);
  });
}

export async function certificates(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const u = ctx.user!;
    if (u.role === "student") {
      const sid = await studentOf(ctx);
      const list = await M.Certificate.find({ studentId: sid }).lean();
      return ok({ certificates: list });
    }
    const list = await M.Certificate.find({}).lean();
    return ok({ certificates: list });
  });
}

/* ------------------------- الجدول وكشف التعارض --------------------------- */
const overlaps = (a: any, b: any) => a.day === b.day && a.startMin < b.endMin && b.startMin < a.endMin;

export async function schedule(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const list = await M.Slot.find({}).lean() as any[];
    const courses = await M.Course.find({}).lean() as any[];
    return ok({
      slots: list.map((s) => ({ ...s, courseTitle: courses.find((c) => String(c._id) === String(s.courseId))?.title ?? "—" })),
    });
  });
}

export async function addSlot(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const { day, startMin, endMin } = ctx.body;
    if (day == null || startMin == null || endMin == null || endMin <= startMin) return err("INVALID_SLOT");
    const existing = await M.Slot.find({ day }).lean() as any[];
    const clash = existing.find((s) => overlaps(s, { day, startMin, endMin }));
    if (clash) return err("SLOT_CLASH", 409, { with: { id: clash._id, title: clash.title, startMin: clash.startMin, endMin: clash.endMin } });
    const s = await M.Slot.create(ctx.body);
    return ok({ slot: s }, 201);
  });
}

export async function checkSlot(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const { day, startMin, endMin } = ctx.body;
    const existing = await M.Slot.find({ day }).lean() as any[];
    const clash = existing.find((s) => overlaps(s, { day, startMin, endMin }));
    return ok({ clash: !!clash, with: clash ?? null });
  });
}

/* ------------------------------ الإحالات -------------------------------- */
export async function referrals(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const list = await M.Referral.find({}).lean();
    return ok({ referrals: list });
  });
}

export async function createReferral(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const u = ctx.user!;
    const code = `REF-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const owner = u.role === "student" ? await studentOf(ctx) : ctx.body.ownerStudentId;
    const r = await M.Referral.create({ code, ownerStudentId: owner, kind: ctx.body.kind ?? "credit", value: Number(ctx.body.value) || 50, courseId: ctx.body.courseId, limit: Number(ctx.body.limit) || 50 });
    return ok({ referral: r }, 201);
  });
}

/** استخدام إحالة: خصم على الكورس + رصيد للمُحيل في دفتر الحركات */
export async function redeemReferral(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "student")) return err("FORBIDDEN", 403);
    const { code, courseId } = ctx.body;
    const sid = await studentOf(ctx);
    const r = await M.Referral.findOne({ code, active: true });
    if (!r) return err("REFERRAL_INVALID", 404);
    if (r.usedBy.some((x: any) => String(x) === String(sid))) return err("REFERRAL_ALREADY_USED", 409);
    if (r.usedBy.length >= r.limit) return err("REFERRAL_LIMIT", 409);
    if (r.ownerStudentId && String(r.ownerStudentId) === String(sid)) return err("REFERRAL_SELF", 409);
    const course = await M.Course.findById(courseId);
    if (!course) return err("COURSE_NOT_FOUND", 404);
    const discountPiastres = r.kind === "percent" ? Math.round(course.price * 100 * (r.value / 100)) : toPiastres(r.value);
    const finalPiastres = Math.max(0, toPiastres(course.price) - discountPiastres);
    r.usedBy.push(sid); await r.save();
    const payment = await M.Payment.create({ studentId: sid, courseId, amount: toEgp(finalPiastres), method: "voucher", status: "paid", reference: `REF-${code}`, idempotencyKey: `ref-${code}-${sid}` });
    await M.Invoice.create({ studentId: sid, title: `اشتراك بإحالة ${code}`, amount: toEgp(finalPiastres), status: "paid" });
    await M.Enrollment.findOneAndUpdate({ studentId: sid, courseId }, { $set: { paid: true }, $setOnInsert: { progressPct: 0, completedLessons: [] } }, { upsert: true });
    if (r.ownerStudentId && r.kind === "credit") {
      await M.LedgerEntry.create({ tenantId: ctx.user!.tenantId!, type: "adjustment", amount: -toPiastres(r.value), refKind: "referral", refId: r._id, note: `رصيد إحالة ${code} (خصم للطالب الجديد)` });
    }
    return ok({ discount: toEgp(discountPiastres), final: toEgp(finalPiastres), payment });
  });
}
