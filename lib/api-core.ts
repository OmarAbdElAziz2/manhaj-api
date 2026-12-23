import { M } from "./models";
import { recalcCourseProgress } from "./progress";
import { listExams } from "./api-more";
import { runAs, currentCtx, type TenantCtx } from "./tenant";
import { hashPassword, verifyPassword, signSession, sessionFromCookies, setSessionCookie, clearSessionCookie, readSession } from "./auth";
import { connect } from "./db";
import { planLimitsFor, limitMessage } from "./features";
import { invoiceTitleEn } from "./text-en";

export type Ctx = { body: any; params: string[]; query: URLSearchParams; user?: TenantCtx; tenantId?: string, method?: string };
export const ok = (data: any, status = 200) => Response.json({ ok: true, ...data }, { status });
export const err = (code: string, status = 400, extra: any = {}) => Response.json({ ok: false, error: code, ...extra }, { status });
export const isId = (v: any) => typeof v === "string" && /^[0-9a-fA-F]{24}$/.test(v);

const asCtx = (u: any): TenantCtx => ({ tenantId: u.tid, userId: u.uid, role: u.role });

const SESSION_LIMITS: Record<string, number> = { student: 2, teacher: 3, parent: 2, platform_admin: 5 };

/** حماية مشاركة الحساب: الأجهزة المتزامنة محدودة، والأقدم بيخرج */
export async function openSession(uid: string, tid: string | null, role: any, ua = "") {
  const cap = SESSION_LIMITS[role] ?? 2;
  const active = await runAs({ tenantId: tid, userId: uid, role: "platform_admin" }, () => (M.Session as any).find({ userId: uid, revokedAt: null }).sort({ at: -1 }).lean()) as any[];
  if (active.length >= cap) {
    await runAs({ tenantId: tid, userId: uid, role: "platform_admin" }, () => (M.Session as any).updateMany({ _id: { $in: active.slice(cap - 1).map((x: any) => x._id) } }, { $set: { revokedAt: new Date() } }));
  }
  const token = signSession({ uid, tid, role });
  const payload = readSession(token)!;
  await runAs({ tenantId: tid, userId: uid, role: "platform_admin" }, () => M.Session.create({ tenantId: tid, userId: uid, jti: payload.jti, ua, at: new Date() }));
  setSessionCookie(token);
  return token;
}

/**
 * كاش قصير لفحص الجلسة: كل رحلة للداتابيز ~١٨٠مث، وفحص الجلسة كان بيدفعها في كل طلب.
 * ١٠ ثواني بتشيل الرحلة من أغلب الطلبات، والإلغاء بيظهر خلال ١٠ ثواني كحد أقصى.
 */
const SESSION_TTL_MS = 10_000;
const SESSION_CACHE_MAX = 500;
const sessionCache: Map<string, { at: number; revoked: boolean; uid?: string }> =
  (globalThis as any).__mhSessionCache ?? ((globalThis as any).__mhSessionCache = new Map());

/** بعد إلغاء كل جلسات مستخدم: نشيل كاشه فورًا بدل ما نستنى ١٠ ثواني */
export function cacheForUser(uid: string) {
  for (const [jti, v] of sessionCache) if (v.uid === uid) sessionCache.delete(jti);
}

export async function requireUser() {
  const s = sessionFromCookies();
  if (!s) return null;
  if (s.jti) {
    const hit = sessionCache.get(s.jti);
    if (hit && Date.now() - hit.at < SESSION_TTL_MS) {
      if (hit.revoked) return null;
    } else {
      const rec = await runAs({ tenantId: s.tid, userId: s.uid, role: "platform_admin" }, () => M.Session.findOne({ jti: s.jti }).lean()) as any;
      const revoked = !!rec?.revokedAt;
      if (sessionCache.size >= SESSION_CACHE_MAX) sessionCache.clear();
      sessionCache.set(s.jti, { at: Date.now(), revoked, uid: s.uid });
      if (revoked) return null;
    }
  }
  return s;
}

export async function inTenant<T>(ctx: Ctx, fn: () => Promise<T>) {
  await connect();
  const u = await requireUser();
  if (!u) return err("UNAUTHENTICATED", 401);
  ctx.user = asCtx(u);
  const out = await runAs(ctx.user, fn);
  return out;
}

/** الطلاب اللي بيخصّوا المستخدم الحالي (الطالب نفسه، أو أبناء ولي الأمر) */
export async function myStudentIds(u: TenantCtx): Promise<string[]> {
  const me = await (M.User as any).findById(u.userId).lean() as any;
  if (!me) return [];
  if (u.role === "student" && me.studentId) return [String(me.studentId)];
  if (u.role === "parent" && me.parentId) {
    const links = await (M.ParentLink as any).find({ parentId: me.parentId }).lean() as any[];
    return links.map((l: any) => String(l.studentId));
  }
  return [];
}

export const needRole = (ctx: Ctx, ...roles: string[]) =>
  !!ctx.user && (roles.length === 0 || roles.includes(ctx.user.role) ||
    // عضو فريق بيمشي بصلاحيات دوره، وبوابة الميزة بتتحقق قبل كده في الراوتر
    (ctx.user.role === "team" && roles.includes("teacher")));


/** تحقق حقيقي من بيانات التسجيل — مش في الواجهة بس */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;
export function validateSignup(b: any): string | null {
  const name = String(b?.name || "").trim();
  const email = String(b?.email || "").trim();
  const password = String(b?.password || "");
  const phone = String(b?.phone || "").trim();
  if (name.length < 3) return "NAME_INVALID";
  if (!EMAIL_RE.test(email)) return "EMAIL_INVALID";
  if (password.length < 6) return "PASSWORD_TOO_SHORT";
  if (phone && !/^[+0-9\s()-]{8,18}$/.test(phone)) return "PHONE_INVALID";
  return null;
}

/** إنشاء مستخدم مع منع التكرار على مستوى قاعدة البيانات (مش الواجهة بس) */
async function createUserGuarded(tid: string, doc: any) {
  const emailLower = String(doc.email || "").trim().toLowerCase();
  try {
    return await runAs({ tenantId: tid, userId: "signup", role: "platform_admin" }, () =>
      M.User.create({ ...doc, tenantId: tid, emailLower }));
  } catch (e: any) {
    if (e?.code === 11000) return null;
    throw e;
  }
}

