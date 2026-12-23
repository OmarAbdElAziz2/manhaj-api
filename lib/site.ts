import { M } from "./models";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";
import { runAs } from "./tenant";
import { connect } from "./db";

/* ============================ قوالب الموقع ============================ */
export type TemplateId = "nour" | "layl" | "madrasa" | "markaz" | "souq" | "aqlam";

export const TEMPLATES: {
  id: TemplateId; name: string; hint: string;
  bg: string; surface: string; ink: string; muted: string; brand: string; accent: string;
  hero: "split" | "overlay" | "centered"; font: string; radius: string;
}[] = [
  { id: "nour", name: "نور", hint: "أخضر هادي وورق كريمي — مناسب للدروس والدعم", bg: "#fbf8f3", surface: "#ffffff", ink: "#12100e", muted: "#6d675e", brand: "#0e5c4a", accent: "#c8912f", hero: "split", font: "'Cairo', system-ui, sans-serif", radius: "1.25rem" },
  { id: "layl", name: "ليل", hint: "غامق فخم بذهبي — للمحتوى المدفوع والباقات", bg: "#0d1020", surface: "#161a2e", ink: "#f4f6ff", muted: "#9aa3c7", brand: "#7c6cff", accent: "#f0c05a", hero: "overlay", font: "'Tajawal', system-ui, sans-serif", radius: "1.1rem" },
  { id: "madrasa", name: "مدرسة", hint: "رسمي بدرجات النبيتي — للمدارس والمراكز الكبيرة", bg: "#fdf8f4", surface: "#ffffff", ink: "#241512", muted: "#7a625c", brand: "#8d1b2c", accent: "#c9a227", hero: "split", font: "'Cairo', system-ui, sans-serif", radius: ".8rem" },
  { id: "markaz", name: "مركز", hint: "ألوان مشبعة وحيوية — للمراكز وسن صغير", bg: "#fffdf6", surface: "#ffffff", ink: "#1b1430", muted: "#6c6280", brand: "#5b3df5", accent: "#ffc21a", hero: "centered", font: "'Tajawal', system-ui, sans-serif", radius: "1.4rem" },
  { id: "souq", name: "سوق", hint: "أزرق عملي — للكاتالوج والكورسات الكتير", bg: "#f6f8fc", surface: "#ffffff", ink: "#101828", muted: "#5b6478", brand: "#1d4ed8", accent: "#0ea5e9", hero: "split", font: "'Cairo', system-ui, sans-serif", radius: "1rem" },
  { id: "aqlam", name: "أقلام", hint: "أبيض بسيط بلمسة تركواز — للكتابة واللغات", bg: "#ffffff", surface: "#f7f9f9", ink: "#122023", muted: "#5d6b6e", brand: "#0f766e", accent: "#f97316", hero: "centered", font: "'Tajawal', system-ui, sans-serif", radius: "1rem" },
];

export const SECTION_TYPES = [
  { type: "hero", name: "الواجهة", hint: "أول حاجة الطالب يشوفها" },
  { type: "trust", name: "أرقام تثق فيها", hint: "طلاب، كورسات، تقييم" },
  { type: "categories", name: "التصنيفات", hint: "مواد أو مسارات" },
  { type: "courses", name: "الكورسات", hint: "بيتسحب تلقائي من كورساتك المنشورة" },
  { type: "about", name: "عن المدرس", hint: "نبذة وصورة" },
  { type: "testimonials", name: "آراء الطلاب", hint: "شهادات اجتماعية" },
  { type: "faq", name: "أسئلة متكررة", hint: "أقلل أسئلة قبل الشراء" },
  { type: "blog", name: "مقالات", hint: "محتوى بيساعد على الظهور في جوجل" },
  { type: "cta", name: "دعوة للتسجيل", hint: "شريط إجراء في الآخر" },
  { type: "newsletter", name: "نشرة بريدية", hint: "اجمع إيميلات المهتمين" },
] as const;

export type SectionType = (typeof SECTION_TYPES)[number]["type"];

export type Section = { id: string; type: SectionType; visible: boolean; props: any };

const uid = () => Math.random().toString(36).slice(2, 9);

