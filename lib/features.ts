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
  nameEn?: string;
  desc: string;
  descEn?: string;
  group: string;
  groupEn?: string;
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
  { id: "courses", name: "الكورسات", desc: "إنشاء وإدارة الكورسات والطلاب المشتركين", group: "المحتوى", nameEn: "Courses", descEn: "Create and manage courses and the students enrolled in them", groupEn: "Content", default: true, plans: ["free", "basic", "pro", "enterprise"] },
  { id: "builder", name: "باني الكورسات", desc: "أبواب ووحدات ودروس وأنواع محتوى متعددة", group: "المحتوى", nameEn: "Course builder", descEn: "Chapters, units, lessons and several content types", groupEn: "Content", default: true, plans: ["free", "basic", "pro", "enterprise"] },
  { id: "exams", name: "الامتحانات", desc: "امتحانات بتصحيح آلي ونتائج", group: "المحتوى", nameEn: "Exams", descEn: "Auto-graded exams with results", groupEn: "Content", default: true, plans: ["free", "basic", "pro", "enterprise"] },
  { id: "assignments", name: "الواجبات", desc: "واجبات وتسليم وتصحيح", group: "المحتوى", nameEn: "Assignments", descEn: "Assignments, submissions and grading", groupEn: "Content", default: true, plans: ["free", "basic", "pro", "enterprise"] },
  { id: "questions", name: "اسأل المعلم", desc: "أسئلة الطلبة على الدروس ورد المدرس", group: "الطلاب", nameEn: "Ask the teacher", descEn: "Students ask on lessons and the teacher replies", groupEn: "Students", default: true, plans: ["free", "basic", "pro", "enterprise"] },
  { id: "meetings", name: "الحصص المباشرة", desc: "غرفة بث داخل المنصة", group: "الطلاب", nameEn: "Live classes", descEn: "A streaming room inside the platform", groupEn: "Students", default: false, plans: ["pro", "enterprise"] },
  { id: "access_codes", name: "أكواد الدخول", desc: "كود يفتح كورس أو أكتر من غير تسجيل", group: "الطلاب", nameEn: "Access codes", descEn: "One code opens a course or more without signing up", groupEn: "Students", default: true, plans: ["free", "basic", "pro", "enterprise"] },
  { id: "parents", name: "بوابة ولي الأمر", desc: "متابعة الأبناء والتقارير الأسبوعية", group: "الطلاب", nameEn: "Parent portal", descEn: "Follow your children and the weekly reports", groupEn: "Students", default: true, plans: ["free", "basic", "pro", "enterprise"] },
  { id: "certificates", name: "الشهادات", desc: "شهادة عند إتمام الكورس", group: "الطلاب", nameEn: "Certificates", descEn: "A certificate when a course is finished", groupEn: "Students", default: false, plans: ["basic", "pro", "enterprise"] },
  { id: "manage", name: "إدارة الطلاب", desc: "بحث وملفات ومجموعات وإجراءات جماعية", group: "الطلاب", nameEn: "Student management", descEn: "Search, profiles, groups and bulk actions", groupEn: "Students", default: true, plans: ["free", "basic", "pro", "enterprise"] },
  { id: "coupons", name: "الكوبونات والمدفوعات", desc: "كوبونات خصم ومحفظة وتحصيل", group: "التشغيل", nameEn: "Coupons and payments", descEn: "Discount coupons, wallet and collection", groupEn: "Operations", default: false, plans: ["basic", "pro", "enterprise"] },
  { id: "site", name: "موقع الأكاديمية والنشر", desc: "محرر الموقع والنشر على لينك", group: "التشغيل", nameEn: "Academy site and publishing", descEn: "Site editor and publishing on your own link", groupEn: "Operations", default: true, plans: ["free", "basic", "pro", "enterprise"] },
  { id: "directory", name: "الظهور في الدليل", desc: "ظهور الأكاديمية في دليل المنصة", group: "النمو", nameEn: "Directory listing", descEn: "Your academy shows in the platform directory", groupEn: "Growth", default: false, plans: ["pro", "enterprise"] },
  { id: "contests", name: "المسابقات", desc: "مسابقات ولوحة صدارة", group: "النمو", nameEn: "Contests", descEn: "Contests and a leaderboard", groupEn: "Growth", default: false, plans: ["basic", "pro", "enterprise"] },
  { id: "analytics", name: "تقارير متقدمة", desc: "تحليلات الحضور والدرجات والتحويل", group: "النمو", nameEn: "Advanced reports", descEn: "Attendance, grades and conversion analytics", groupEn: "Growth", default: false, plans: ["basic", "pro", "enterprise"] },
  { id: "team", name: "فريق العمل والصلاحيات", desc: "إضافة أعضاء فريق بأدوار وصلاحيات لكل مدرس", group: "الفريق", nameEn: "Team and permissions", descEn: "Add team members with roles and permissions per teacher", groupEn: "Team", default: false, plans: ["enterprise"] },
  { id: "bulk", name: "الإجراءات الجماعية", desc: "تحديد طلاب بالجملة وإضافة لمجموعة أو إرسال دعوة", group: "الفريق", nameEn: "Bulk actions", descEn: "Select students in bulk, add them to a group or send an invite", groupEn: "Team", default: false, plans: ["pro", "enterprise"] },
];


