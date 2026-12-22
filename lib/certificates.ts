import { M } from "./models";
import { buildCertificatesPdf } from "./cert-pdf";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";
import { runAs } from "./tenant";
import { connect } from "./db";

const ADMIN = { tenantId: null, userId: "system", role: "platform_admin" as const };
const asAdmin = <T>(fn: () => Promise<T>) => runAs(ADMIN, fn);
const oid = (s?: string) => (s && /^[a-f0-9]{24}$/i.test(s) ? s : null);

/** مكتبة أشكال الشهادات — كل شكل بلونه وخطه، والمدرس يعدّل النصوص */
export const CERT_STYLES = [
  { id: "classic", name: "كلاسيكي", nameEn: "Classic", brandColor: "#0e5c4a", accentColor: "#c8912f", font: "serif", desc: "إطار مزدوج وتوقيعين — رسمي وهادئ", descEn: "A double frame and two signatures — formal and calm" },
  { id: "modern", name: "مودرن", nameEn: "Modern", brandColor: "#1d4ed8", accentColor: "#0ea5e9", font: "sans", desc: "شرايط ملوّنة وزوايا ناعمة", descEn: "Colour ribbons and soft corners" },
  { id: "kids", name: "أطفال", nameEn: "Kids", brandColor: "#db2777", accentColor: "#f59e0b", font: "sans", desc: "ألوان مرحة ونجوم — للابتدائي", descEn: "Playful colours and stars — for primary school" },
  { id: "gold", name: "ذهبي", nameEn: "Gold", brandColor: "#7c5a10", accentColor: "#d4af37", font: "serif", desc: "إطار ذهبي وختم بارز — للتفوق", descEn: "A gold frame and a raised seal — for top marks" },
  { id: "minimal", name: "بسيط", nameEn: "Minimal", brandColor: "#111827", accentColor: "#9ca3af", font: "sans", desc: "أبيض وأسود، مساحة واسعة", descEn: "Black and white with plenty of space" },
  { id: "quran", name: "قرآن", nameEn: "Quran", brandColor: "#065f46", accentColor: "#d4af37", font: "serif", desc: "زخرفة إسلامية هادئة", descEn: "A calm Islamic ornament" },
];

/** اسم القالب بالإنجليزي للقوالب القديمة اللي اتخزنت قبل ما nameEn يتضاف — من غير أي كتابة في الداتابيز */
const STYLE_NAME_EN: Record<string, string> = {
  "كلاسيكي": "Classic", "مودرن": "Modern", "أطفال": "Kids",
  "ذهبي": "Gold", "بسيط": "Minimal", "قرآن": "Quran",
};
const TEMPLATE_TITLE_EN: Record<string, string> = {
  "شهادة إتمام": "Certificate of completion",
  "شهادة حضور": "Certificate of attendance",
  "شهادة تفوق": "Certificate of excellence",
  "شهادة شكر": "Certificate of appreciation",
  "شهادة مشاركة": "Certificate of participation",
  "شهادة جديدة": "New certificate",
};
function templateNameEn(name?: string, style?: string): string {
  const raw = String(name || "").trim();
  if (!raw) return "";
  if (TEMPLATE_TITLE_EN[raw]) return TEMPLATE_TITLE_EN[raw];
  const m = raw.match(/^شهادة\s+(.+)$/);
  const key = (m ? m[1] : raw).trim();
  const byName = STYLE_NAME_EN[key];
  if (byName) return `Certificate — ${byName}`;
  const byStyle = CERT_STYLES.find((s) => s.id === style);
  if (byStyle && byStyle.name === key) return `Certificate — ${byStyle.nameEn}`;
  return "";
}

function newSerial() {
  const stamp = Date.now().toString(36).toUpperCase();
  const rnd = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `MH-${stamp}-${rnd}`;
}

async function tenantOf(tenantId: string) {
  return asAdmin(() => (M.Tenant as any).findById(tenantId).lean()) as any;
}