export function defaultSections(tenant: any): Section[] {
  const name = tenant?.name || "أكاديميتك";
  return [
    {
      id: uid(), type: "hero", visible: true,
      props: {
        eyebrow: "منصة تعليمية متكاملة",
        title: `${name}`,
        subtitle: "كورسات منظمة، متابعة مستمرة، وحصص مباشرة — كل حاجة في مكان واحد.",
        primaryLabel: "اتفرج على الكورسات",
        primaryHref: "#courses",
        secondaryLabel: "اعمل حساب طالب",
        secondaryHref: "#join",
        image: "",
      },
    },
    {
      id: uid(), type: "trust", visible: true,
      props: { items: [{ value: "٢٤/٧", label: "دعم وأسئلة" }, { value: "١٠٠٪", label: "محتوى منظم" }, { value: "شهادة", label: "عند إتمام الكورس" }] },
    },
    { id: uid(), type: "courses", visible: true, props: { title: "الكورسات", subtitle: "اختار اللي يناسبك وابدأ", limit: 6 } },
    {
      id: uid(), type: "about", visible: true,
      props: { title: "عن المدرس", body: "اكتب نبذة قصيرة عن خبرتك وطريقتك في الشرح، وليه الطالب يثق فيك.", image: "", bullets: ["شرح مبسط خطوة بخطوة", "متابعة وواجبات", "حصص مباشرة"] },
    },
    {
      id: uid(), type: "testimonials", visible: false,
      props: { title: "آراء الطلاب", items: [{ name: "طالب", text: "الشرح واضح والمتابعة ممتازة.", rating: 5 }] },
    },
    {
      id: uid(), type: "faq", visible: false,
      props: { title: "أسئلة متكررة", items: [{ q: "الكورس بيشتغل على الموبايل؟", a: "أيوه، الموقع مصمم للموبايل الأول." }] },
    },
    {
      id: uid(), type: "cta", visible: true,
      props: { title: "ابدأ أول درس النهاردة", body: "سجّل حسابك واختار الكورس اللي يناسبك.", label: "اعمل حساب", href: "#join" },
    },
  ];
}

const str = (v: any, fallback = "") => (typeof v === "string" ? v : fallback);

/** بيتأكد إن الشكل سليم مهما كان اللي جاي من الواجهة */
export function normalizeSections(input: any, tenant: any): Section[] {
  const base = defaultSections(tenant);
  if (!Array.isArray(input) || !input.length) return base;
  const known = new Set(SECTION_TYPES.map((s) => s.type));
  const out: Section[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object") continue;
    const type = String(raw.type) as SectionType;
    if (!known.has(type)) continue;
    const fallback = base.find((b) => b.type === type)?.props || {};
    const props = { ...fallback, ...(raw.props && typeof raw.props === "object" ? raw.props : {}) };
    // سقف للأحجام عشان الصفحة متبقاش صفحة واحدة طويلة بشكل مبالغ فيه
    ["items", "bullets"].forEach((k) => { if (Array.isArray(props[k])) props[k] = props[k].slice(0, 12); });
    out.push({ id: String(raw.id || uid()).slice(0, 24), type, visible: raw.visible !== false, props });
  }
  return out.length ? out : base;
}

export function normalizeSite(tenant: any) {
  const s = tenant?.site || {};
  const tpl = (TEMPLATES.find((t) => t.id === s.template)?.id || "nour") as TemplateId;
  return {
    template: tpl,
    brandColor: str(s.brandColor, TEMPLATES.find((t) => t.id === tpl)!.brand),
    accentColor: str(s.accentColor, TEMPLATES.find((t) => t.id === tpl)!.accent),
    logoText: str(s.logoText, (tenant?.name || "م").trim().charAt(0) || "م"),
    logoUrl: str(s.logoUrl),
    heroImage: str(s.heroImage),
    seo: {
      title: str(s.seo?.title, tenant?.name || "أكاديمية"),
      description: str(s.seo?.description, "كورسات ومحتوى تعليمي منظم مع متابعة وحصص مباشرة."),
      keywords: str(s.seo?.keywords, ""),
      ogImage: str(s.seo?.ogImage),
    },
    sections: normalizeSections(s.sections, tenant),
    published: !!s.published,
    publishedSections: Array.isArray(s.publishedSections) ? s.publishedSections : null,
    publishedSeo: s.publishedSeo || null,
    publishedTemplate: s.publishedTemplate || null,
    updatedAt: s.updatedAt || null,
    publishedAt: s.publishedAt || null,
  };
}

/* ============================ API: المدرس ============================ */

export async function getSite(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const tenant: any = await M.Tenant.findById(ctx.user!.tenantId).lean();
    if (!tenant) return err("TENANT_NOT_FOUND", 404);
    return ok({ site: normalizeSite(tenant), templates: TEMPLATES, sectionTypes: SECTION_TYPES, tenant: { name: tenant.name, slug: tenant.slug, plan: tenant.plan, status: tenant.status } });
  });
}

export async function updateSite(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const tenant: any = await M.Tenant.findById(ctx.user!.tenantId);
    if (!tenant) return err("TENANT_NOT_FOUND", 404);
    const b = ctx.body || {};
    const current = normalizeSite(tenant);
    const next = {
      ...current,
      template: TEMPLATES.some((t) => t.id === b.template) ? b.template : current.template,
      brandColor: str(b.brandColor, current.brandColor),
      accentColor: str(b.accentColor, current.accentColor),
      logoText: str(b.logoText, current.logoText),
      logoUrl: str(b.logoUrl, current.logoUrl),
      heroImage: str(b.heroImage, current.heroImage),
      seo: { ...current.seo, ...(b.seo && typeof b.seo === "object" ? b.seo : {}) },
      sections: b.sections !== undefined ? normalizeSections(b.sections, tenant) : current.sections,
      updatedAt: new Date(),
    };
    tenant.site = { ...(tenant.site || {}), ...next };
    tenant.markModified("site");
    await tenant.save();
    return ok({ site: normalizeSite(tenant) });
  });
}