export async function authAction(action: string, ctx: Ctx) {
  await connect();
  if (action === "signup") {
    const { role, name, phone, email, password, tenantSlug, code } = ctx.body;
    if (role === "platform_admin") {
      const key = process.env.ADMIN_SETUP_KEY;
      if (!key || ctx.body.setupKey !== key) return err("ADMIN_SETUP_REQUIRED", 403);
      const u = await runAs({ tenantId: null, userId: "boot", role: "platform_admin" }, () =>
        M.User.create({ role: "platform_admin", name, email, passwordHash: hashPassword(password) }));
      const token = await openSession(String(u._id), null, "platform_admin");
      return ok({ userId: String(u._id), role: "platform_admin", token });
    }
    const invalid = validateSignup(ctx.body);
    if (invalid) return err(invalid, 400);
    if (role === "teacher") {
      if (!tenantSlug) return err("TENANT_SLUG_REQUIRED");
      const tenant = await runAs({ tenantId: null, userId: "signup", role: "platform_admin" }, () =>
        M.Tenant.create({
          name: ctx.body.academyName || name, slug: tenantSlug, plan: "trial",
          providerType: ctx.body.providerType || "teacher",
          subjects: Array.isArray(ctx.body.subjects) ? ctx.body.subjects.slice(0, 12).map(String) : [],
          stages: Array.isArray(ctx.body.stages) ? ctx.body.stages.slice(0, 14).map(String) : [],
          city: ctx.body.city ? String(ctx.body.city).slice(0, 60) : undefined,
          bio: ctx.body.bio ? String(ctx.body.bio).slice(0, 600) : undefined,
        }));
      const u = await createUserGuarded(String(tenant._id), { role: "teacher", name, phone, email, passwordHash: hashPassword(password) });
      if (!u) return err("EMAIL_TAKEN", 409, { hint: "الإيميل ده مسجل بالفعل — جرّب تدخل بيه." });
      const token = await openSession(String(u._id), String(tenant._id), "teacher");
      return ok({ tenantId: String(tenant._id), userId: String(u._id), role: "teacher", token });
    }

    if (!tenantSlug) return err("TENANT_REQUIRED");
    const tenant = await runAs({ tenantId: null, userId: "signup", role: "platform_admin" }, () => M.Tenant.findOne({ slug: tenantSlug }));
    if (!tenant) return err("TENANT_NOT_FOUND", 404);
    const tid = String(tenant._id);
    if (role === "parent") {
      const link = await runAs({ tenantId: tid, userId: "signup", role: "platform_admin" }, () => M.ParentLink.findOne({ code }));
      if (!link) return err("INVALID_PARENT_CODE", 403);
      // الكود لمرة واحدة: أول ربط بيستهلكه، وأي محاولة تانية ترفض
      if ((link as any).parentId) return err("PARENT_CODE_USED", 403, { hint: "الكود ده مستخدم بالفعل — اطلب من الطالب كود جديد." });
      const parent = await runAs({ tenantId: tid, userId: "signup", role: "platform_admin" }, () =>
        M.Parent.create({ tenantId: tid, name, phone, email }));
      await runAs({ tenantId: tid, userId: "signup", role: "platform_admin" }, () => M.ParentLink.updateOne({ _id: link._id }, { parentId: parent._id }));
      const u = await createUserGuarded(tid, { role: "parent", name, phone, email, passwordHash: hashPassword(password), parentId: parent._id });
      if (!u) return err("EMAIL_TAKEN", 409, { hint: "الإيميل ده مسجل بالفعل — جرّب تدخل بيه." });
      const token = await openSession(String(u._id), tid, "parent");
      return ok({ tenantId: tid, userId: String(u._id), role: "parent", token });
    }
    const exists = await runAs({ tenantId: tid, userId: "signup", role: "platform_admin" }, () =>
      M.User.findOne({ tenantId: tid, emailLower: String(email).trim().toLowerCase() }).lean());
    if (exists) return err("EMAIL_TAKEN", 409, { hint: "الإيميل ده مسجل بالفعل في الأكاديمية — جرّب تدخل بيه أو استخدم إيميل تاني." });
    const student = await runAs({ tenantId: tid, userId: "signup", role: "platform_admin" }, () =>
      M.Student.create({ tenantId: tid, name, phone, email }));
    const u = await createUserGuarded(tid, { role: "student", name, phone, email, passwordHash: hashPassword(password), studentId: student._id });
    if (!u) return err("EMAIL_TAKEN", 409, { hint: "الإيميل ده مسجل بالفعل في الأكاديمية — جرّب تدخل بيه." });
    const token = await openSession(String(u._id), tid, "student");
    return ok({ tenantId: tid, userId: String(u._id), studentId: String(student._id), role: "student", token });
  }

  if (action === "login") {
    const { email, password, tenantSlug } = ctx.body;
    if (tenantSlug) {
      const t = await runAs({ tenantId: null, userId: "login", role: "platform_admin" }, () => M.Tenant.findOne({ slug: tenantSlug }));
      if (!t) return err("TENANT_NOT_FOUND", 404);
      const tid = String(t._id);
      const user = await runAs({ tenantId: tid, userId: "login", role: "platform_admin" }, () =>
        M.User.findOne({ email }).select("+passwordHash"));
      if (!user || !verifyPassword(password, user.passwordHash)) return err("INVALID_CREDENTIALS", 401);
      if (String(user.tenantId) !== tid) return err("WRONG_TENANT", 403);
      if (user.active === false) return err("ACCOUNT_SUSPENDED", 403, { hint: "حسابك موقوف من إدارة المنصة — كلّمهم لتفعيله تاني." });
      if (t.status === "suspended" || t.status === "archived") return err("TENANT_SUSPENDED", 403, { hint: "الأكاديمية موقوفة من إدارة المنصة — كلّمهم لتفعيلها." });
      const token = await openSession(String(user._id), user.tenantId ? String(user.tenantId) : null, user.role);
      return ok({ userId: String(user._id), tenantId: user.tenantId ? String(user.tenantId) : null, role: user.role, token });
    }
    // من غير كود أكاديمية: مطابقة بالإيميل + الباسورد على مستوى المنصة.
    // لو نفس الإيميل متسجل في أكتر من أكاديمية، بنطلب الكود بدل ما نختار واحد عشوائي.
    const candidates = await runAs({ tenantId: null, userId: "login", role: "platform_admin" }, () =>
      M.User.find({ email }).select("+passwordHash")) as any[];
    // الباسورد الصح أولًا — بعدها نفرّق بين «الحساب موقوف» و«الباسورد غلط»
    const withPassword = candidates.filter((u) => verifyPassword(password, u.passwordHash));
    if (!withPassword.length) return err("INVALID_CREDENTIALS", 401);
    const matches = withPassword.filter((u) => u.active !== false);
    if (!matches.length) return err("ACCOUNT_SUSPENDED", 403, { hint: "حسابك موقوف من إدارة المنصة — كلّمهم لتفعيله تاني." });
    if (matches.length > 1) return err("AMBIGUOUS_EMAIL", 409, { hint: "الإيميل ده متسجل في أكتر من أكاديمية — اكتب كود الأكاديمية." });
    const user = matches[0];
    if (user.tenantId) {
      const t2: any = await runAs({ tenantId: String(user.tenantId), userId: "login", role: "platform_admin" }, () => M.Tenant.findById(user.tenantId));
      if (t2 && (t2.status === "suspended" || t2.status === "archived")) {
        return err("TENANT_SUSPENDED", 403, { hint: "الأكاديمية موقوفة من إدارة المنصة — كلّمهم لتفعيلها." });
      }
    }
    const token = await openSession(String(user._id), user.tenantId ? String(user.tenantId) : null, user.role);
    return ok({ userId: String(user._id), tenantId: user.tenantId ? String(user.tenantId) : null, role: user.role, token });
  }

  if (action === "password") {
    const s = await requireUser();
    if (!s) return err("UNAUTHENTICATED", 401);
    const next = String(ctx.body.password || "");
    if (next.length < 6) return err("INVALID_INPUT", 400);
    const changed = await runAs({ tenantId: s.tid, userId: s.uid, role: s.role }, async () => {
      const u: any = await M.User.findById(s.uid);
      if (!u) return false;
      u.passwordHash = hashPassword(next);
      await u.save();
      return true;
    });
    if (!changed) return err("NOT_FOUND", 404);
    return ok({ changed: true });
  }

  if (action === "logout") {
    // الخروج لازم يلغي الجلسة على السيرفر كمان، مش يمسح الكوكي بس:
    // التوكن (Bearer أو كوكي متنسخ) كان بيفضل شغال لحد ٧ أيام بعد الخروج.
    const s = sessionFromCookies();
    if (s?.jti) {
      await runAs({ tenantId: s.tid, userId: s.uid, role: "platform_admin" }, () =>
        (M.Session as any).updateOne({ jti: s.jti }, { $set: { revokedAt: new Date() } }));
      sessionCache.delete(s.jti);
    }
    clearSessionCookie();
    return ok({ loggedOut: true });
  }
  if (action === "me") {
    const s = await requireUser();
    if (!s) return err("UNAUTHENTICATED", 401);
    return ok({ session: s });
  }
  return err("UNKNOWN_AUTH_ACTION", 404);
}