/** ============ مكتبة الأدوات ============
 * كل أداة ميزة في السجل: ليها مفتاح، باقة، تجاوز عام، تجاوز لمدرس، وسعر منفرد اختياري.
 */
export const TOOL_PACKS = [
  { id: "general", name: "حزمة عامة", nameEn: "General pack", desc: "أدوات تفيد أي مدرس مهما كان تخصصه", descEn: "Tools that help any teacher whatever the subject", subjects: [] },
  { id: "math", name: "رياضيات", nameEn: "Maths", desc: "معادلات ورسم دوال وحاسبة", descEn: "Equations, function graphing and a calculator", subjects: ["رياضيات", "فيزياء"] },
  { id: "science", name: "علوم", nameEn: "Science", desc: "جدول دوري ومحوّل وحدات ومخطط تجربة", descEn: "Periodic table, unit converter and experiment planner", subjects: ["علوم", "كيمياء", "أحياء", "فيزياء"] },
  { id: "languages", name: "لغات", nameEn: "Languages", desc: "نطق ومفردات وتصريف أفعال", descEn: "Pronunciation, vocabulary and verb conjugation", subjects: ["انجليزي", "إنجليزي", "فرنساوي", "ألماني", "English"] },
  { id: "arabic", name: "لغة عربية", nameEn: "Arabic", desc: "تشكيل النص وبطاقات إعراب", descEn: "Diacritics and parsing cards", subjects: ["عربي", "لغة عربية"] },
  { id: "social", name: "دراسات وتاريخ", nameEn: "Social studies and history", desc: "خط زمني وخرائط", descEn: "Timeline and maps", subjects: ["دراسات", "تاريخ", "جغرافيا"] },
  { id: "quran", name: "قرآن وعلوم دينية", nameEn: "Quran and religious studies", desc: "آيات للحفظ ومتابعة مراجعة", descEn: "Verses to memorise and revision tracking", subjects: ["قرآن", "دين", "تربية دينية"] },
];

