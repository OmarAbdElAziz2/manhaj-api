import { M } from "./models";
import { inTenant, ok, err, needRole, isId, type Ctx } from "./api-core";
import { createIntent } from "./api-payments";
import { badNum, firstIssue, invalid } from "./validate";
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
    const b = ctx.body || {};
    if (!String(b.name || "").trim()) return err("INVALID_INPUT", 400, { fields: { name: "اكتب اسم المجموعة." }, hint: "اسم المجموعة مطلوب." });
    if (String(b.name).trim().length > 80) return err("INVALID_INPUT", 400, { fields: { name: "الاسم أطول من ٨٠ حرف." }, hint: "اسم المجموعة طويل." });
    const g = await M.Group.create({
      name: String(b.name).trim().slice(0, 80),
      note: b.note !== undefined ? String(b.note).slice(0, 500) : undefined,
      color: b.color !== undefined ? String(b.color).slice(0, 20) : undefined,
      courseId: isId(b.courseId) ? b.courseId : undefined,
      kind: b.kind === "course" ? "course" : "cohort",
      studentIds: Array.isArray(b.studentIds) ? b.studentIds.filter(isId) : [],
    });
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
    const b = ctx.body || {};
    const kind = b.kind === "percent" ? "percent" : "credit";
    const issue = firstIssue([
      badNum(b.value, "value", "قيمة الإحالة", { min: 1, max: kind === "percent" ? 100 : 100000 }),
      badNum(b.limit, "limit", "حد الاستخدام", { min: 1, max: 10000, integer: true }),
    ]);
    if (issue) return err("INVALID_INPUT", 400, invalid(issue));
    if (b.courseId !== undefined && b.courseId !== null && b.courseId !== "" && !isId(b.courseId)) {
      return err("COURSE_REQUIRED", 400, { fields: { courseId: "الكورس مش صحيح." }, hint: "اختار كورس صحيح أو سيبها للكل." });
    }
    if (isId(b.courseId)) {
      const course = await M.Course.findById(b.courseId).lean();
      if (!course) return err("COURSE_NOT_FOUND", 404, { hint: "الكورس ده مش موجود في أكاديميتك." });
    }
    const owner = u.role === "student" ? await studentOf(ctx) : (isId(b.ownerStudentId) ? b.ownerStudentId : null);
    if (u.role !== "student" && b.ownerStudentId && !isId(b.ownerStudentId)) {
      return err("INVALID_INPUT", 400, { fields: { ownerStudentId: "الطالب مش صحيح." }, hint: "اختار طالب صحيح لصاحب الإحالة." });
    }
    const code = `REF-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const r = await M.Referral.create({
      code, ownerStudentId: owner, kind,
      value: Number(b.value) || 50,
      courseId: isId(b.courseId) ? b.courseId : undefined,
      limit: Number(b.limit) || 50,
    });
    return ok({ referral: r }, 201);
  });
}

/** استخدام إحالة: خصم على الكورس + رصيد للمُحيل في دفتر الحركات */
export async function redeemReferral(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "student")) return err("FORBIDDEN", 403);
    const { code, courseId } = ctx.body || {};
    if (!String(code || "").trim()) return err("CODE_REQUIRED", 400, { fields: { code: "اكتب كود الإحالة." }, hint: "كود الإحالة مطلوب." });
    if (!isId(courseId)) return err("COURSE_REQUIRED", 400, { fields: { courseId: "اختار الكورس." }, hint: "الإحالة بتتطبق على كورس." });
    // الإحالة بتخصم من سعر الكورس وبتتفعّل بعد الدفع — مش بتفتح الكورس مجانًا
    const intentCtx: Ctx = {
      ...ctx,
      body: {
        kind: "course",
        courseId,
        referralCode: String(code).trim().toUpperCase(),
        description: `اشتراك بإحالة ${String(code).trim().toUpperCase()}`,
        idempotencyKey: String((ctx.body && ctx.body.idempotencyKey) || `ref-${String(code).toUpperCase()}-${courseId}`),
      },
    };
    const res = await createIntent(intentCtx);
    const payload: any = await res.clone().json().catch(() => ({}));
    if (!payload?.ok) return Response.json(payload, { status: res.status });
    return ok({ intent: payload.intent, checkoutUrl: payload.checkoutUrl || null }, res.status === 201 ? 201 : 200);
  });
}
