import crypto from "node:crypto";
import { M } from "./models";
import { inTenant, ok, err, needRole, openSession, type Ctx } from "./api-core";
import { hashPassword } from "./auth";
import { runAs } from "./tenant";
import { badDate, badNum, badEmail, needText, optText, firstIssue, invalid } from "./validate";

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
    const b = ctx.body || {};

    // التحقق قبل أي كتابة: العنوان والتاريخ والحد والكورسات
    // فحص الكود نفسه الأول: لو فيه رموز الرسالة لازم تتكلم عن الكود مش عن العنوان
    const rawCode = String(b.code ?? "").trim();
    if (rawCode && /[^A-Za-z0-9]/.test(rawCode)) {
      return err("INVALID_CODE", 400, {
        fields: { code: "الكود لازم حروف وأرقام إنجليزي بس (من غير رموز أو مسافات)." },
        hint: "الكود فيه رموز — استخدم حروف وأرقام إنجليزي بس.",
      });
    }
    const issue = firstIssue([
      needText(b.label, "label", "عنوان الكود", 2, 80),
      badDate(b.expiresAt, "expiresAt", "تاريخ الانتهاء", { future: true }),
      badNum(b.usageCap, "usageCap", "حد الاستخدام", { min: 0, max: 100000, integer: true }),
    ]);
    if (issue) return err("INVALID_INPUT", 400, invalid(issue));
    let code = normalize(rawCode);
    if (code && (code.length < 4 || code.length > 20)) {
      return err("INVALID_CODE", 400, { fields: { code: "الكود بين ٤ و٢٠ حرف/رقم." }, hint: "طول الكود مش مناسب." });
    }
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
    const courseIds = scope === "courses" && Array.isArray(b.courseIds) ? b.courseIds.filter(isId).map(String) : [];
    if (scope === "courses" && !courseIds.length) return err("COURSE_REQUIRED", 400);
    if (courseIds.length) {
      const found = await M.Course.find({ _id: { $in: courseIds } }).select("_id").lean() as any[];
      if (found.length !== new Set(courseIds).size) {
        return err("COURSE_NOT_FOUND", 400, { fields: { courseIds: "فيه كورس مش موجود." }, hint: "الكورس المختار مش موجود في أكاديميتك." });
      }
    }
    // منع الدبل سبميت: نفس العنوان ونفس النطاق خلال دقيقة = كود واحد
    const dupCode: any = await (M.AccessCode as any).findOne({
      label: String(b.label || ""), scope, createdBy: ctx.user!.userId,
      createdAt: { $gte: new Date(Date.now() - 60000) },
    }).lean();
    if (dupCode) return err("CODE_DUPLICATE", 409, { hint: "الكود ده اتولد بالفعل — استخدمه أو غيّر العنوان.", code: dupCode.code });
    const rec = await M.AccessCode.create({
      code,
      label: String(b.label || "").trim().slice(0, 80),
      scope,
      courseIds,
      expiresAt: b.expiresAt ? new Date(b.expiresAt) : null,
      usageCap: Number(b.usageCap) > 0 ? Math.floor(Number(b.usageCap)) : 0,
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
    const b = ctx.body || {};
    const issue = firstIssue([
      needText(b.label, "label", "عنوان الكود", 2, 80),
      badDate(b.expiresAt, "expiresAt", "تاريخ الانتهاء"),
      badNum(b.usageCap, "usageCap", "حد الاستخدام", { min: 0, max: 100000, integer: true }),
    ]);
    if (issue) return err("INVALID_INPUT", 400, invalid(issue));
    if (b.label !== undefined) rec.label = String(b.label).trim().slice(0, 80);
    if (b.active !== undefined) rec.active = !!b.active;
    if (b.expiresAt !== undefined) rec.expiresAt = b.expiresAt ? new Date(b.expiresAt) : null;
    if (b.usageCap !== undefined) rec.usageCap = Number(b.usageCap) > 0 ? Math.floor(Number(b.usageCap)) : 0;
    if (b.scope !== undefined) rec.scope = b.scope === "courses" ? "courses" : "all";
    if (b.courseIds !== undefined && Array.isArray(b.courseIds)) {
      const ids = b.courseIds.filter(isId).map(String);
      if (ids.length) {
        const found = await M.Course.find({ _id: { $in: ids } }).select("_id").lean() as any[];
        if (found.length !== new Set(ids).size) {
          return err("COURSE_NOT_FOUND", 400, { fields: { courseIds: "فيه كورس مش موجود." }, hint: "الكورس المختار مش موجود في أكاديميتك." });
        }
      }
      rec.courseIds = ids;
    }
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
  const emailIssue = badEmail(ctx.body.email);
  if (emailIssue) return err("INVALID_INPUT", 400, invalid(emailIssue));
  const nameIssue = optText(ctx.body.name, "name", "الاسم", 80);
  if (nameIssue) return err("INVALID_INPUT", 400, invalid(nameIssue));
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

  const name = (String(ctx.body.name || "").trim() || `طالب ${code.slice(0, 4)}`).slice(0, 80);
  const email = ctx.body.email ? String(ctx.body.email).trim().toLowerCase().slice(0, 160) : null;

  return runAs({ tenantId, userId: "redeem", role: "platform_admin" }, async () => {
    // الإيميل لو مربوط بحساب موجود (مدرس أو طالب) ماينفعش نفتح بيه جلسة من الكود:
    // ده كان بيدّي جلسة على حساب حد تاني وبيلغي جلساته. الحل: يدخل بحسابه.
    let user: any = null;
    if (email) {
      const taken: any = await M.User.findOne({ tenantId, email }).lean();
      if (taken) {
        return err("EMAIL_TAKEN", 409, {
          fields: { email: "الإيميل ده مربوط بحساب موجود." },
          hint: "الإيميل ده عنده حساب بالفعل — سجّل دخولك بيه، أو استخدم كود دخول من غير إيميل.",
        });
      }
    }
    let student: any = null;
    if (!student) {
      student = await M.Student.create({ tenantId, name, email: email || undefined, paid: true });
    }
    if (!user) {
      // مفيش إيميل؟ لازم emailLower يبقى فريد: فهرس (tenantId + emailLower) فريد،
      // والقيمة الفاضية بتتصادم مع أي طالب تاني دخل بكود من غير إيميل.
      const emailLower = email
        ? email.toLowerCase()
        : `code-${crypto.randomBytes(9).toString("hex")}@students.manhaj.local`;
      user = await M.User.create({
        tenantId, role: "student", name, email: email || undefined, emailLower,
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