export async function listCourses(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const u = ctx.user!;
    if (u.role === "teacher" || u.role === "platform_admin") {
      const includeArchived = String(ctx.query?.get?.("includeArchived") || "") === "1";
      const items = await M.Course.find(includeArchived ? {} : { archived: { $ne: true } }).lean();
      return ok({ courses: items });
    }
    if (u.role === "student" || u.role === "parent") {
      const sids = await myStudentIds(u);
      const enrRaw: any[] = sids.length ? await M.Enrollment.find({ studentId: { $in: sids } }).lean() as any[] : [];
      // استرجاع: لو فيه نية دفع مرتجعة للكورس ومفيش نية مدفوعة، الحالة refunded
      const intents: any[] = sids.length
        ? await (M.PaymentIntent as any).find({ studentId: { $in: sids } }).lean()
        : [];
      const enr = enrRaw.map((e) => {
        const mine = intents.filter((i) => String(i.refId) === String(e.courseId));
        const refunded = mine.some((i) => i.status === "refunded") && !mine.some((i) => i.status === "paid");
        return { ...e, refunded: refunded || !!e.refundedAt };
      });
      // كتالوج الأكاديمية المنشور + اشتراكات الطالب نفسه بس
      const items = await M.Course.find({ published: true }).lean();
      return ok({ courses: items, enrollments: enr });
    }
    return ok({ courses: [] });
  });
}

export async function createCourse(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const tenant: any = await M.Tenant.findById(ctx.user!.tenantId);
    const info = await planLimitsFor(tenant);
    // الحد بيتحسب على الكورسات النشطة بس — المؤرشف مش شغل شغّال على الباقة
    const count = await M.Course.countDocuments({ archived: { $ne: true } });
    if (info.courses > 0 && count >= info.courses) {
      return err("PLAN_LIMIT_COURSES", 402, { limit: info.courses, used: count, plan: info.planSlug, hint: limitMessage("courses", info) });
    }
    // تحقق صريح: الكورس بيدخل المتجر وحسابات المبيعات، فمينفعش يتحفظ بأي مدخل
    const b = ctx.body || {};
    const title = String(b.title || "").trim();
    if (!title) return err("INVALID_INPUT", 400, { fields: { title: "اكتب اسم الكورس." }, hint: "اسم الكورس مطلوب." });
    if (title.length < 5) return err("INVALID_INPUT", 400, { fields: { title: "الاسم قصير أوي — ٥ حروف على الأقل." }, hint: "اسم الكورس قصير أوي." });
    if (title.length > 150) return err("INVALID_INPUT", 400, { fields: { title: "الاسم طويل أوي — ١٥٠ حرف كحد أقصى." }, hint: "اسم الكورس طويل أوي." });
    const payload: any = {
      title,
      subtitle: String(b.subtitle || "").slice(0, 300),
      grade: String(b.grade || "").slice(0, 60),
      subject: String(b.subject || "").slice(0, 60),
      currency: String(b.currency || "EGP").slice(0, 8),
      visibility: String(b.visibility || "public"),
      dripMode: String(b.dripMode || ""),
      description: String(b.description || "").slice(0, 4000),
      language: String(b.language || "ar").slice(0, 8),
      published: !!b.published,
      certificate: !!b.certificate,
      chapters: [], units: [], lessons: [],
    };
    for (const k of ["price", "monthlyPrice", "discountPercent", "cap"]) {
      if (b[k] === undefined || b[k] === "") continue;
      const v = Number(b[k]);
      if (!Number.isFinite(v) || v < 0) return err("INVALID_INPUT", 400, { fields: { [k]: "لازم رقم موجب أو صفر." }, hint: "فيه رقم سالب أو مش رقم في بيانات الكورس." });
      if (k === "discountPercent" && v > 100) return err("INVALID_INPUT", 400, { fields: { [k]: "الخصم مينفعش يعدّي ١٠٠٪." }, hint: "نسبة الخصم أكبر من ١٠٠٪." });
      payload[k] = v;
    }
    const c = await M.Course.create(payload);
    return ok({ course: c }, 201);
  });
}

