import { M } from "./models";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";
import { runAs } from "./tenant";
import { connect } from "./db";
import { sessionFromCookies } from "./auth";

/** ============ سجل الميزات ============
 * كل قدرة على المنصة لها معرّف ثابت. السوبر أدمن يقدر يشغّلها أو يطفيها
 * للمنصة كلها أو لمدرس معيّن، والباقة بتحدد الافتراضي.
 */
export type FeatureDef = {
  id: string;
  name: string;
  desc: string;
  group: string;
  /** مفعّلة افتراضيًا لو مفيش باقة ولا استثناء */
  default: boolean;
  /** الباقات اللي بتفتحها (slug) */
  plans: string[];
  /** مسارات API محمية بيها */
  guards?: string[];
  /** حزمة التخصص (للأدوات) */
  pack?: string;
};

export const FEATURES: FeatureDef[] = [
  { id: "courses", name: "الكورسات", desc: "إنشاء وإدارة الكورسات والطلاب المشتركين", group: "المحتوى", default: true, plans: ["free", "pro", "centre"] },
  { id: "builder", name: "باني الكورسات", desc: "أبواب ووحدات ودروس وأنواع محتوى متعددة", group: "المحتوى", default: true, plans: ["free", "pro", "centre"] },
  { id: "exams", name: "الامتحانات", desc: "امتحانات بتصحيح آلي ونتائج", group: "المحتوى", default: true, plans: ["free", "pro", "centre"] },
  { id: "assignments", name: "الواجبات", desc: "واجبات وتسليم وتصحيح", group: "المحتوى", default: true, plans: ["free", "pro", "centre"] },
  { id: "questions", name: "اسأل المعلم", desc: "أسئلة الطلبة على الدروس ورد المدرس", group: "الطلاب", default: true, plans: ["free", "pro", "centre"] },
  { id: "meetings", name: "الحصص المباشرة", desc: "غرفة بث داخل المنصة", group: "الطلاب", default: true, plans: ["free", "pro", "centre"] },
  { id: "access_codes", name: "أكواد الدخول", desc: "كود يفتح كورس أو أكتر من غير تسجيل", group: "الطلاب", default: true, plans: ["free", "pro", "centre"] },
  { id: "parents", name: "بوابة ولي الأمر", desc: "متابعة الأبناء والتقارير الأسبوعية", group: "الطلاب", default: true, plans: ["free", "pro", "centre"] },
  { id: "certificates", name: "الشهادات", desc: "شهادة عند إتمام الكورس", group: "الطلاب", default: true, plans: ["free", "pro", "centre"] },
  { id: "manage", name: "إدارة الطلاب", desc: "بحث وملفات ومجموعات وإجراءات جماعية", group: "الطلاب", default: true, plans: ["free", "pro", "centre"] },
  { id: "coupons", name: "الكوبونات والمدفوعات", desc: "كوبونات خصم ومحفظة وتحصيل", group: "التشغيل", default: true, plans: ["free", "pro", "centre"] },
  { id: "site", name: "موقع الأكاديمية والنشر", desc: "محرر الموقع والنشر على لينك", group: "التشغيل", default: true, plans: ["free", "pro", "centre"] },
  { id: "directory", name: "الظهور في الدليل", desc: "ظهور الأكاديمية في دليل المنصة", group: "النمو", default: true, plans: ["free", "pro", "centre"] },
  { id: "contests", name: "المسابقات", desc: "مسابقات ولوحة صدارة", group: "النمو", default: true, plans: ["free", "pro", "centre"] },
  { id: "analytics", name: "تقارير متقدمة", desc: "تحليلات الحضور والدرجات والتحويل", group: "النمو", default: true, plans: ["free", "pro", "centre"] },
  { id: "team", name: "فريق العمل والصلاحيات", desc: "إضافة أعضاء فريق بأدوار وصلاحيات لكل مدرس", group: "الفريق", default: false, plans: ["trial", "pro", "centre"] },
  { id: "bulk", name: "الإجراءات الجماعية", desc: "تحديد طلاب بالجملة وإضافة لمجموعة أو إرسال دعوة", group: "الفريق", default: true, plans: ["free", "pro", "centre"] },
];


