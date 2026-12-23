import { M } from "./models";
import { ok, type Ctx } from "./api-core";
import { runAs } from "./tenant";
import { connect } from "./db";

/* ====================== أنواع مقدّمي المحتوى والمراحل ====================== */

export const PROVIDER_TYPES = [
  { id: "teacher", name: "مدرس", hint: "مدرس مادة في مدرسة أو درس خصوصي" },
  { id: "creator", name: "صانع كورسات", hint: "بتبيع كورساتك بنفسك" },
  { id: "center", name: "مركز أو أكاديمية", hint: "عدة مدرسين تحت اسم واحد" },
  { id: "skills", name: "مدرب مهارات", hint: "برمجة، تصميم، تسويق، تصوير" },
  { id: "language", name: "مدرس لغات", hint: "إنجليزي، فرنساوي، ألماني…" },
  { id: "university", name: "أستاذ جامعي", hint: "محاضرات ومقررات جامعية" },
  { id: "certification", name: "تدريب احترافي", hint: "شهادات مهنية واختبارات دولية" },
] as const;

export const STAGES = [
  { id: "p1", name: "ابتدائي ١" }, { id: "p2", name: "ابتدائي ٢" }, { id: "p3", name: "ابتدائي ٣" },
  { id: "p4", name: "ابتدائي ٤" }, { id: "p5", name: "ابتدائي ٥" }, { id: "p6", name: "ابتدائي ٦" },
  { id: "m1", name: "إعدادي ١" }, { id: "m2", name: "إعدادي ٢" }, { id: "m3", name: "إعدادي ٣" },
  { id: "s1", name: "ثانوي ١" }, { id: "s2", name: "ثانوي ٢" }, { id: "s3", name: "ثانوي ٣" },
  { id: "uni", name: "جامعي" }, { id: "adult", name: "كبار ومهنيين" },
] as const;

export const SUBJECTS = [
  "رياضيات", "فيزياء", "كيمياء", "أحياء", "علوم", "لغة عربية", "لغة إنجليزية", "لغة فرنسية",
  "دراسات اجتماعية", "تاريخ", "جغرافيا", "فلسفة", "تربية دينية", "حاسب آلي", "برمجة",
  "تصميم", "تسويق", "محاسبة", "اقتصاد", "إدارة أعمال", "طب", "صيدلة", "هندسة", "قانون", "مهارات",
];

const clean = (arr: any, max = 12) => (Array.isArray(arr) ? arr.map((x) => String(x).trim()).filter(Boolean).slice(0, max) : []);

/* ============================== الدليل العام ============================== */

export async function directory(ctx: Ctx) {
  await connect();
  const admin = { tenantId: null, userId: "public", role: "platform_admin" as const };
  const q = (ctx.query.get("q") || "").trim();
  const type = ctx.query.get("type") || "";
  const subject = ctx.query.get("subject") || "";
  const stage = ctx.query.get("stage") || "";

  const tenants: any[] = await runAs(admin, () => M.Tenant.find({}).lean()) as any[];
  const courses: any[] = await runAs(admin, () => M.Course.find({ published: true }).lean()) as any[];
  const students: any[] = await runAs(admin, () => M.Student.find({}).lean()) as any[];

  const rows = tenants
    .filter((t) => t.site?.published || t.status === "active" || courses.some((c: any) => String(c.tenantId) === String(t._id)))
    .filter((t) => (type ? (t.providerType || "teacher") === type : true))
    .filter((t) => (subject ? (t.subjects || []).includes(subject) : true))
    .filter((t) => (stage ? (t.stages || []).includes(stage) : true))
    .filter((t) => {
      if (!q) return true;
      const hay = `${t.name} ${(t.subjects || []).join(" ")} ${(t.stages || []).join(" ")} ${t.city || ""}`.toLowerCase();
      return hay.includes(q.toLowerCase());
    })
    .map((t) => {
      const tid = String(t._id);
      const myCourses = courses.filter((c) => String(c.tenantId) === tid);
      return {
        slug: t.slug,
        name: t.name,
        providerType: t.providerType || "teacher",
        providerName: (PROVIDER_TYPES.find((x) => x.id === (t.providerType || "teacher")) || PROVIDER_TYPES[0]).name,
        subjects: t.subjects || [],
        stages: t.stages || [],
        city: t.city || "",
        bio: t.bio || "",
        verified: !!t.verified,
        rating: t.rating || 0,
        courses: myCourses.length,
        freeLessons: myCourses.reduce((n, c) => n + (c.lessons || []).filter((l: any) => l.published === true && l.free).length, 0),
        students: students.filter((s) => String(s.tenantId) === tid).length,
        sample: myCourses.slice(0, 3).map((c) => ({ id: String(c._id), title: c.title, price: c.price })),
      };
    })
    .sort((a, b) => b.courses - a.courses || b.students - a.students);

  return ok({
    providers: rows,
    total: rows.length,
    facets: {
      types: PROVIDER_TYPES,
      stages: STAGES,
      subjects: SUBJECTS,
    },
    filters: { q, type, subject, stage },
  });
}

/* ====================== تحديث ملف مقدّم المحتوى ====================== */

export async function updateProvider(ctx: Ctx) {
  const { inTenant, err, needRole } = await import("./api-core");
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const t: any = await M.Tenant.findById(ctx.user!.tenantId);
    if (!t) return err("TENANT_NOT_FOUND", 404);
    const b = ctx.body || {};
    if (b.providerType) t.providerType = String(b.providerType);
    if (b.subjects !== undefined) t.subjects = clean(b.subjects);
    if (b.stages !== undefined) t.stages = clean(b.stages);
    if (b.city !== undefined) t.city = String(b.city).slice(0, 60);
    if (b.bio !== undefined) t.bio = String(b.bio).slice(0, 600);
    if (b.name !== undefined && String(b.name).trim()) t.name = String(b.name).slice(0, 80);
    await t.save();
    return ok({ provider: { providerType: t.providerType, subjects: t.subjects, stages: t.stages, city: t.city, bio: t.bio, name: t.name } });
  });
}