/** حذف الكورس = أرشفة: المحتوى مابيتمسحش، بيختفي من المتجر والقوائم ويرجع بأمر */
export async function archiveCourse(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    if (!isId(id)) return err("COURSE_NOT_FOUND_OR_FOREIGN", 404);
    const c: any = await M.Course.findById(id).lean();
    if (!c) return err("COURSE_NOT_FOUND_OR_FOREIGN", 404);
    // strict:false عشان العلم يتكتب حتى لو السكيما في نسخة قديمة مش شايفاه
    await (M.Course as any).updateOne({ _id: id }, { $set: { archived: true, archivedAt: new Date(), published: false } }, { strict: false });
    return ok({ archived: true, course: { _id: String(id), title: c.title } });
  });
}

export async function updateCourse(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    if (!isId(id)) return err("COURSE_NOT_FOUND_OR_FOREIGN", 404);
    const c: any = await M.Course.findById(id);
    if (!c) return err("COURSE_NOT_FOUND_OR_FOREIGN", 404);
    // المؤرشف مايتعدلش — لازم يترجع الأول (restore) عشان التعديل يبقى بقرار واعي
    if (c.archived && !(ctx.body && ctx.body.restore === true)) {
      return err("COURSE_ARCHIVED", 409, { hint: "الكورس ده مؤرشف. رجّعه الأول (restore) وبعدين عدّله." });
    }
    if (c.archived && ctx.body && ctx.body.restore === true) {
      c.archived = false;
      (c as any).archivedAt = null;
    }
    const b = ctx.body || {};
    const nums = ["price", "monthlyPrice", "discountPercent", "cap"];
    for (const k of nums) if (b[k] !== undefined) {
      const v = Number(b[k]);
      if (!Number.isFinite(v) || v < 0) return err("INVALID_INPUT", 400, { hint: "القيمة لازم تكون رقم موجب." });
      (c as any)[k] = v;
    }
    if (b.title !== undefined) {
      const t = String(b.title).trim();
      if (!t) return err("INVALID_INPUT", 400, { fields: { title: "اكتب اسم الكورس." }, hint: "اسم الكورس مطلوب." });
      if (t.length < 5 || t.length > 150) return err("INVALID_INPUT", 400, { fields: { title: "الاسم لازم يكون بين ٥ و١٥٠ حرف." }, hint: "طول اسم الكورس مش مناسب." });
      c.title = t;
    }
    if (b.discountPercent !== undefined && Number(b.discountPercent) > 100) return err("INVALID_INPUT", 400, { fields: { discountPercent: "الخصم مينفعش يعدّي ١٠٠٪." }, hint: "نسبة الخصم أكبر من ١٠٠٪." });
    const strs = ["subtitle", "grade", "subject", "currency", "visibility", "dripMode", "description", "language"];
    for (const k of strs) if (b[k] !== undefined) (c as any)[k] = String(b[k]);
    if (b.published !== undefined) c.published = !!b.published;
    if (b.certificate !== undefined) c.certificate = !!b.certificate;
    await c.save();
    return ok({ course: c });
  });
}

export async function getCourse(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!isId(id)) return err("COURSE_NOT_FOUND_OR_FOREIGN", 404);
    const c: any = await M.Course.findById(id).lean();
    if (!c) return err("COURSE_NOT_FOUND_OR_FOREIGN", 404);
    // الكورس المؤرشف خارج الخدمة: مايتقريش ولا يتعدل، إلا لو طُلب صراحةً للاسترجاع
    if (c.archived && String(ctx.query.get("includeArchived") || "") !== "1") {
      return err("COURSE_ARCHIVED", 404, { hint: "الكورس ده مؤرشف — رجّعه الأول لو عايز تفتحه." });
    }
    const u = ctx.user!;
    if (u.role === "student" || u.role === "parent") {
      const sids = await myStudentIds(u);
      const enr = sids.length ? await M.Enrollment.findOne({ courseId: id, studentId: { $in: sids } }).lean() as any : null;
      const entitled = !!enr && (enr.paid === true || (enr.paidTotal ?? 0) > 0);
      if (!entitled) {
        // معاينة مجانية: الدروس المعلّمة free بس، والباقي مقفول
        const preview = { ...c, lessons: (c as any).lessons.filter((l: any) => l.free === true) };
        const exams = await M.Exam.find({ courseId: id, scope: "lesson" }).lean();
        return ok({ course: preview, exams: [], files: [], preview: true, enrolled: false });
      }
    }
    const exams = await M.Exam.find({ courseId: id }).lean();
    const files = await M.Attachment.find({}).lean();
    return ok({ course: c, exams, files });
  });
}