/** قوالب الشهادات: عرض/إنشاء/تعديل/حذف */
export async function certTemplates(ctx: Ctx, id?: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const tid = String(ctx.user!.tenantId);

    if (!id && ctx.method === "GET") {
      const rows: any[] = await asAdmin(() => (M.CertificateTemplate as any).find({ tenantId: tid }).lean()) as any[];
      const issued: any[] = await asAdmin(() => (M.Certificate as any).find({ tenantId: tid }).lean()) as any[];
      return ok({
        styles: CERT_STYLES,
        templates: rows.map((t) => ({
          ...t, id: String(t._id),
          issued: issued.filter((c) => String(c.templateId) === String(t._id)).length,
        })),
      });
    }

    if (!id && ctx.method === "POST") {
      const b = ctx.body || {};
      const style = CERT_STYLES.find((s) => s.id === b.style) || CERT_STYLES[0];
      const t: any = await asAdmin(() => (M.CertificateTemplate as any).create({
        tenantId: tid,
        name: String(b.name || "شهادة جديدة"),
        nameEn: String(b.nameEn || ""),
        style: style.id,
        orientation: b.orientation === "portrait" ? "portrait" : "landscape",
        title: String(b.title || "شهادة إتمام"),
        subtitle: b.subtitle ? String(b.subtitle) : "",
        body: String(b.body || "تشهد أكاديمية {{academy}} بأن الطالب {{student}} قد أتم بنجاح {{course}}."),
        footer: String(b.footer || "{{date}}"),
        brandColor: String(b.brandColor || style.brandColor),
        accentColor: String(b.accentColor || style.accentColor),
        logoUrl: b.logoUrl || undefined,
        sealText: b.sealText ? String(b.sealText) : "",
        signatureName: b.signatureName ? String(b.signatureName) : "",
        signatureUrl: b.signatureUrl || undefined,
        showQr: b.showQr !== false,
        rule: ["manual", "course_complete", "exam_pass", "contest_rank"].includes(b.rule) ? b.rule : "manual",
        ruleCourseId: oid(String(b.ruleCourseId || "")) || undefined,
        ruleExamId: oid(String(b.ruleExamId || "")) || undefined,
        rulePassPercent: Math.min(100, Math.max(0, Number(b.rulePassPercent) || 60)),
      }));
      return ok({ template: { ...t.toObject?.() ?? t, id: String(t._id) } }, 201);
    }

    const tid2 = oid(id);
    const tpl: any = tid2 ? await asAdmin(() => (M.CertificateTemplate as any).findById(tid2)) : null;
    if (!tpl) return err("TEMPLATE_NOT_FOUND", 404);
    if (String(tpl.tenantId) !== tid && ctx.user!.role !== "platform_admin") return err("TEMPLATE_NOT_FOUND", 404);

    if (ctx.method === "PATCH") {
      const b = ctx.body || {};
      for (const k of ["name", "nameEn", "title", "subtitle", "body", "footer", "brandColor", "accentColor", "sealText", "signatureName"]) {
        if (b[k] !== undefined) tpl[k] = String(b[k]);
      }
      if (b.style !== undefined && CERT_STYLES.some((s) => s.id === b.style)) tpl.style = b.style;
      if (b.orientation !== undefined) tpl.orientation = b.orientation === "portrait" ? "portrait" : "landscape";
      if (b.logoUrl !== undefined) tpl.logoUrl = String(b.logoUrl);
      if (b.signatureUrl !== undefined) tpl.signatureUrl = String(b.signatureUrl);
      if (b.showQr !== undefined) tpl.showQr = !!b.showQr;
      if (b.active !== undefined) tpl.active = !!b.active;
      if (b.rule !== undefined && ["manual", "course_complete", "exam_pass", "contest_rank"].includes(b.rule)) tpl.rule = b.rule;
      if (b.ruleCourseId !== undefined) tpl.ruleCourseId = oid(String(b.ruleCourseId)) || undefined;
      if (b.ruleExamId !== undefined) tpl.ruleExamId = oid(String(b.ruleExamId)) || undefined;
      if (b.rulePassPercent !== undefined) tpl.rulePassPercent = Math.min(100, Math.max(0, Number(b.rulePassPercent) || 60));
      await asAdmin(() => tpl.save());
      return ok({ template: { ...tpl.toObject(), id: String(tpl._id) } });
    }
    if (ctx.method === "DELETE") {
      await asAdmin(() => (M.CertificateTemplate as any).deleteOne({ _id: tid2 }));
      return ok({ deleted: true });
    }
    return err("METHOD_NOT_ALLOWED", 405);
  });
}

function fillTemplate(text: string, vars: Record<string, string>) {
  return String(text || "").replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, k) => vars[k] ?? "");
}