/** ============ مكتبة الأدوات ============
 * كل أداة ميزة في السجل: ليها مفتاح، باقة، تجاوز عام، تجاوز لمدرس، وسعر منفرد اختياري.
 */
export const TOOL_PACKS = [
  { id: "general", name: "حزمة عامة", desc: "أدوات تفيد أي مدرس مهما كان تخصصه", subjects: [] },
  { id: "math", name: "رياضيات", desc: "معادلات ورسم دوال وحاسبة", subjects: ["رياضيات", "فيزياء"] },
  { id: "science", name: "علوم", desc: "جدول دوري ومحوّل وحدات ومخطط تجربة", subjects: ["علوم", "كيمياء", "أحياء", "فيزياء"] },
  { id: "languages", name: "لغات", desc: "نطق ومفردات وتصريف أفعال", subjects: ["انجليزي", "إنجليزي", "فرنساوي", "ألماني", "English"] },
  { id: "arabic", name: "لغة عربية", desc: "تشكيل النص وبطاقات إعراب", subjects: ["عربي", "لغة عربية"] },
  { id: "social", name: "دراسات وتاريخ", desc: "خط زمني وخرائط", subjects: ["دراسات", "تاريخ", "جغرافيا"] },
  { id: "quran", name: "قرآن وعلوم دينية", desc: "آيات للحفظ ومتابعة مراجعة", subjects: ["قرآن", "دين", "تربية دينية"] },
];

const TOOLS: { id: string; name: string; desc: string; pack: string }[] = [
  { id: "tool_timer", name: "مؤقت الحصة", desc: "عداد تنازلي بأصوات تنبيه", pack: "general" },
  { id: "tool_wheel", name: "عجلة الاختيار", desc: "تسحب اسم طالب عشوائي من الكورس", pack: "general" },
  { id: "tool_groups", name: "تقسيم مجموعات", desc: "يقسم الطلاب لمجموعات بعدد أو عشوائي", pack: "general" },
  { id: "tool_attendance", name: "حضور سريع", desc: "تعلّم حضور/غياب بضغطة وتتخزن", pack: "general" },
  { id: "tool_points", name: "نقاط السلوك", desc: "نقاط للمشاركة والواجب وترتيب ظاهر", pack: "general" },
  { id: "tool_qr", name: "أكواد QR", desc: "كود للحصة أو الكورس أو المسابقة", pack: "general" },
  { id: "tool_cards", name: "بطاقات مراجعة", desc: "بطاقات سؤال/جواب للمراجعة", pack: "general" },
  { id: "tool_board", name: "سبورة الرسم", desc: "اشرح على السبورة واحفظ الصورة", pack: "general" },
  { id: "tool_charts", name: "رسوم بيانية", desc: "تقدم الطالب ودرجاته على رسم واضح", pack: "general" },
  { id: "tool_mindmap", name: "خريطة ذهنية", desc: "من عناوين الدرس تطلع خريطة ذهنية", pack: "general" },
  { id: "tool_roadmap", name: "روود ماب الكورس", desc: "خط زمني بالدروس والامتحانات", pack: "general" },
  { id: "tool_gradecalc", name: "حاسبة الدرجات", desc: "أوزان وتقدير نهائي", pack: "general" },
  { id: "tool_questions", name: "مولّد أسئلة", desc: "أسئلة اختيار من متعدد من نص أو PDF", pack: "general" },
  { id: "tool_certs", name: "الشهادات", desc: "قوالب شهادات وتوقيع وPDF وتحقق", pack: "general" },
  { id: "tool_equations", name: "محرر المعادلات", desc: "كتابة معادلات رياضية وإدراجها", pack: "math" },
  { id: "tool_grapher", name: "رسم الدوال", desc: "رسم أي دالة بيانيًا", pack: "math" },
  { id: "tool_problems", name: "مولّد مسائل", desc: "مسائل متشابهة بأرقام جديدة", pack: "math" },
  { id: "tool_calculator", name: "حاسبة علمية", desc: "حاسبة بخطوات الحل", pack: "math" },
  { id: "tool_periodic", name: "الجدول الدوري", desc: "جدول تفاعلي للعناصر", pack: "science" },
  { id: "tool_units", name: "محوّل الوحدات", desc: "تحويل بين وحدات القياس", pack: "science" },
  { id: "tool_experiment", name: "مخطط تجربة", desc: "خطوات التجربة والأدوات والنتيجة", pack: "science" },
  { id: "tool_speak", name: "نطق الكلمة", desc: "نطق صوتي لأي كلمة إنجليزية", pack: "languages" },
  { id: "tool_vocab", name: "بطاقات المفردات", desc: "مفردات وترجمتها ومراجعة", pack: "languages" },
  { id: "tool_conjugate", name: "تصريف الأفعال", desc: "تصريف الأفعال في الأزمنة", pack: "languages" },
  { id: "tool_tashkeel", name: "تشكيل النص", desc: "تشكيل تلقائي للنص العربي", pack: "arabic" },
  { id: "tool_irab", name: "بطاقات إعراب", desc: "إعراب الكلمات والجمل", pack: "arabic" },
  { id: "tool_timeline", name: "خط زمني وخرائط", desc: "أحداث وخرائط للدروس", pack: "social" },
  { id: "tool_quran", name: "آيات للحفظ", desc: "متابعة حفظ ومراجعة الآيات", pack: "quran" },
];