/** النشر: بياخد نسخة من المسودة ويحطها زي ما هي للطلاب */
export async function publishSite(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const tenant: any = await M.Tenant.findById(ctx.user!.tenantId);
    if (!tenant) return err("TENANT_NOT_FOUND", 404);
    if (tenant.status === "archived" || tenant.status === "suspended") return err("TENANT_ARCHIVED", 403);
    if (!(await canPublish(tenant))) return err("SUBSCRIPTION_REQUIRED", 402, { hint: "لازم باقة مفعّلة قبل النشر." });
    const site = normalizeSite(tenant);
    tenant.site = {
      ...(tenant.site || {}),
      published: true,
      publishedSections: site.sections,
      publishedSeo: site.seo,
      publishedTemplate: site.template,
      publishedBrandColor: site.brandColor,
      publishedAccentColor: site.accentColor,
      publishedLogoText: site.logoText,
      publishedLogoUrl: site.logoUrl,
      publishedHeroImage: site.heroImage,
      publishedAt: new Date(),
    };
    tenant.markModified("site");
    await tenant.save();
    return ok({ site: normalizeSite(tenant), published: true });
  });
}

export async function unpublishSite(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const tenant: any = await M.Tenant.findById(ctx.user!.tenantId);
    if (!tenant) return err("TENANT_NOT_FOUND", 404);
    tenant.site = { ...(tenant.site || {}), published: false };
    tenant.markModified("site");
    await tenant.save();
    return ok({ published: false });
  });
}

/** باقة مفعّلة شرط النشر */
export async function canPublish(tenant: any): Promise<boolean> {
  if (process.env.ALLOW_TRIAL_PUBLISH === "1") return true;
  if (!tenant) return false;
  if (tenant.status === "archived" || tenant.status === "suspended") return false;
  const plan = String(tenant.plan || "trial");
  if (plan === "trial") return false;
  if (tenant.subscriptionEndsAt && new Date(tenant.subscriptionEndsAt).getTime() < Date.now()) return false;
  return true;
}

/* ============================ العرض العام ============================ */

export type PublicSite = {
  tenant: { slug: string; name: string; kind: string };
  site: any;
  courses: any[];
  teacher: { name?: string; bio?: string } | null;
  state: "live" | "draft" | "archived";
  archiveInDays?: number;
};

export async function loadPublicSite(slug: string): Promise<PublicSite | null> {
  await connect();
  const admin = { tenantId: null, userId: "public", role: "platform_admin" as const };
  const tenant: any = await runAs(admin, () => M.Tenant.findOne({ slug }).lean());
  if (!tenant) return null;
  const tenantId = String(tenant._id);
  return runAs({ tenantId, userId: "public", role: "student" }, async () => {
    const courses: any[] = await M.Course.find({ published: true }).lean() as any[];
    const teacher: any = await M.User.findOne({ role: "teacher" }).lean();
    const site = normalizeSite(tenant);
    const archived = tenant.status === "archived";
    const live = site.published && !archived;
    const published = {
      template: site.publishedTemplate || site.template,
      brandColor: site.publishedBrandColor || site.brandColor,
      accentColor: site.publishedAccentColor || site.accentColor,
      logoText: site.publishedLogoText || site.logoText,
      logoUrl: site.publishedLogoUrl || site.logoUrl,
      heroImage: site.publishedHeroImage || site.heroImage,
      seo: site.publishedSeo || site.seo,
      sections: site.publishedSections || site.sections,
    };
    const archiveInDays = tenant.archiveAt
      ? Math.max(0, Math.ceil((new Date(tenant.archiveAt).getTime() - Date.now()) / 864e5))
      : undefined;
    return {
      tenant: { slug: tenant.slug, name: tenant.name, kind: tenant.kind ?? "teacher" },
      site: live ? published : { ...site, sections: site.sections },
      courses: courses.map((c) => ({
        id: String(c._id), title: c.title, subtitle: c.subtitle, price: c.price, grade: c.grade, subject: c.subject,
        lessons: (c.lessons || []).filter((l: any) => l.published === true).length,
        freeLessons: (c.lessons || []).filter((l: any) => l.published === true && l.free).length,
        discountPercent: c.discountPercent || 0, cover: c.cover || "", outcomes: (c.outcomes || []).slice(0, 3),
      })),
      teacher: teacher ? { name: teacher.name, bio: teacher.bio } : null,
      state: archived ? "archived" : live ? "live" : "draft",
      archiveInDays,
    };
  });
}