export async function treeOp(ctx: Ctx, courseId: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const c = await M.Course.findById(courseId);
    if (!c) return err("NOT_FOUND", 404);
    const { op, level, id, title, parentId, direction } = ctx.body;

    const arr = (lvl: string) => (lvl === "chapter" ? c.chapters : lvl === "unit" ? c.units : c.lessons);

    if (op === "add") {
      if (level === "chapter") c.chapters.push({ title, order: c.chapters.length + 1 } as any);
      if (level === "unit") {
        if (!c.chapters.length) return err("CHAPTER_REQUIRED");
        c.units.push({ title, order: c.units.length + 1, chapterId: parentId || c.chapters[0]._id, drip: "sequential" } as any);
      }
      if (level === "lesson") {
        if (!c.units.length) return err("UNIT_REQUIRED");
        c.lessons.push({ title, order: c.lessons.length + 1, unitId: parentId, kind: "video", published: false, durationSec: 0 } as any);
      }
      await c.save();
      await recalcCourseProgress(c);
      return ok({ course: c });
    }

    if (op === "rename") {
      const item: any = (arr(level) as any).id(id);
      if (!item) return err("ITEM_NOT_FOUND", 404);
      item.title = title; await c.save(); return ok({ course: c });
    }

    if (op === "move") {
      const list: any[] = arr(level) as any;
      const i = list.findIndex((x: any) => String(x._id) === String(id));
      const j = direction === "up" ? i - 1 : i + 1;
      if (i < 0 || j < 0 || j >= list.length) return err("CANNOT_MOVE", 409);
      [list[i], list[j]] = [list[j], list[i]];
      list.forEach((x: any, k: number) => (x.order = k + 1));
      await c.save(); return ok({ course: c });
    }

    if (op === "moveTo") {
      const u: any = (c.units as any).id(id);
      if (!u) return err("ITEM_NOT_FOUND", 404);
      u.chapterId = parentId; await c.save(); return ok({ course: c });
    }

    if (op === "delete") {
      if (level === "lesson") {
        const l: any = (c.lessons as any).id(id);
        if (!l) return err("ITEM_NOT_FOUND", 404);
        (c.lessons as any).pull(id);
        await M.Exam.deleteMany({ scope: "lesson", scopeId: id });
        await M.Attachment.deleteMany({ scope: "lesson", scopeId: id });
        await M.WatchEvent.deleteMany({ lessonId: id });
      }
      if (level === "unit") {
        const u: any = (c.units as any).id(id);
        if (!u) return err("ITEM_NOT_FOUND", 404);
        const lessonIds = (c.lessons as any).filter((l: any) => String(l.unitId) === String(id)).map((l: any) => l._id);
        (c.lessons as any).pull(...lessonIds);
        (c.units as any).pull(id);
        await M.Exam.deleteMany({ scope: "unit", scopeId: id });
        await M.Attachment.deleteMany({ scope: "unit", scopeId: id });
      }
      if (level === "chapter") {
        const ch: any = (c.chapters as any).id(id);
        if (!ch) return err("ITEM_NOT_FOUND", 404);
        const unitsInChapter = (c.units as any).filter((u: any) => String(u.chapterId) === String(id));
        if (unitsInChapter.length) {
          const target = (c.chapters as any).find((x: any) => String(x._id) !== String(id));
          if (!target) return err("LAST_CHAPTER", 409, { hint: "انقل الوحدات لباب تاني أو احذفهم" });
          unitsInChapter.forEach((u: any) => (u.chapterId = target._id));
        }
        (c.chapters as any).pull(id);
        await M.Exam.deleteMany({ scope: "chapter", scopeId: id });
        await M.Attachment.deleteMany({ scope: "chapter", scopeId: id });
      }
      await c.save();
      return ok({ course: c });
    }

    if (op === "setContent") {
      const l: any = (c.lessons as any).id(id);
      if (!l) return err("ITEM_NOT_FOUND", 404);
      l.content = String(ctx.body.content || ""); await c.save(); return ok({ course: c });
    }

    if (op === "publishLesson") {
      const l: any = (c.lessons as any).id(id);
      if (!l) return err("ITEM_NOT_FOUND", 404);
      l.published = !!ctx.body.published; await c.save(); return ok({ course: c });
    }
    return err("UNKNOWN_OP", 400, {
      hint: `op غير معروف: ${String((ctx.body || {}).op)}. المتاح: add · rename · move · moveTo · delete · setContent · publishLesson`,
      ops: ["add", "rename", "move", "moveTo", "delete", "setContent", "publishLesson"],
    });
  });
}

/** قراءة بيانات الأكاديمية الحالية (لأي مستخدم مسجّل داخل أكاديمية) */
export async function getTenant(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!ctx.user!.tenantId) return ok({ tenant: null });
    const t = await M.Tenant.findById(ctx.user!.tenantId).lean() as any;
    if (!t) return ok({ tenant: null });
    const isTeacher = ctx.user!.role === "teacher" || ctx.user!.role === "platform_admin";
    // الحدود بتتحسب من الباقة الحالية وقت الرد — مش أرقام قديمة متخزنة من وقت التسجيل
    if (isTeacher) {
      const info = await planLimitsFor(t);
      t.limits = {
        courses: info.courses || 0,
        students: info.students || 0,
        storageGb: Number(t.limits?.storageGb ?? 5),
      };
      t.planName = info.planName;
    }
    const tenant = isTeacher ? t : {
      _id: t._id, name: t.name, slug: t.slug, kind: t.kind, theme: t.theme,
      site: t.site ?? null, brandColor: t.brandColor ?? null, accentColor: t.accentColor ?? null,
    };
    return ok({ tenant });
  });
}

/** تحديث بيانات الأكاديمية والتصميم وإعدادات الموقع (للمدرس فقط) */
export async function updateTenant(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const allowed = ["name", "kind", "theme", "site", "brandColor", "accentColor", "meetingDomain"];
    const patch: any = {};
    for (const k of allowed) if (ctx.body[k] !== undefined) patch[k] = ctx.body[k];
    if (patch.name !== undefined && String(patch.name).trim().length < 2) return err("NAME_TOO_SHORT", 400);
    if (patch.meetingDomain !== undefined) {
      const d = String(patch.meetingDomain || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
      if (d && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)) return err("MEETING_DOMAIN_INVALID", 400);
      patch.meetingDomain = d;
    }
    if (Object.keys(patch).length === 0) return err("NOTHING_TO_UPDATE");
    const t = await M.Tenant.findByIdAndUpdate(ctx.user!.tenantId, { $set: patch }, { new: true }).lean();
    return ok({ tenant: t });
  });
}

/** قائمة طلاب الأكاديمية مع حالة الدفع والتقدم (للمدرس) */
export async function listStudents(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const students = await M.Student.find({}).lean() as any[];
    const enrollments = await M.Enrollment.find({}).lean() as any[];
    const attempts = await M.ExamAttempt.find({}).lean() as any[];
    const events = await M.WatchEvent.find({}).lean() as any[];
    const out = students.map((s) => {
      const enr = enrollments.filter((e) => String(e.studentId) === String(s._id));
      const paid = enr.some((e) => e.paid === true || (e.paidTotal ?? 0) > 0);
      const att = attempts.filter((a) => String(a.studentId) === String(s._id));
      const watched = events.filter((e) => String(e.studentId) === String(s._id)).reduce((n, e) => n + (e.watchedSec || 0), 0);
      const plans = enr.map((e: any) => {
        const parts = (e.installments ?? []) as any[];
        const paidParts = parts.filter((i) => i.status === "paid").length;
        const next = parts.find((i) => i.status === "due");
        return { courseId: e.courseId, parts: parts.length, paidParts, nextAmount: next?.amount ?? 0, fullyPaid: e.paid === true };
      }).filter((x) => x.parts > 0);
      return {
        id: s._id, name: s.name, phone: s.phone, grade: s.grade, xp: s.xp ?? 0,
        paid, courses: enr.length, attempts: att.length, plans,
        avgScore: att.length ? Math.round(att.reduce((n, a) => n + (a.score || 0), 0) / att.length) : 0,
        watchedMinutes: Math.round(watched / 60),
        lastSeenAt: s.lastSeenAt ?? null,
      };
    });
    return ok({ students: out });
  });
}