/** إصدار شهادات: لطالب أو دفعة، من قالب، مع بيانات مجمّدة وقت الإصدار */
export async function issueCertificates(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const tid = String(ctx.user!.tenantId);
    const b = ctx.body || {};
    const templateId = oid(String(b.templateId || ""));
    const tpl: any = templateId ? await asAdmin(() => (M.CertificateTemplate as any).findById(templateId).lean()) : null;
    if (!tpl) return err("TEMPLATE_NOT_FOUND", 404, { hint: "اختار قالب شهادة الأول." });

    const tenant = await tenantOf(tid);
    const courseId = oid(String(b.courseId || tpl.ruleCourseId || ""));
    const course: any = courseId ? await asAdmin(() => (M.Course as any).findById(courseId).lean()) : null;

    let studentIds: string[] = Array.isArray(b.studentIds) ? b.studentIds.map(String).filter(oid) : [];
    if (!studentIds.length && courseId) {
      // كل طلاب الكورس
      const enr: any[] = await asAdmin(() => (M.Enrollment as any).find({ tenantId: tid, courseId }).lean()) as any[];
      studentIds = enr.map((e) => String(e.studentId));
      if (tpl.rule === "course_complete") {
        const done = enr.filter((e) => (e.progressPct || 0) >= 100).map((e) => String(e.studentId));
        if (done.length) studentIds = done;
      }
    }
    if (!studentIds.length) return err("NO_STUDENTS", 400, { hint: "اختار طالب أو كورس فيه طلاب." });

    const issued: any[] = [];
    const skipped: string[] = [];
    for (const sid of studentIds) {
      const student: any = await asAdmin(() => (M.Student as any).findById(sid).lean());
      if (!student || String(student.tenantId) !== tid) { skipped.push(sid); continue; }
      // شهادة واحدة لكل (طالب + كورس) مهما اختلف القالب
      const existing: any = await asAdmin(() => (M.Certificate as any).findOne(
        courseId ? { tenantId: tid, studentId: sid, courseId } : { tenantId: tid, studentId: sid, templateId }
      ).lean());
      if (existing) { skipped.push(sid); continue; }

      let scoreText = "";
      if (b.examId) {
        const attempts: any[] = await asAdmin(() => (M.ExamAttempt as any).find({ tenantId: tid, studentId: sid, examId: String(b.examId) }).lean()) as any[];
        const best = attempts.sort((x, y) => (y.score || 0) - (x.score || 0))[0];
        if (best) scoreText = `${best.score} / ${best.total}`;
      }
      const vars = {
        student: student.name || "",
        academy: tenant?.name || "",
        course: course?.title || "",
        date: new Date().toISOString().slice(0, 10),
        score: scoreText,
        teacher: tpl.signatureName || "",
      };
      const cert: any = await asAdmin(() => (M.Certificate as any).create({
        tenantId: tid, studentId: sid, courseId: courseId || undefined,
        templateId: tpl._id, serial: newSerial(),
        title: fillTemplate(tpl.title || "شهادة", vars),
        studentName: student.name || "", academyName: tenant?.name || "",
        courseTitle: course?.title || "", scoreText,
        examId: oid(String(b.examId || "")) || undefined,
        contestId: oid(String(b.contestId || "")) || undefined,
        source: b.mode === "auto" ? "auto" : studentIds.length > 1 ? "bulk" : "manual",
        issuedAt: new Date(),
      }));
      issued.push({ id: String(cert._id), serial: cert.serial, student: cert.studentName });
    }
    return ok({ issued, skipped, count: issued.length }, 201);
  });
}

/** كل الشهادات (المدرس) أو شهادات الطالب نفسه */
export async function certificatesList(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const tid = String(ctx.user!.tenantId);
    const role = ctx.user!.role;
    let rows: any[] = await asAdmin(() => (M.Certificate as any).find({ tenantId: tid }).sort({ issuedAt: -1 }).lean()) as any[];
    if (role === "student") {
      const me: any = await asAdmin(() => (M.User as any).findById(ctx.user!.userId).lean());
      rows = rows.filter((c) => String(c.studentId) === String(me?.studentId));
    } else if (role === "parent") {
      const me: any = await asAdmin(() => (M.User as any).findById(ctx.user!.userId).lean());
      const links: any[] = await asAdmin(() => (M.ParentLink as any).find({ parentId: me?.parentId }).lean()) as any[];
      const kids = links.map((l) => String(l.studentId));
      rows = rows.filter((c) => kids.includes(String(c.studentId)));
    } else if (!needRole(ctx, "teacher", "platform_admin")) {
      return err("FORBIDDEN", 403);
    }
    const tpls: any[] = await asAdmin(() => (M.CertificateTemplate as any).find({ tenantId: tid }).lean()) as any[];
    const tById = new Map(tpls.map((t) => [String(t._id), t]));
    return ok({
      certificates: rows.map((c) => {
        const t: any = tById.get(String(c.templateId));
        return {
          id: String(c._id), serial: c.serial, studentName: c.studentName, courseTitle: c.courseTitle,
          title: c.title, scoreText: c.scoreText, issuedAt: c.issuedAt,
          template: t ? { id: String(t._id), name: t.name, nameEn: t.nameEn || templateNameEn(t.name, t.style), style: t.style } : null,
          verifyUrl: `/verify/?code=${c.serial}`,
        };
      }),
    });
  });
}