const TOOLS: { id: string; name: string; nameEn?: string; desc: string; descEn?: string; pack: string }[] = [
  { id: "tool_timer", name: "مؤقت الحصة", desc: "عداد تنازلي بأصوات تنبيه", pack: "general", nameEn: "Class timer", descEn: "Countdown with alert sounds" },
  { id: "tool_wheel", name: "عجلة الاختيار", desc: "تسحب اسم طالب عشوائي من الكورس", pack: "general", nameEn: "Picker wheel", descEn: "Draws a random student from the course" },
  { id: "tool_groups", name: "تقسيم مجموعات", desc: "يقسم الطلاب لمجموعات بعدد أو عشوائي", pack: "general", nameEn: "Group splitter", descEn: "Splits students into groups by size or at random" },
  { id: "tool_attendance", name: "حضور سريع", desc: "تعلّم حضور/غياب بضغطة وتتخزن", pack: "general", nameEn: "Quick attendance", descEn: "Mark present or absent with one tap and it saves" },
  { id: "tool_points", name: "نقاط السلوك", desc: "نقاط للمشاركة والواجب وترتيب ظاهر", pack: "general", nameEn: "Behaviour points", descEn: "Points for participation and homework with a visible ranking" },
  { id: "tool_qr", name: "أكواد QR", desc: "كود للحصة أو الكورس أو المسابقة", pack: "general", nameEn: "QR codes", descEn: "A code for the lesson, the course or a contest" },
  { id: "tool_cards", name: "بطاقات مراجعة", desc: "بطاقات سؤال/جواب للمراجعة", pack: "general", nameEn: "Review cards", descEn: "Question and answer cards for revision" },
  { id: "tool_board", name: "سبورة الرسم", desc: "اشرح على السبورة واحفظ الصورة", pack: "general", nameEn: "Drawing board", descEn: "Explain on the board and save the picture" },
  { id: "tool_charts", name: "رسوم بيانية", desc: "تقدم الطالب ودرجاته على رسم واضح", pack: "general", nameEn: "Charts", descEn: "Student progress and grades on a clear chart" },
  { id: "tool_mindmap", name: "خريطة ذهنية", desc: "من عناوين الدرس تطلع خريطة ذهنية", pack: "general", nameEn: "Mind map", descEn: "Turns the lesson headings into a mind map" },
  { id: "tool_roadmap", name: "روود ماب الكورس", desc: "خط زمني بالدروس والامتحانات", pack: "general", nameEn: "Course roadmap", descEn: "A timeline of the lessons and exams" },
  { id: "tool_gradecalc", name: "حاسبة الدرجات", desc: "أوزان وتقدير نهائي", pack: "general", nameEn: "Grade calculator", descEn: "Weights and a final grade" },
  { id: "tool_questions", name: "مولّد أسئلة", desc: "أسئلة اختيار من متعدد من نص أو PDF", pack: "general", nameEn: "Question generator", descEn: "Multiple-choice questions from a text or a PDF" },
  { id: "tool_certs", name: "الشهادات", desc: "قوالب شهادات وتوقيع وPDF وتحقق", pack: "general", nameEn: "Certificates", descEn: "Certificate templates, signing, PDF and verification" },
  { id: "tool_equations", name: "محرر المعادلات", desc: "كتابة معادلات رياضية وإدراجها", pack: "math", nameEn: "Equation editor", descEn: "Write and insert maths equations" },
  { id: "tool_grapher", name: "رسم الدوال", desc: "رسم أي دالة بيانيًا", pack: "math", nameEn: "Function grapher", descEn: "Plot any function" },
  { id: "tool_problems", name: "مولّد مسائل", desc: "مسائل متشابهة بأرقام جديدة", pack: "math", nameEn: "Problem generator", descEn: "Similar problems with new numbers" },
  { id: "tool_calculator", name: "حاسبة علمية", desc: "حاسبة بخطوات الحل", pack: "math", nameEn: "Scientific calculator", descEn: "A calculator that shows the solution steps" },
  { id: "tool_periodic", name: "الجدول الدوري", desc: "جدول تفاعلي للعناصر", pack: "science", nameEn: "Periodic table", descEn: "An interactive table of the elements" },
  { id: "tool_units", name: "محوّل الوحدات", desc: "تحويل بين وحدات القياس", pack: "science", nameEn: "Unit converter", descEn: "Convert between units of measure" },
  { id: "tool_experiment", name: "مخطط تجربة", desc: "خطوات التجربة والأدوات والنتيجة", pack: "science", nameEn: "Experiment planner", descEn: "Steps, equipment and the result" },
  { id: "tool_speak", name: "نطق الكلمة", desc: "نطق صوتي لأي كلمة إنجليزية", pack: "languages", nameEn: "Word pronunciation", descEn: "Spoken pronunciation for any English word" },
  { id: "tool_vocab", name: "بطاقات المفردات", desc: "مفردات وترجمتها ومراجعة", pack: "languages", nameEn: "Vocabulary cards", descEn: "Words, their translation and revision" },
  { id: "tool_conjugate", name: "تصريف الأفعال", desc: "تصريف الأفعال في الأزمنة", pack: "languages", nameEn: "Verb conjugation", descEn: "Conjugating verbs across the tenses" },
  { id: "tool_tashkeel", name: "تشكيل النص", desc: "تشكيل تلقائي للنص العربي", pack: "arabic", nameEn: "Arabic diacritics", descEn: "Automatic diacritics for Arabic text" },
  { id: "tool_irab", name: "بطاقات إعراب", desc: "إعراب الكلمات والجمل", pack: "arabic", nameEn: "Parsing cards", descEn: "Grammatical parsing of words and sentences" },
  { id: "tool_timeline", name: "خط زمني وخرائط", desc: "أحداث وخرائط للدروس", pack: "social", nameEn: "Timeline and maps", descEn: "Events and maps for the lessons" },
  { id: "tool_quran", name: "آيات للحفظ", desc: "متابعة حفظ ومراجعة الآيات", pack: "quran", nameEn: "Verses to memorise", descEn: "Track memorising and revising verses" },
];