/** اشتراك طالب في كورس منشور (بحالة غير مدفوع لحد ما يدفع) */
export async function enroll(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "student")) return err("FORBIDDEN", 403);
    const courseId = ctx.body.courseId;
    const c = await M.Course.findOne({ _id: courseId, published: true }).lean() as any;
    if (!c) return err("COURSE_NOT_FOUND", 404);
    const sids = await myStudentIds(ctx.user!);
    if (!sids.length) return err("STUDENT_PROFILE_MISSING", 409);
    const sid = sids[0];
    const existing = await M.Enrollment.findOne({ studentId: sid, courseId }).lean() as any;
    if (existing) return ok({ enrollment: existing, already: true });
    const e = await M.Enrollment.create({ studentId: sid, courseId, paid: false, paidTotal: 0, totalPrice: c.price, completedLessons: [], progressPct: 0 });
    // طلب دفع معلّق — المدرس بيأكده من المحفظة فبتتفتح للطالب
    let payment: any = null;
    try {
      payment = await M.Payment.create({
        studentId: sid, courseId, amount: c.price, method: "instapay", status: "pending",
        reference: `REQ-${Date.now()}`, idempotencyKey: `enroll:${ctx.tenantId}:${sid}:${courseId}`,
      });
    } catch { /* لو الدفع مش متاح، الطلب بيفضل مسجّل */ }
    return ok({ enrollment: e, payment }, 201);
  });
}


/** الفاتورة بتعكس حالة الدفعة: لو النية اترجعت، الفاتورة مسترجعة */
async function reflectRefunds(rows: any[]) {
  const ids = rows.map((r) => r.intentId).filter(Boolean);
  if (!ids.length) return rows;
  const intents: any[] = await (M.PaymentIntent as any).find({ _id: { $in: ids } }).select({ status: 1, refundedPiastres: 1 }).lean();
  const byId = new Map(intents.map((i) => [String(i._id), i]));
  return rows.map((r) => {
    const it: any = r.intentId ? byId.get(String(r.intentId)) : null;
    if (it && it.status === "refunded") {
      return { ...r, status: "refunded", refundedAmount: (it.refundedPiastres || 0) / 100 };
    }
    return r;
  });
}

/** عنوان الفاتورة بالإنجليزي جنب العربي — خريطة وقت القراءة، والويب بيختار حسب اللغة */
function withTitleEn(rows: any[]) {
  return rows.map((r) => ({ ...r, titleEn: invoiceTitleEn(r.title) }));
}

/** فواتير المستخدم: الطالب بيشوف فواتيره، المدرس بيشوف فواتير أكاديميته */
export async function listInvoices(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const u = ctx.user!;
    if (u.role === "teacher" || u.role === "platform_admin") {
      const list = await M.Invoice.find({}).sort({ createdAt: -1 }).limit(100).lean();
      return ok({ invoices: withTitleEn(await reflectRefunds(list)) });
    }
    const sids = await myStudentIds(u);
    const list = sids.length ? await M.Invoice.find({ studentId: { $in: sids } }).sort({ createdAt: -1 }).lean() : [];
    return ok({ invoices: withTitleEn(await reflectRefunds(list)) });
  });
}

/** درس واحد من السيرفر (مع فحص الصلاحية) — بتستخدمه صفحة الدرس لما تفتح من بانل الطالب */
export async function getLesson(ctx: Ctx, lessonId: string) {
  return inTenant(ctx, async () => {
    if (!isId(lessonId)) return err("LESSON_NOT_FOUND", 404);
    const c: any = await M.Course.findOne({ "lessons._id": lessonId }).lean();
    if (!c) return err("LESSON_NOT_FOUND", 404);
    const lesson = (c.lessons ?? []).find((l: any) => String(l._id) === String(lessonId));
    const u = ctx.user!;
    let completed: string[] = [];
    if (u.role === "student" || u.role === "parent") {
      const sids = await myStudentIds(u);
      const enr: any = sids.length ? await M.Enrollment.findOne({ courseId: String(c._id), studentId: { $in: sids } }).lean() : null;
      const entitled = !!enr && (enr.paid === true || (enr.paidTotal ?? 0) > 0);
      if (!entitled && !lesson.free) return err("PAYWALL", 402, { courseTitle: c.title });
      completed = (enr?.completedLessons ?? []).map(String);
    }
    return ok({
      lesson: {
        id: String(lesson._id), title: lesson.title, durationSec: lesson.durationSec ?? 0,
        free: !!lesson.free, unitId: lesson.unitId ?? null,
        allowDownload: lesson.allowDownload === true, audioUrl: lesson.audioUrl || null,
        content: lesson.content || "", summary: lesson.summary || "",
      },
      course: { id: String(c._id), title: c.title, lessonsCount: (c.lessons ?? []).length },
      lessons: (c.lessons ?? []).filter((l: any) => l.published).map((l: any) => ({ id: String(l._id), title: l.title, durationSec: l.durationSec ?? 0, free: !!l.free })),
      completed,
    });
  });
}

/** ملف طالب كامل للمدرس: كورساته، امتحاناته، مسابقاته، مدفوعاته، مشاهدته */
export async function getStudent(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    if (!isId(id)) return err("STUDENT_NOT_FOUND", 404);
    const s: any = await (M.Student as any).findById(id).lean();
    if (!s) return err("STUDENT_NOT_FOUND", 404);
    const enrollments: any[] = await M.Enrollment.find({ studentId: id }).lean() as any[];
    const attempts: any[] = await M.ExamAttempt.find({ studentId: id }).lean() as any[];
    const invoices: any[] = await M.Invoice.find({ studentId: id }).sort({ createdAt: -1 }).lean() as any[];
    const entries: any[] = await M.ContestEntry.find({ studentId: id }).lean() as any[];
    const events: any[] = await M.WatchEvent.find({ studentId: id }).lean() as any[];
    const courses: any[] = await M.Course.find({ _id: { $in: enrollments.map((e) => e.courseId) } }).lean() as any[];
    const contests: any[] = await M.Contest.find({ _id: { $in: entries.map((e) => e.contestId) } }).lean() as any[];
    const watchedSec = events.reduce((n, e) => n + (e.watchedSec || 0), 0);
    return ok({
      student: { id: String(s._id), name: s.name, phone: s.phone, email: s.email, grade: s.grade, xp: s.xp ?? 0, lastSeenAt: s.lastSeenAt ?? null },
      courses: enrollments.map((e) => {
        const c = courses.find((x) => String(x._id) === String(e.courseId));
        const parts = (e.installments ?? []) as any[];
        return {
          courseId: String(e.courseId), title: c?.title ?? "",
          paid: !e.refundedAt && (e.paid === true || (e.paidTotal ?? 0) > 0),
          refundedAt: e.refundedAt ?? null,
          paidTotal: e.paidTotal ?? 0, totalPrice: e.totalPrice ?? c?.price ?? 0,
          progressPct: e.progressPct ?? 0, completedLessons: (e.completedLessons ?? []).length,
          installments: { parts: parts.length, paidParts: parts.filter((i) => i.status === "paid").length, nextAmount: parts.find((i) => i.status === "due")?.amount ?? 0 },
        };
      }),
      attempts: attempts.map((a) => ({ score: a.score ?? 0, maxScore: a.maxScore ?? 0, submittedAt: a.submittedAt ?? null })),
      contests: entries.map((e) => {
        const c = contests.find((x) => String(x._id) === String(e.contestId));
        return { title: c?.title ?? "مسابقة", score: e.score, total: e.total, submitted: !!e.submittedAt };
      }),
      invoices: invoices.map((i) => ({ title: i.title, amount: i.amount, status: i.status, at: i.createdAt })),
      watchedMinutes: Math.round(watchedSec / 60),
    });
  });
}