for (const t of TOOLS) {
  FEATURES.push({
    id: t.id, name: t.name, desc: t.desc, group: "الأدوات",
    default: t.pack === "general", plans: t.pack === "general" ? ["free", "pro", "centre"] : ["pro", "centre"],
    pack: t.pack,
  });
}
export const TOOL_IDS = TOOLS.map((t) => t.id);
export const TOOL_META = TOOLS;

export const FEATURE_IDS = FEATURES.map((f) => f.id);

export const DEFAULT_PLANS = [
  { slug: "free", name: "الباقة المجانية", tagline: "كل الأساسيات بدون كارت", price: 0, days: 30, features: FEATURES.filter((f) => f.plans.includes("free") && f.id !== "team").map((f) => f.id), isDefault: true, available: true, sort: 10 },
  { slug: "pro", name: "باقة المحترف", tagline: "بتفتح فريق العمل والصلاحيات", price: 0, days: 30, features: FEATURES.filter((f) => f.plans.includes("pro")).map((f) => f.id), isDefault: false, available: false, sort: 20 },
  { slug: "centre", name: "باقة المركز", tagline: "للسناتر والأكاديميات الكبيرة", price: 0, days: 30, features: FEATURES.filter((f) => f.plans.includes("centre")).map((f) => f.id), isDefault: false, available: false, sort: 30 },
];

/** بذر الباقات لو لسه مفيش (مرة واحدة) */
export async function ensurePlans() {
  await connect();
  const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };
  const count = await runAs(admin, () => (M.Plan as any).countDocuments({}));
  if (count > 0) {
    // مزامنة خفيفة: أي ميزة اتضافت لباقة في الكود بتتضاف للباقة المحفوظة (بدون حذف أي حاجة)
    for (const p of DEFAULT_PLANS) {
      const doc: any = await runAs(admin, () => (M.Plan as any).findOne({ slug: p.slug }).lean());
      if (!doc) continue;
      const current: string[] = doc.features || [];
      const missing = (p.features as string[]).filter((f) => !current.includes(f));
      if (missing.length) {
        await runAs(admin, () => (M.Plan as any).updateOne({ slug: p.slug }, { $set: { features: [...current, ...missing] } }));
      }
    }
    return;
  }
  for (const p of DEFAULT_PLANS) {
    await runAs(admin, () => M.Plan.create({ ...p, currency: "EGP" }));
  }
}

