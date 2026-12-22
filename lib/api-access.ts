import crypto from "node:crypto";
import { M } from "./models";
import { inTenant, ok, err, needRole, openSession, type Ctx } from "./api-core";
import { hashPassword } from "./auth";
import { runAs } from "./tenant";

const isId = (v: any) => /^[a-f\d]{24}$/i.test(String(v || ""));
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function makeCode(len = 8) {
  let out = "";
  const bytes = crypto.randomBytes(len);
  for (let i = 0; i < len; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

const normalize = (c: any) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/* ------------------------- المدرس: إدارة الأكواد ------------------------- */
export async function listCodes(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const codes: any[] = await M.AccessCode.find({}).sort({ createdAt: -1 }).lean() as any[];
    const courses: any[] = await M.Course.find({}).select("title").lean() as any[];
    const title = (id: any) => courses.find((c) => String(c._id) === String(id))?.title ?? "كورس";
    return ok({
      codes: codes.map((c) => ({
        ...c,
        courseTitles: (c.courseIds || []).map(title),
        expired: !!(c.expiresAt && new Date(c.expiresAt).getTime() < Date.now()),
        full: !!(c.usageCap > 0 && (c.usedCount || 0) >= c.usageCap),
      })),
      courses: courses.map((c) => ({ _id: String(c._id), title: c.title })),
    });
  });
}

export async function createCode(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const b = ctx.body;
    let code = normalize(b.code);
    if (!code) {
      for (let i = 0; i < 6; i++) {
        const candidate = makeCode(8);
        const exists = await runAs({ tenantId: null, userId: "code", role: "platform_admin" }, () =>
          M.AccessCode.findOne({ code: candidate }).lean());
        if (!exists) { code = candidate; break; }
      }
    }
    if (!code || code.length < 4) return err("INVALID_CODE", 400);
    const exists = await runAs({ tenantId: null, userId: "code", role: "platform_admin" }, () =>
      M.AccessCode.findOne({ code }).lean());
    if (exists) return err("CODE_DUPLICATE", 409, { hint: "الكود ده مستخدم بالفعل — اختار كود تاني.", code });
    const scope = b.scope === "courses" ? "courses" : "all";
    const courseIds = scope === "courses" && Array.isArray(b.courseIds) ? b.courseIds.filter(isId) : [];
    if (scope === "courses" && !courseIds.length) return err("COURSE_REQUIRED", 400);
    // منع الدبل سبميت: نفس العنوان ونفس النطاق خلال دقيقة = كود واحد
    const dupCode: any = await (M.AccessCode as any).findOne({
      label: String(b.label || ""), scope, createdBy: ctx.user!.userId,
      createdAt: { $gte: new Date(Date.now() - 60000) },
    }).lean();
    if (dupCode) return err("CODE_DUPLICATE", 409, { hint: "الكود ده اتولد بالفعل — استخدمه أو غيّر العنوان.", code: dupCode.code });
    const rec = await M.AccessCode.create({
      code,
      label: String(b.label || ""),
      scope,
      courseIds,
      expiresAt: b.expiresAt ? new Date(b.expiresAt) : null,
      usageCap: Number(b.usageCap) > 0 ? Number(b.usageCap) : 0,
      usedCount: 0,
      active: true,
      createdBy: ctx.user!.userId,
    });
    return ok({ code: rec }, 201);
  });
}

export async function updateCode(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    if (!isId(id)) return err("NOT_FOUND", 404);
    const rec: any = await M.AccessCode.findById(id);
    if (!rec) return err("NOT_FOUND", 404);
    const b = ctx.body;
    if (b.label !== undefined) rec.label = String(b.label);
    if (b.active !== undefined) rec.active = !!b.active;
    if (b.expiresAt !== undefined) rec.expiresAt = b.expiresAt ? new Date(b.expiresAt) : null;
    if (b.usageCap !== undefined) rec.usageCap = Number(b.usageCap) > 0 ? Number(b.usageCap) : 0;
    if (b.scope !== undefined) rec.scope = b.scope === "courses" ? "courses" : "all";
    if (b.courseIds !== undefined && Array.isArray(b.courseIds)) rec.courseIds = b.courseIds.filter(isId);
    await rec.save();
    return ok({ code: rec });
  });
}