/** ملفي أنا: مستواي ونتايجه ومسابقاتي وشهاداتي (طالب) أو أبنائي (ولي أمر) */
export async function getMyProfile(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const u = ctx.user!;
    const sids = await myStudentIds(u);
    if (!sids.length) return ok({ profile: null, attempts: [], contests: [], certificates: [], invoices: [] });
    const student: any = await (M.Student as any).findById(sids[0]).lean();
    const attempts: any[] = await M.ExamAttempt.find({ studentId: { $in: sids } }).lean() as any[];
    const entries: any[] = await M.ContestEntry.find({ studentId: { $in: sids } }).lean() as any[];
    const contests: any[] = await M.Contest.find({ _id: { $in: entries.map((e) => e.contestId) } }).lean() as any[];
    const certs: any[] = await M.Certificate.find({ studentId: { $in: sids } }).lean() as any[];
    const invoices: any[] = await M.Invoice.find({ studentId: { $in: sids } }).sort({ createdAt: -1 }).lean() as any[];
    const xp = student?.xp ?? 0;
    const level = Math.max(1, Math.floor(xp / 500) + 1);
    const submitted = attempts.filter((a) => a.submittedAt);
    const avg = submitted.length ? Math.round(submitted.reduce((n, a) => n + (a.score || 0), 0) / submitted.length) : 0;
    return ok({
      profile: { id: String(student?._id ?? ""), name: student?.name ?? "", grade: student?.grade ?? "", xp, level, nextLevelXp: level * 500, avgScore: avg },
      attempts: attempts.map((a) => ({ score: a.score ?? 0, maxScore: a.maxScore ?? 0, submitted: !!a.submittedAt })),
      contests: entries.map((e) => {
        const c = contests.find((x) => String(x._id) === String(e.contestId));
        return { title: c?.title ?? "مسابقة", score: e.score, total: e.total, submitted: !!e.submittedAt };
      }),
      certificates: certs.map((c) => ({ title: c.title, code: c.code ?? c.serial ?? "" })),
      invoices: invoices.map((i) => ({ title: i.title, amount: i.amount, status: i.status })),
    });
  });
}

/** تعديل بيانات المستخدم نفسه: الاسم/الموبايل/الصف، وتغيير الباسورد بشرط الباسورد الحالي */
export async function updateMyProfile(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const u = ctx.user!;
    const b: any = ctx.body || {};
    const user: any = await M.User.findById(u.userId);
    if (!user) return err("NOT_FOUND", 404);

    const name = b.name !== undefined ? String(b.name).trim() : undefined;
    if (name !== undefined) {
      if (name.length < 2) return err("VALIDATION", 400, { field: "name", hint: "الاسم قصير جدًا" });
      if (name.length > 80) return err("VALIDATION", 400, { field: "name", hint: "الاسم طويل جدًا" });
      user.name = name;
    }
    if (b.phone !== undefined) {
      const phone = String(b.phone).replace(/\s+/g, "");
      if (phone && !/^\+?\d{8,15}$/.test(phone)) return err("VALIDATION", 400, { field: "phone", hint: "رقم الموبايل مش صح" });
      user.phone = phone || undefined;
    }

    // تغيير الباسورد: لازم الباسورد الحالي، والجديد ٦ حروف على الأقل
    let passwordChanged = false;
    if (b.newPassword !== undefined && String(b.newPassword).length) {
      const current = String(b.currentPassword || "");
      const next = String(b.newPassword);
      if (!verifyPassword(current, user.passwordHash || "")) {
        return err("WRONG_PASSWORD", 400, { field: "currentPassword", hint: "الباسورد الحالي مش صح" });
      }
      if (next.length < 6) return err("VALIDATION", 400, { field: "newPassword", hint: "الباسورد الجديد لازم ٦ حروف على الأقل" });
      user.passwordHash = hashPassword(next);
      passwordChanged = true;
    }
    await user.save();

    // أمن: أي تغيير باسورد بيلغي كل الجلسات التانية أوتوماتيك.
    // الجلسة اللي عملت التغيير بس هي اللي تفضل شغالة — أي توكن قديم (حتى لو مسروق) بيبقى ولا حاجة.
    let revokedSessions = 0;
    if (passwordChanged) {
      const current = sessionFromCookies();
      const keep = current && String(current.uid) === String(u.userId) ? current.jti : undefined;
      const q: any = { userId: u.userId, revokedAt: null };
      if (keep) q.jti = { $ne: keep };
      const res: any = await (M.Session as any).updateMany(q, { $set: { revokedAt: new Date() } });
      cacheForUser(String(u.userId));
      revokedSessions = res?.modifiedCount ?? 0;
    }

    // الطالب: نحدّث سجل الطالب كمان (الاسم والصف) عشان التقارير والجداول
    let grade: string | undefined;
    if (user.studentId) {
      const st: any = await M.Student.findById(user.studentId);
      if (st) {
        if (name !== undefined) st.name = name;
        if (b.grade !== undefined) { st.grade = String(b.grade).slice(0, 60); grade = st.grade; }
        if (b.phone !== undefined) st.phone = user.phone;
        await st.save();
        grade = grade ?? st.grade;
      }
    }
    return ok({
      updated: true, passwordChanged, revokedSessions,
      profile: { id: String(user._id), name: user.name || "", phone: user.phone || "", grade: grade || "", role: user.role },
    });
  });
}