type FeatureState = { id: string; enabled: boolean; source: "default" | "plan" | "global" | "tenant" };

export type ResolvedFeatures = {
  plan: string;
  planName: string;
  features: FeatureState[];
  enabled: Record<string, boolean>;
};

async function loadOverrides() {
  await connect();
  const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };
  const doc: any = await runAs(admin, () => (M.Setting as any).findOne({ key: "features" }).lean());
  const v = doc?.value || {};
  return { global: (v.global || {}) as Record<string, boolean>, tenants: (v.tenants || {}) as Record<string, Record<string, boolean>> };
}

/** الحالة النهائية لكل ميزة لمدرس معيّن */
export async function resolveFeatures(tenant: any): Promise<ResolvedFeatures> {
  await ensurePlans();
  const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };
  const plans: any[] = await runAs(admin, () => (M.Plan as any).find({}).lean()) as any[];
  const { global, tenants } = await loadOverrides();
  const planSlug = String(tenant?.plan || "free");
  const plan = plans.find((p) => p.slug === planSlug) || plans.find((p) => p.isDefault) || plans[0];
  const planFeatures: string[] = plan?.features || [];
  const tenantOverrides = tenants[String(tenant?._id || tenant?.id || "")] || {};

  const isTrial = planSlug === "trial";
  const features: FeatureState[] = FEATURES.map((f) => {
    const inPlan = planFeatures.includes(f.id);
    // الباقة التجريبية بتفتح الميزات اللي معلّمة إنها متاحة في trial (زي فريق العمل بحد ٣)
    const trialAllows = isTrial && (f.plans || []).includes("trial");
    let enabled = inPlan || f.default || trialAllows;
    let source: FeatureState["source"] = inPlan ? "plan" : (trialAllows ? "plan" : "default");
    if (typeof global[f.id] === "boolean") { enabled = global[f.id]; source = "global"; }
    if (typeof tenantOverrides[f.id] === "boolean") { enabled = tenantOverrides[f.id]; source = "tenant"; }
    return { id: f.id, enabled, source };
  });

  const enabled: Record<string, boolean> = {};
  features.forEach((f) => { enabled[f.id] = f.enabled; });
  return { plan: plan?.slug || planSlug, planName: plan?.name || planSlug, features, enabled };
}

export async function featureEnabled(tenant: any, id: string): Promise<boolean> {
  const r = await resolveFeatures(tenant);
  return !!r.enabled[id];
}

/** بوابة للـAPI: بترفض الطلب لو الميزة مقفولة */
export async function requireFeature(ctx: Ctx, id: string): Promise<boolean> {
  if (!ctx.user) return false;
  if (ctx.user.role === "platform_admin") return true;
  const tenant: any = await M.Tenant.findById(ctx.user.tenantId).lean();
  if (!tenant) return false;
  const on = await featureEnabled(tenant, id);
  if (!on) return false;
  return true;
}

/** بوابة جاهزة للاستخدام في الراوتر: بترجع Response لو الميزة مقفولة، أو null لو ماشي */
export async function gate(featureId: string): Promise<Response | null> {
  try {
    const s = sessionFromCookies();
    if (!s || !s.tid) return null;
    if (s.role === "platform_admin") return null;
    await connect();
    const tenant: any = await M.Tenant.findById(s.tid).lean();
    if (!tenant) return null;
    const on = await featureEnabled(tenant, featureId);
    if (on) return null;
    return featureOffResponse(featureId);
  } catch {
    return null;
  }
}