for (const t of TOOLS) {
  FEATURES.push({
    id: t.id, name: t.name, nameEn: t.nameEn, desc: t.desc, descEn: t.descEn, group: "الأدوات", groupEn: "Tools",
    default: false, plans: t.pack === "general" ? ["basic", "pro", "enterprise"] : ["pro", "enterprise"],
    pack: t.pack,
  });
}
export const TOOL_IDS = TOOLS.map((t) => t.id);
export const TOOL_META = TOOLS;

export const FEATURE_IDS = FEATURES.map((f) => f.id);

/** اسم الباقة بالإنجليزي — خريطة وقت القراءة، من غير أي كتابة في الداتابيز */
const PLAN_NAME_EN: Record<string, string> = {
  "الباقة المجانية": "Free plan",
  "الباقة التجريبية": "Trial plan",
  "الأساسية": "Basic plan",
  "باقة المحترف": "Professional plan",
  "باقة المركز": "Centre plan",
  "المؤسسية": "Enterprise plan",
  "باقة المؤسسية": "Enterprise plan",
};
const PLAN_SLUG_EN: Record<string, string> = {
  free: "Free plan", trial: "Trial plan", basic: "Basic plan",
  pro: "Professional plan", centre: "Centre plan", center: "Centre plan", enterprise: "Enterprise plan",
};
export function planNameEn(p: any): string {
  if (!p) return "";
  if (p.nameEn) return String(p.nameEn);
  const byName = PLAN_NAME_EN[String(p.name || "")];
  if (byName) return byName;
  return PLAN_SLUG_EN[String(p.slug || "")] || "";
}

/** أسماء ووصف الباقات بالإنجليزي — مربوطة بالـslug عشان تفضل صح حتى لو الأدمن غيّر الاسم العربي */
export const PLAN_EN: Record<string, { name: string; tagline: string }> = {
  free: { name: "Free plan", tagline: "One course and 50 students — no card" },
  basic: { name: "Basic plan", tagline: "3 courses and 150 students with certificates and contests" },
  pro: { name: "Pro plan", tagline: "10 courses and 500 students with live classes and tools" },
  enterprise: { name: "Enterprise plan", tagline: "Unlimited courses and students with team access" },
  centre: { name: "Centre plan", tagline: "For centres and the larger academies" },
};

export const DEFAULT_PLANS = [
  { slug: "free", name: "الباقة المجانية", tagline: "كورس واحد و٥٠ طالب — بدون كارت", price: 0, priceMonthly: 0, priceYearly: 0, days: 30, features: FEATURES.filter((f) => f.plans.includes("free") && f.id !== "team").map((f) => f.id), isDefault: true, available: true, sort: 10, limits: { courses: 1, students: 50 } },
  { slug: "basic", name: "الباقة الأساسية", tagline: "٣ كورسات و١٥٠ طالب مع الشهادات والمسابقات", price: 199, priceMonthly: 199, priceYearly: 1990, days: 30, features: FEATURES.filter((f) => f.plans.includes("free") || f.plans.includes("basic")).map((f) => f.id), isDefault: false, available: true, sort: 20, limits: { courses: 3, students: 150 } },
  { slug: "pro", name: "باقة المحترف", tagline: "١٠ كورسات و٥٠٠ طالب مع الحصص المباشرة والأدوات", price: 399, priceMonthly: 399, priceYearly: 3990, days: 30, features: FEATURES.filter((f) => f.plans.includes("free") || f.plans.includes("basic") || f.plans.includes("pro")).map((f) => f.id), isDefault: false, available: true, sort: 30, limits: { courses: 10, students: 500 } },
  { slug: "enterprise", name: "الباقة المؤسسية", tagline: "كورسات وطلاب بلا حد مع فريق العمل", price: 899, priceMonthly: 899, priceYearly: 8990, days: 30, features: FEATURES.map((f) => f.id), isDefault: false, available: true, sort: 40, limits: { courses: 0, students: 0 } },
];