/** تحقق عام من شهادة (من غير تسجيل دخول) */
export async function verifyCertificate(ctx: Ctx) {
  await connect();
  const code = String(ctx.query.get("code") || "").trim().toUpperCase();
  if (!code) return err("CODE_REQUIRED", 400);
  const cert: any = await asAdmin(() => (M.Certificate as any).findOne({ serial: code }).lean());
  if (!cert) return ok({ valid: false });
  const tenant: any = await asAdmin(() => (M.Tenant as any).findById(cert.tenantId).lean());
  const tpl: any = cert.templateId ? await asAdmin(() => (M.CertificateTemplate as any).findById(cert.templateId).lean()) : null;
  return ok({
    valid: !cert.revokedAt,
    revoked: !!cert.revokedAt,
    certificate: {
      serial: cert.serial, student: cert.studentName, course: cert.courseTitle,
      academy: tenant?.name || cert.academyName, title: cert.title,
      score: cert.scoreText, issuedAt: cert.issuedAt,
      template: tpl ? { name: tpl.name, nameEn: tpl.nameEn || templateNameEn(tpl.name, tpl.style), style: tpl.style, brandColor: tpl.brandColor, accentColor: tpl.accentColor } : null,
    },
  });
}

/** شهادة واحدة بكل بياناتها للطباعة/PDF */
export async function certificateDetail(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    const cid = oid(id);
    const cert: any = cid ? await asAdmin(() => (M.Certificate as any).findById(cid).lean()) : null;
    if (!cert) return err("CERTIFICATE_NOT_FOUND", 404);
    const role = ctx.user!.role;
    if (role === "student") {
      const me: any = await asAdmin(() => (M.User as any).findById(ctx.user!.userId).lean());
      if (String(me?.studentId) !== String(cert.studentId)) return err("CERTIFICATE_NOT_FOUND", 404);
    } else if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const tpl: any = cert.templateId ? await asAdmin(() => (M.CertificateTemplate as any).findById(cert.templateId).lean()) : null;
    const vars = {
      student: cert.studentName || "", academy: cert.academyName || "",
      course: cert.courseTitle || "", date: new Date(cert.issuedAt || Date.now()).toISOString().slice(0, 10),
      score: cert.scoreText ? "\u2066" + cert.scoreText + "\u2069" : "", teacher: tpl?.signatureName || "",
    };
    // شهادة من غير كورس: مانسيبش «أتم .» في المعاينة
    let bodyFilled = fillTemplate(tpl?.body || "", vars);
    if (!vars.course) {
      bodyFilled = bodyFilled.replace(/أتم\s*[.،]?\s*$/, "قد أتم البرنامج التدريبي بنجاح.").replace(/\s{2,}/g, " ").trim();
    }
    return ok({
      certificate: {
        id: String(cert._id), serial: cert.serial, issuedAt: cert.issuedAt,
        studentName: cert.studentName, academyName: cert.academyName, courseTitle: cert.courseTitle,
        scoreText: cert.scoreText,
        template: tpl ? {
          id: String(tpl._id), name: tpl.name, style: tpl.style, orientation: tpl.orientation,
          brandColor: tpl.brandColor, accentColor: tpl.accentColor, logoUrl: tpl.logoUrl,
          sealText: tpl.sealText, signatureUrl: tpl.signatureUrl, signatureName: tpl.signatureName,
          showQr: tpl.showQr !== false,
          title: fillTemplate(tpl.title, vars),
          subtitle: fillTemplate(tpl.subtitle || "", vars),
          body: bodyFilled,
          footer: fillTemplate(tpl.footer || "", vars),
        } : null,
      },
    });
  });
}

/** إصدار تلقائي: أي قالب مربوط بإتمام كورس، والطالب خلّص ١٠٠٪ — بنصدر له شهادة مرة واحدة */
/** آخر سبب فشل في الإصدار التلقائي — عشان الفشل مايتخباش في صمت */
export let lastAutoIssueError: string | null = null;