export function featureOffResponse(id: string, planId?: string) {
  const f = FEATURES.find((x) => x.id === id);
  const plans = (f?.plans || []).filter(Boolean);
  const planNames: Record<string, string> = { trial: "التجريبية", free: "المجانية", pro: "الاحترافية", centre: "السنتر" };
  const where = plans.length ? `متاحة في باقات: ${plans.map((p) => planNames[p] || p).join(" / ")}` : "مش متاحة في أي باقة حاليًا";
  const current = planId ? ` باقتك الحالية «${planNames[planId] || planId}»` : "";
  return err("FEATURE_DISABLED", 403, {
    feature: id,
    plans,
    hint: `ميزة «${f?.name || id}» مش موجودة في${current} — ${where}.`,
  });
}

/* ============================ API: المدرس ============================ */

export async function myFeatures(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const tenant: any = await M.Tenant.findById(ctx.user!.tenantId).lean();
    if (!tenant) return err("TENANT_NOT_FOUND", 404);
    const resolved = await resolveFeatures(tenant);
    return ok({
      plan: resolved.plan,
      planName: resolved.planName,
      features: resolved.features.map((f) => {
        const def = FEATURES.find((x) => x.id === f.id)!;
        return { ...def, enabled: f.enabled, source: f.source };
      }),
    });
  });
}

/* ============================ API: الأدمن ============================ */

async function saveOverrides(next: { global: Record<string, boolean>; tenants: Record<string, Record<string, boolean>> }) {
  const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };
  await runAs(admin, () => (M.Setting as any).findOneAndUpdate({ key: "features" }, { $set: { value: next } }, { upsert: true }));
}

export async function adminFeatureMatrix(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    await ensurePlans();
    const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };
    const plans: any[] = await runAs(admin, () => (M.Plan as any).find({}).sort({ sort: 1 }).lean()) as any[];
    const { global, tenants } = await loadOverrides();
    const tenantRows: any[] = await runAs(admin, () => (M.Tenant as any).find({}).select("name slug plan status subscriptionEndsAt").limit(300).lean()) as any[];
    return ok({
      features: FEATURES,
      plans: plans.map((p) => ({ id: String(p._id), slug: p.slug, name: p.name, price: p.price, days: p.days, features: p.features || [], available: p.available !== false, isDefault: !!p.isDefault, sort: p.sort ?? 100 })),
      global,
      tenants: tenantRows.map((t) => ({
        id: String(t._id), name: t.name, slug: t.slug, plan: t.plan || "free", status: t.status,
        endsAt: t.subscriptionEndsAt || null, overrides: tenants[String(t._id)] || {},
      })),
    });
  });
}

export async function adminSetFeature(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    const id = String(ctx.body.featureId || "");
    if (!FEATURE_IDS.includes(id)) return err("FEATURE_UNKNOWN", 404);
    const enabled = ctx.body.enabled;
    const scope = String(ctx.body.scope || "global");
    const { global, tenants } = await loadOverrides();
    if (scope === "tenant") {
      const tid = String(ctx.body.tenantId || "");
      if (!tid) return err("TENANT_REQUIRED", 400);
      const map = { ...(tenants[tid] || {}) };
      if (enabled === null || enabled === undefined) delete map[id];
      else map[id] = !!enabled;
      tenants[tid] = map;
    } else {
      if (enabled === null || enabled === undefined) delete global[id];
      else global[id] = !!enabled;
    }
    await saveOverrides({ global, tenants });
    return ok({ featureId: id, scope, enabled: enabled ?? null });
  });
}