/** بذر الباقات لو لسه مفيش (مرة واحدة) */
let plansSeededAt = 0;
const PLANS_TTL_MS = 5 * 60 * 1000;

export async function ensurePlans(force = false) {
  // البذر والمزامنة مرة كل ٥ دقايق لكل نسخة — مش مع كل طلب
  if (!force && Date.now() - plansSeededAt < PLANS_TTL_MS) return;
  await ensurePlansInner();
  plansSeededAt = Date.now();
}

async function ensurePlansInner() {
  await connect();
  const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };
  const count = await runAs(admin, () => (M.Plan as any).countDocuments({}));
  if (count > 0) {
    // مزامنة خفيفة: أي ميزة اتضافت لباقة في الكود بتتضاف للباقة المحفوظة (بدون حذف أي حاجة)
    for (const p of DEFAULT_PLANS) {
      const doc: any = await runAs(admin, () => (M.Plan as any).findOne({ slug: p.slug }).lean());
      if (!doc) {
        await runAs(admin, () => M.Plan.create({ ...p, currency: "EGP" }));
        continue;
      }
      const patch: any = {};
      if (!doc.priceMonthly && (p as any).priceMonthly) patch.priceMonthly = (p as any).priceMonthly;
      if (!doc.priceYearly && (p as any).priceYearly) patch.priceYearly = (p as any).priceYearly;
      if (!doc.price && (p as any).price) patch.price = (p as any).price;
      if (!doc.limits && (p as any).limits) patch.limits = (p as any).limits;
      const OLD_TAGLINES = ["كل الأساسيات بدون كارت", "للمدرس اللي بدأ يكبر", "بتفتح فريق العمل والصلاحيات", "للسناتر والأكاديميات الكبيرة"];
      if (!doc.tagline || OLD_TAGLINES.includes(String(doc.tagline))) patch.tagline = (p as any).tagline;
      if (Object.keys(patch).length) {
        await runAs(admin, () => (M.Plan as any).updateOne({ slug: p.slug }, { $set: patch }));
      }
      const current: string[] = doc.features || [];
      if (!doc.featuresCustom) {
        const want = p.features as string[];
        const same = want.length === current.length && want.every((f) => current.includes(f));
        if (!same) await runAs(admin, () => (M.Plan as any).updateOne({ slug: p.slug }, { $set: { features: want } }));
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
export function invalidateFeatureCache() { plansSeededAt = 0; featureCache.clear(); plansCache = null; overridesCache = null; }

const featureCache = new Map<string, { at: number; value: ResolvedFeatures }>();
const FEATURES_TTL_MS = 60 * 1000;

export async function resolveFeatures(tenant: any): Promise<ResolvedFeatures> {
  const key = `${tenant?._id || tenant?.id || "none"}:${tenant?.plan || "free"}`;
  const hit = featureCache.get(key);
  if (hit && Date.now() - hit.at < FEATURES_TTL_MS) return hit.value;
  const value = await resolveFeaturesInner(tenant);
  featureCache.set(key, { at: Date.now(), value });
  if (featureCache.size > 500) featureCache.clear();
  return value;
}

/** كاش قصير للباقات والاستثناءات — بيوفر ٢ رحلات داتابيز على كل نداء /features */
let plansCache: { at: number; plans: any[] } | null = null;
let overridesCache: { at: number; value: { global: Record<string, boolean>; tenants: Record<string, Record<string, boolean>> } } | null = null;
const PLAN_CACHE_MS = 5 * 60 * 1000;

async function cachedPlans(admin: any) {
  if (plansCache && Date.now() - plansCache.at < PLAN_CACHE_MS) return plansCache.plans;
  const plans: any[] = await runAs(admin, () => (M.Plan as any).find({}).lean()) as any[];
  plansCache = { at: Date.now(), plans };
  return plans;
}

async function cachedOverrides() {
  if (overridesCache && Date.now() - overridesCache.at < PLAN_CACHE_MS) return overridesCache.value;
  const value = await loadOverrides();
  overridesCache = { at: Date.now(), value };
  return value;
}

async function resolveFeaturesInner(tenant: any): Promise<ResolvedFeatures> {
  await ensurePlans();
  const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };
  const plans: any[] = await cachedPlans(admin);
  const { global, tenants } = await cachedOverrides();
  const planSlug = String(tenant?.plan || "free");
  const isTrial = planSlug === "trial";
  // التجريبية = نفس ميزات المجانية + اللي معلّم إنه متاح للتجربة
  const freePlan = plans.find((p) => p.slug === "free") || plans.find((p) => p.isDefault) || plans[0];
  const plan = isTrial ? freePlan : (plans.find((p) => p.slug === planSlug) || freePlan);
  const planFeatures: string[] = plan?.features || [];
  const tenantOverrides = tenants[String(tenant?._id || tenant?.id || "")] || {};

  const features: FeatureState[] = FEATURES.map((f) => {
    const inPlan = planFeatures.includes(f.id);
    const trialAllows = isTrial && (f.plans || []).includes("trial");
    // الباقة هي مصدر الحقيقة الوحيد: مفيش تفعيل افتراضي بيتخطاها
    let enabled = inPlan || trialAllows;
    let source: FeatureState["source"] = "plan";
    // السوبر أدمن يقدر يقفل ميزة عالميًا، لكن مايفتحهاش بره الباقة
    if (global[f.id] === false) { enabled = false; source = "global"; }
    if (typeof tenantOverrides[f.id] === "boolean") {
      enabled = tenantOverrides[f.id] && (inPlan || trialAllows);
      source = "tenant";
    }
    return { id: f.id, enabled, source };
  });

  const enabled: Record<string, boolean> = {};
  features.forEach((f) => { enabled[f.id] = f.enabled; });
  return { plan: planSlug, planName: isTrial ? "الباقة التجريبية" : (plan?.name || planSlug), features, enabled };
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
    return await featureOffResponse(featureId, String(tenant.plan || "free"));
  } catch {
    return null;
  }
}

export async function featureOffResponse(id: string, planId?: string) {
  const f = FEATURES.find((x) => x.id === id);
  const slugs = (f?.plans || []).filter(Boolean);
  const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };
  let rows: any[] = [];
  try { await ensurePlans(); rows = await runAs(admin, () => (M.Plan as any).find({}).lean()) as any[]; } catch {}
  const nameOf = (slug: string) => {
    if (slug === "trial") return "الباقة التجريبية";
    return rows.find((p) => p.slug === slug)?.name || slug;
  };
  const where = slugs.length ? slugs.map(nameOf).join("، ") : "";
  const current = planId ? `الباقة الحالية «${nameOf(planId)}»` : "الباقة الحالية";
  return err("FEATURE_DISABLED", 403, {
    feature: id,
    featureName: f?.name || id,
    plans: slugs,
    plansText: where,
    upgradeUrl: "/plans/",
    hint: `${current} مش فيها «${f?.name || id}». ${where ? `متاحة في: ${where}.` : ""} تقدر ترقّي الباقة من صفحة الباقات.`,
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
      plans: plans.map((p) => ({ id: String(p._id), slug: p.slug, name: p.name, nameEn: planNameEn(p), price: p.price, days: p.days, features: p.features || [], available: p.available !== false, isDefault: !!p.isDefault, sort: p.sort ?? 100 })),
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
      return ok({ plans: plans.map((p) => ({ id: String(p._id), slug: p.slug, name: p.name, nameEn: planNameEn(p), tagline: p.tagline, price: p.price, priceMonthly: p.priceMonthly ?? p.price ?? 0, priceYearly: p.priceYearly ?? 0,
        limits: { courses: Number(p.limits?.courses || 0), students: Number(p.limits?.students || 0) }, currency: p.currency, days: p.days, features: p.features || [], available: p.available !== false, isDefault: !!p.isDefault, sort: p.sort ?? 100 })) });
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
      invalidateFeatureCache();
      return ok({ deleted: true });
    }
    const b = ctx.body || {};
    if (b.name !== undefined) plan.name = String(b.name);
    if (b.tagline !== undefined) plan.tagline = String(b.tagline);
    if (b.price !== undefined) plan.price = Number(b.price);
    // الأسعار: أرقام موجبة بس. الصفر مسموح للباقة الافتراضية (المجانية) فقط
    for (const [key, label] of [["priceMonthly", "السعر الشهري"], ["priceYearly", "السعر السنوي"]] as const) {
      const raw = (b as any)[key];
      if (raw === undefined) continue;
      const v = Number(raw);
      if (!Number.isFinite(v) || String(raw).trim() === "") {
        return err("PRICE_INVALID", 400, { hint: `${label} لازم يكون رقم.` });
      }
      if (v < 0) return err("PRICE_NEGATIVE", 400, { hint: `${label} ماينفعش يكون سالب.` });
      if (v === 0 && !plan.isDefault) return err("PRICE_ZERO", 400, { hint: `${label} لازم يكون أكبر من صفر — الصفر للباقة المجانية بس.` });
      if (v > 0 && v < 1) return err("PRICE_TOO_LOW", 400, { hint: `${label} أقل من الحد الأدنى (١ جنيه).` });
      (plan as any)[key] = v;
    }
    if (b.days !== undefined) plan.days = Number(b.days);
    if (b.available !== undefined) plan.available = !!b.available;
    if (b.limits && typeof b.limits === "object") {
      plan.limits = {
        courses: Number(b.limits.courses ?? plan.limits?.courses ?? 0),
        students: Number(b.limits.students ?? plan.limits?.students ?? 0),
      };
    }
    if (b.sort !== undefined) plan.sort = Number(b.sort);
    if (Array.isArray(b.features)) { plan.features = b.features.filter((x: string) => FEATURE_IDS.includes(x)); plan.featuresCustom = true; }
    if (b.isDefault === true) {
      await runAs(admin, () => (M.Plan as any).updateMany({}, { $set: { isDefault: false } }));
      plan.isDefault = true;
    }
    await plan.save();
    invalidateFeatureCache();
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

/** باقات المنصة المتاحة للعرض والشراء — بدون تسجيل دخول */
export async function publicPlans(ctx: Ctx) {
  await ensurePlans();
  const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };
  const rows: any[] = await runAs(admin, () => (M.Plan as any).find({}).sort({ sort: 1 }).lean()) as any[];
  return ok({
    allFeatures: FEATURES.map((f) => ({ id: f.id, name: f.name, nameEn: f.nameEn || f.name, desc: f.desc, descEn: f.descEn || f.desc, group: f.group, groupEn: f.groupEn || f.group })),
    plans: rows.map((p) => ({
      slug: p.slug, name: p.name, tagline: p.tagline,
      nameEn: PLAN_EN[p.slug]?.name || p.nameEn || p.name,
      taglineEn: PLAN_EN[p.slug]?.tagline || p.taglineEn || p.tagline,
      priceMonthly: Number(p.priceMonthly ?? p.price ?? 0),
      priceYearly: Number(p.priceYearly ?? 0),
      currency: p.currency || "EGP",
      features: (p.features || []).map((id: string) => {
        const f = FEATURES.find((x) => x.id === id);
        return { id, name: f?.name || id, nameEn: f?.nameEn || f?.name || id };
      }),
      limits: { courses: Number(p.limits?.courses || 0), students: Number(p.limits?.students || 0) },
      available: p.available !== false, isDefault: !!p.isDefault,
    })),
  });
}

/** حدود الباقة الحالية للأكاديمية — 0 معناها بلا حد */
export async function planLimitsFor(tenant: any) {
  const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };
  const slug = String(tenant?.plan || "free");
  let plan: any = null;
  try { plan = await runAs(admin, () => (M.Plan as any).findOne({ slug }).lean()); } catch {}
  const courses = Number(plan?.limits?.courses ?? tenant?.limits?.courses ?? 0);
  const students = Number(plan?.limits?.students ?? tenant?.limits?.students ?? 0);
  return { planSlug: slug, planName: plan?.name || slug, courses, students };
}

/** رسالة رفض واضحة: الباقة والحد واللي فيها */
export function limitMessage(kind: "courses" | "students", info: any) {
  const n = kind === "courses" ? info.courses : info.students;
  const what = kind === "courses" ? "كورس" : "طالب";
  return `باقتك «${info.planName}» بتسمح بـ${n} ${what} كحد أقصى. وفّرت الحد — ترقّي الباقة من صفحة الباقات عشان تزوّد.`;
}