export async function autoIssueForCourse(tenantId: string, studentId: string, courseId: string) {
  lastAutoIssueError = null;
  try {
    const tpls: any[] = await asAdmin(() => (M.CertificateTemplate as any).find({ tenantId, rule: "course_complete", active: { $ne: false } }).lean()) as any[];
    if (!tpls.length) return 0;
    const student: any = await asAdmin(() => (M.Student as any).findById(studentId).lean());
    if (!student) return 0;
    const tenant: any = await tenantOf(tenantId);
    const course: any = await asAdmin(() => (M.Course as any).findById(courseId).lean());
    let made = 0;
    for (const tpl of tpls) {
      if (tpl.ruleCourseId && String(tpl.ruleCourseId) !== String(courseId)) continue;
      // شهادة واحدة لكل (طالب + كورس): upsert بيمنع التكرار حتى لو الطلبين وصلوا مع بعض
      const existing: any = await asAdmin(() => (M.Certificate as any).findOne({ tenantId, studentId, courseId }).lean());
      if (existing) continue;
      const vars = {
        student: student.name || "", academy: tenant?.name || "", course: course?.title || "",
        date: new Date().toISOString().slice(0, 10), score: "", teacher: tpl.signatureName || "",
      };
      const res: any = await asAdmin(() => (M.Certificate as any).findOneAndUpdate(
        { tenantId, studentId, courseId },
        {
          $setOnInsert: {
            tenantId, studentId, courseId, templateId: tpl._id, serial: newSerial(),
            title: fillTemplate(tpl.title || "شهادة", vars),
            studentName: student.name || "", academyName: tenant?.name || "",
            courseTitle: course?.title || "", source: "auto", issuedAt: new Date(),
          },
        },
        { upsert: true, new: false }
      ));
      if (!res) made++;
    }
    return made;
  } catch (e: any) {
    lastAutoIssueError = String(e?.message || e).slice(0, 200);
    return 0;
  }
}

/* ================= PDF من السيرفر ================= */

const VERIFY_BASE = process.env.VERIFY_BASE || "https://omarabdelaziz2.github.io/manhaj-web/verify";

/** يحوّل مستند شهادة لبيانات الرسم (مع القالب والأكاديمية) */
async function certRenderData(cert: any): Promise<any> {
  const tpl: any = cert.templateId ? await asAdmin(() => (M.CertificateTemplate as any).findById(cert.templateId).lean()) : null;
  const tenant: any = await asAdmin(() => (M.Tenant as any).findById(cert.tenantId).lean());
  const issued = cert.issuedAt ? new Date(cert.issuedAt) : new Date();
  return {
    title: cert.title || tpl?.title || "شهادة إتمام",
    body: tpl?.body || "تشهد أكاديمية {{academy}} بأن الطالب {{student}} قد أتم بنجاح {{course}}.",
    footer: tpl?.footer || "{{date}}",
    signatureName: tpl?.signatureName || "",
    sealText: tpl?.sealText || tenant?.name || "",
    academyName: tenant?.name || cert.academyName || "",
    brandColor: tpl?.brandColor || "#0e5c4a",
    accentColor: tpl?.accentColor || "#c8912f",
    studentName: cert.studentName || "",
    courseName: cert.courseTitle || "",
    date: issued.toISOString().slice(0, 10),
    serial: cert.serial || "",
    verifyUrl: `${VERIFY_BASE}?code=${encodeURIComponent(cert.serial || "")}`,
    score: cert.scoreText || "",
  };
}

function pdfResponse(bytes: Uint8Array, filename: string): Response {
  const body = new Uint8Array(bytes);
  return new Response(body as any, {
    status: 200,
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
    },
  });
}

/** شهادة واحدة PDF */
export async function certificatePdf(ctx: Ctx, id: string): Promise<Response> {
  return inTenant(ctx, async () => {
    const cid = oid(id);
    const cert: any = cid ? await asAdmin(() => (M.Certificate as any).findById(cid).lean()) : null;
    if (!cert) return err("CERTIFICATE_NOT_FOUND", 404);
    const role = ctx.user!.role;
    if (role === "student") {
      const me: any = await asAdmin(() => (M.User as any).findById(ctx.user!.userId).lean());
      if (String(me?.studentId) !== String(cert.studentId)) return err("CERTIFICATE_NOT_FOUND", 404);
    } else if (role === "parent") {
      const me: any = await asAdmin(() => (M.User as any).findById(ctx.user!.userId).lean());
      const links: any[] = await asAdmin(() => (M.ParentLink as any).find({ parentId: me?.parentId }).lean()) as any[];
      if (!links.some((l) => String(l.studentId) === String(cert.studentId))) return err("CERTIFICATE_NOT_FOUND", 404);
    } else if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);

    const data = await certRenderData(cert);
    const bytes = await buildCertificatesPdf([data]);
    return pdfResponse(bytes, `certificate-${cert.serial || "manhaj"}.pdf`);
  });
}