export async function adminPlans(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    await ensurePlans();
    const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };
    if (ctx.method === "GET") {
      const plans: any[] = await runAs(admin, () => (M.Plan as any).find({}).sort({ sort: 1 }).lean()) as any[];
      return ok({ plans: plans.map((p) => ({ id: String(p._id), slug: p.slug, name: p.name, tagline: p.tagline, price: p.price, currency: p.currency, days: p.days, features: p.features || [], available: p.available !== false, isDefault: !!p.isDefault, sort: p.sort ?? 100 })) });
    }
    if (ctx.method === "POST") {
      const b = ctx.body || {};
      const slug = String(b.slug || "").trim().toLowerCase().replace(/[^a-z0-9-]/g, "-");
      if (slug.length < 2) return err("SLUG_REQUIRED", 400);
      const exists = await runAs(admin, () => (M.Plan as any).findOne({ slug }).lean());
      if (exists) return err("PLAN_EXISTS", 409);
      const p = await runAs(admin, () => M.Plan.create({
        slug, name: b.name || slug, tagline: b.tagline || "",
        price: Number(b.price || 0), currency: b.currency || "EGP", days: Number(b.days || 30),
        features: Array.isArray(b.features) ? b.features.filter((x: string) => FEATURE_IDS.includes(x)) : [],
        available: b.available !== false, sort: Number(b.sort || 100),
      }));
      return ok({ plan: p }, 201);
    }
    return err("METHOD_NOT_ALLOWED", 405);
  });
}

export async function adminPlanUpdate(ctx: Ctx, slug: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };
    const plan: any = await runAs(admin, () => (M.Plan as any).findOne({ slug }));
    if (!plan) return err("PLAN_NOT_FOUND", 404);
    if (ctx.method === "DELETE") {
      if (plan.isDefault) return err("PLAN_DEFAULT_PROTECTED", 409);
      await runAs(admin, () => (M.Plan as any).deleteOne({ _id: plan._id }));
      return ok({ deleted: true });
    }
    const b = ctx.body || {};
    if (b.name !== undefined) plan.name = String(b.name);
    if (b.tagline !== undefined) plan.tagline = String(b.tagline);
    if (b.price !== undefined) plan.price = Number(b.price);
    if (b.days !== undefined) plan.days = Number(b.days);
    if (b.available !== undefined) plan.available = !!b.available;
    if (b.sort !== undefined) plan.sort = Number(b.sort);
    if (Array.isArray(b.features)) plan.features = b.features.filter((x: string) => FEATURE_IDS.includes(x));
    if (b.isDefault === true) {
      await runAs(admin, () => (M.Plan as any).updateMany({}, { $set: { isDefault: false } }));
      plan.isDefault = true;
    }
    await plan.save();
    return ok({ plan });
  });
}

/** تعيين باقة لمدرس: مع تمديد أو تعليق */
export async function adminAssignPlan(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };
    const tenant: any = await runAs(admin, () => (M.Tenant as any).findById(ctx.body.tenantId));
    if (!tenant) return err("TENANT_NOT_FOUND", 404);
    const slug = String(ctx.body.plan || "").trim();
    if (slug) {
      const plan: any = await runAs(admin, () => (M.Plan as any).findOne({ slug }).lean());
      if (!plan) return err("PLAN_NOT_FOUND", 404);
      tenant.plan = slug;
      tenant.lastPlan = slug;
      tenant.subscribedAt = tenant.subscribedAt || new Date();
      const days = Number(ctx.body.days ?? plan.days ?? 30);
      const base = tenant.subscriptionEndsAt && new Date(tenant.subscriptionEndsAt).getTime() > Date.now()
        ? new Date(tenant.subscriptionEndsAt).getTime()
        : Date.now();
      tenant.subscriptionEndsAt = new Date(base + days * 864e5);
      tenant.archiveAt = null;
      if (tenant.status === "archived" || tenant.status === "suspended" || tenant.status === "trial") tenant.status = "active";
    }
    if (ctx.body.extendDays) {
      const base = tenant.subscriptionEndsAt ? new Date(tenant.subscriptionEndsAt).getTime() : Date.now();
      tenant.subscriptionEndsAt = new Date(base + Number(ctx.body.extendDays) * 864e5);
    }
    if (ctx.body.status) tenant.status = String(ctx.body.status);
    await tenant.save();
    const resolved = await resolveFeatures(tenant);
    return ok({ tenant: { id: String(tenant._id), name: tenant.name, plan: tenant.plan, status: tenant.status, endsAt: tenant.subscriptionEndsAt }, features: resolved.features.filter((f) => f.enabled).map((f) => f.id) });
  });
}