export async function deleteCode(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    if (!isId(id)) return err("NOT_FOUND", 404);
    const rec = await M.AccessCode.findByIdAndDelete(id);
    if (!rec) return err("NOT_FOUND", 404);
    return ok({ deleted: true });
  });
}

/* --------------------------- الطالب: يدخل بالكود --------------------------- */
export async function redeemCode(ctx: Ctx) {
  const code = normalize(ctx.body.code);
  if (!code) return err("CODE_REQUIRED", 400);
  const found: any = await runAs({ tenantId: null, userId: "redeem", role: "platform_admin" }, () =>
    M.AccessCode.findOne({ code }).lean());
  if (!found) return err("CODE_INVALID", 404);
  if (found.active === false) return err("CODE_REVOKED", 410);
  if (found.expiresAt && new Date(found.expiresAt).getTime() < Date.now()) return err("CODE_EXPIRED", 410);
  if (found.usageCap > 0 && (found.usedCount || 0) >= found.usageCap) return err("CODE_FULL", 409);

  const tenantId = String(found.tenantId);
  const tenant: any = await runAs({ tenantId: null, userId: "redeem", role: "platform_admin" }, () =>
    M.Tenant.findById(tenantId).lean());
  if (!tenant) return err("TENANT_NOT_FOUND", 404);

  const name = String(ctx.body.name || "").trim() || `طالب ${code.slice(0, 4)}`;
  const email = ctx.body.email ? String(ctx.body.email).trim().toLowerCase() : null;

  return runAs({ tenantId, userId: "redeem", role: "platform_admin" }, async () => {
    // لو الطالب رجّع بنفس الإيميل، بنستخدم حسابه بدل ما نعمل واحد جديد
    let user: any = null;
    if (email) user = await M.User.findOne({ tenantId, email });
    let student: any = null;
    if (user?.studentId) student = await M.Student.findById(user.studentId);
    if (!student) {
      student = await M.Student.create({ tenantId, name, email: email || undefined, paid: true });
    }
    if (!user) {
      user = await M.User.create({
        tenantId, role: "student", name, email: email || undefined,
        passwordHash: hashPassword(crypto.randomBytes(18).toString("hex")),
        studentId: student._id,
      });
    }

    const courseIds: string[] = found.scope === "all"
      ? (await M.Course.find({ published: true }).select("_id").lean() as any[]).map((c) => String(c._id))
      : (found.courseIds || []).map(String);

    let enrolled = 0;
    for (const cid of courseIds) {
      const existing = await M.Enrollment.findOne({ studentId: student._id, courseId: cid });
      if (existing) {
        if (!existing.paid) { existing.paid = true; await existing.save(); }
        continue;
      }
      await M.Enrollment.create({
        tenantId, studentId: student._id, courseId: cid, paid: true,
        paidTotal: 0, totalPrice: 0, completedLessons: [], progressPct: 0,
      });
      enrolled++;
    }

    found.usedCount = (found.usedCount || 0) + 1;
    found.lastUsedAt = new Date();
    await runAs({ tenantId, userId: "redeem", role: "platform_admin" }, async () => {
      await M.AccessCode.updateOne({ _id: found._id }, { $inc: { usedCount: 1 }, $set: { lastUsedAt: new Date() } });
    });

    const token = await openSession(String(user._id), tenantId, "student");
    return ok({
      token,
      userId: String(user._id),
      studentId: String(student._id),
      tenantId,
      tenantName: tenant.name,
      tenantSlug: tenant.slug,
      name: student.name,
      enrolled,
      courses: courseIds.length,
      scope: found.scope,
    });
  });
}