/** كل الشهادات (أو شهادات كورس/قالب) في ملف PDF واحد — صفحة لكل شهادة */
export async function certificatesPdf(ctx: Ctx): Promise<Response> {
  return inTenant(ctx, async () => {
    const tid = String(ctx.user!.tenantId);
    const role = ctx.user!.role;
    const q = ctx.query;
    const filter: any = { tenantId: tid };
    const tplId = oid(String(q.get("templateId") || ""));
    const courseId = oid(String(q.get("courseId") || ""));
    if (tplId) filter.templateId = tplId;
    if (courseId) filter.courseId = courseId;

    if (role === "student") {
      const me: any = await asAdmin(() => (M.User as any).findById(ctx.user!.userId).lean());
      filter.studentId = me?.studentId;
    } else if (role === "parent") {
      const me: any = await asAdmin(() => (M.User as any).findById(ctx.user!.userId).lean());
      const links: any[] = await asAdmin(() => (M.ParentLink as any).find({ parentId: me?.parentId }).lean()) as any[];
      filter.studentId = { $in: links.map((l) => l.studentId) };
    } else if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);

    const rows: any[] = await asAdmin(() => (M.Certificate as any).find(filter).sort({ issuedAt: -1 }).limit(500).lean()) as any[];
    const live = rows.filter((r) => !r.revokedAt);
    if (!live.length) return err("NO_CERTIFICATES", 404, { hint: "مفيش شهادات مطابقة — أصدر شهادات الأول." });

    const items = [];
    for (const c of live) items.push(await certRenderData(c));
    const bytes = await buildCertificatesPdf(items);
    const stamp = new Date().toISOString().slice(0, 10);
    return pdfResponse(bytes, `certificates-${stamp}.pdf`);
  });
}

/** تنظيف شهادات مكررة: نسيب الأقدم لكل (طالب + كورس) ونمسح الزيادة — سوبر أدمن بس */
export async function dedupeCertificates(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };
    const rows: any[] = await asAdmin(() => (M.Certificate as any).find({}).sort({ issuedAt: 1, _id: 1 }).lean()) as any[];
    const keep: string[] = [];
    const drop: string[] = [];
    // القاعدة: نفس (الطالب + الكورس) = شهادة واحدة. لو فيه أكتر من واحدة، بنسيب اللي معاها courseId
    // ونمسح اللي من غيره. الشهادة اللي لوحدها في كورسها مبتتمسحش أبدًا.
    const byStudent = new Map<string, any[]>();
    for (const c of rows) {
      const sk = `${String(c.tenantId)}:${String(c.studentId)}`;
      byStudent.set(sk, [...(byStudent.get(sk) || []), c]);
    }
    for (const [, list] of byStudent) {
      // عنوان الكورس -> مفتاح الكورس، من الشهادات اللي معاها courseId
      const titleKey = new Map<string, string>();
      for (const c of list) {
        if (c.courseId && c.courseTitle) titleKey.set(String(c.courseTitle), `course:${String(c.courseId)}`);
      }
      const groups = new Map<string, any[]>();
      for (const c of list) {
        let key = c.courseId
          ? `course:${String(c.courseId)}`
          : (c.courseTitle && titleKey.get(String(c.courseTitle))) || `alone:${String(c._id)}`;
        groups.set(key, [...(groups.get(key) || []), c]);
      }
      for (const [, g] of groups) {
        if (g.length === 1) { keep.push(String(g[0]._id)); continue; }
        // نحتفظ بواحدة معاها courseId (الأقدم بينهم)، والباقي يتمسح
        const withCourse = g.filter((c) => !!c.courseId);
        const keeper = withCourse.length ? withCourse[0] : g[0];
        keep.push(String(keeper._id));
        for (const c of g) if (String(c._id) !== String(keeper._id)) drop.push(String(c._id));
      }
    }
    if (drop.length) await asAdmin(() => (M.Certificate as any).deleteMany({ _id: { $in: drop } }));
    return ok({ total: rows.length, kept: keep.length, deleted: drop.length });
  });
}