/** صيانة بيانات: تصفير الاشتراكات المدفوعة اللي مالهاش مبلغ مسجّل (idempotent) */
export async function fixPaidTotals(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    if (String(ctx.body?.maintenanceKey ?? "") !== String(process.env.MAINTENANCE_KEY ?? "") || !process.env.MAINTENANCE_KEY) return err("FORBIDDEN", 403);

    const enrs: any[] = await M.Enrollment.find({ paid: true }).lean() as any[];
    const broken = enrs.filter((e) => !(e.paidTotal > 0));
    for (const e of broken) {
      const c: any = await M.Course.findById(e.courseId).lean();
      const amount = e.totalPrice > 0 ? e.totalPrice : (c?.price ?? 0);
      await M.Enrollment.updateOne({ _id: e._id }, { $set: { paidTotal: amount, totalPrice: amount } });
    }
    return ok({ checked: enrs.length, fixed: broken.length });
  });
}

/** تنظيف بيانات الاختبار (platform_admin): مستخدمين وطلاب ومستأجرين بالاسم، وتحويلات معلّقة */
export async function cleanupTestData(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    if (String(ctx.body?.maintenanceKey ?? "") !== String(process.env.MAINTENANCE_KEY ?? "") || !process.env.MAINTENANCE_KEY) return err("FORBIDDEN", 403);

    const emails: string[] = Array.isArray(ctx.body.emails) ? ctx.body.emails : [];
    const slugs: string[] = Array.isArray(ctx.body.slugs) ? ctx.body.slugs : [];
    const resetPayouts = ctx.body.resetPayouts === true;
    const out: any = { users: 0, students: 0, tenants: 0, enrollments: 0, attempts: 0, entries: 0, invoices: 0, payments: 0, parents: 0, payouts: 0 };

    const users: any[] = emails.length ? await M.User.find({ email: { $in: emails } }).lean() as any[] : [];
    const studentIds = users.map((u) => u.studentId).filter(Boolean);
    const parentIds = users.map((u) => u.parentId).filter(Boolean);
    if (studentIds.length) {
      out.enrollments += (await M.Enrollment.deleteMany({ studentId: { $in: studentIds } })).deletedCount;
      out.attempts += (await M.ExamAttempt.deleteMany({ studentId: { $in: studentIds } })).deletedCount;
      out.entries += (await M.ContestEntry.deleteMany({ studentId: { $in: studentIds } })).deletedCount;
      out.invoices += (await M.Invoice.deleteMany({ studentId: { $in: studentIds } })).deletedCount;
      out.payments += (await M.Payment.deleteMany({ studentId: { $in: studentIds } })).deletedCount;
      out.students += (await (M.Student as any).deleteMany({ _id: { $in: studentIds } })).deletedCount;
    }
    if (parentIds.length) {
      await M.ParentLink.deleteMany({ parentId: { $in: parentIds } });
      out.parents += (await (M.Parent as any).deleteMany({ _id: { $in: parentIds } })).deletedCount;
    }
    if (users.length) {
      await M.Session.deleteMany({ userId: { $in: users.map((u) => u._id) } });
      out.users += (await M.User.deleteMany({ _id: { $in: users.map((u) => u._id) } })).deletedCount;
    }

    for (const slug of slugs) {
      const t: any = await (M.Tenant as any).findOne({ slug }).lean();
      if (!t) continue;
      const tid = String(t._id);
      const scoped: [string, any][] = [
        ["Enrollment", M.Enrollment], ["ExamAttempt", M.ExamAttempt], ["ContestEntry", M.ContestEntry],
        ["Contest", M.Contest], ["Invoice", M.Invoice], ["Payment", M.Payment], ["Course", M.Course],
        ["Student", M.Student], ["User", M.User], ["Session", M.Session], ["Certificate", M.Certificate],
        ["Payout", M.Payout], ["ParentLink", M.ParentLink], ["Parent", M.Parent],
      ];
      for (const [, model] of scoped) {
        if (!model) continue;
        try { await (model as any).deleteMany({ tenantId: t._id }); } catch {}
      }
      await (M.Tenant as any).deleteOne({ _id: t._id });
      out.tenants += 1;
      out.deletedTenant = slug;
    }

    if (resetPayouts) {
      out.payouts += (await (M.Payout as any).deleteMany({ status: { $in: ["pending", "requested"] } })).deletedCount;
    }
    return ok(out);
  });
}

/** كل بيانات صفحة «حسابي» في طلب واحد — بدل ٤ طلبات متوازية */
export async function meOverview(ctx: Ctx) {
  const grab = async (fn: (c: Ctx) => Promise<Response>) => {
    try { const r = await fn(ctx); return await r.json().catch(() => ({})); } catch { return {}; }
  };
  // ?parts=profile,courses — تحميل جزء بس (أول رسم محتاج الحساب والكورسات بس)
  const partsParam = String(ctx.query?.get?.("parts") || "").trim();
  const parts = partsParam ? new Set(partsParam.split(",").map((x) => x.trim()).filter(Boolean)) : null;
  const want = (k: string) => !parts || parts.has(k);
  const [profile, courses, invoices, exams] = await Promise.all([
    want("profile") ? grab(getMyProfile) : Promise.resolve({}),
    want("courses") ? grab(listCourses) : Promise.resolve({}),
    want("invoices") ? grab(listInvoices) : Promise.resolve({}),
    want("exams") ? grab(listExams) : Promise.resolve({}),
  ]);
  // بتتنادى بره inTenant: ctx.user بيتظبط جوه النداءات اللي فوق. لو فضل فاضي (توكن غلط أو جلسة ملغية) لازم 401 مش 500
  if (!ctx.user) return err("UNAUTHENTICATED", 401);
  // لازم سياق مستأجر للقراءة من User (الدالة دي بتتنادى بره inTenant)
  const me: any = ctx.user
    ? await runAs(ctx.user as any, () => M.User.findById(ctx.user!.userId).select("studentId role name").lean())
    : null;
  return ok({
    studentId: me?.studentId ? String(me.studentId) : null,
    role: me?.role || ctx.user!.role,
    name: me?.name || "",
    profile: profile?.profile || profile || {},
    courses: courses?.courses || [],
    enrollments: courses?.enrollments || [],
    invoices: invoices?.invoices || [],
    exams: exams?.exams || [],
    attempts: exams?.attempts || [],
  });
}
