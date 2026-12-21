import React from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { M } from "@/lib/models";
import { runAs } from "@/lib/tenant";
import { connect } from "@/lib/db";
import { TEMPLATES } from "@/lib/site";

export const dynamic = "force-dynamic";

async function baseUrl() {
  const h = headers();
  const host = h.get("x-forwarded-host") || h.get("host") || "manhaj-eta.vercel.app";
  const proto = h.get("x-forwarded-proto") || "https";
  return `${proto}://${host}`;
}

async function load(slug: string, courseId: string) {
  await connect();
  const admin = { tenantId: null, userId: "public", role: "platform_admin" as const };
  const tenant: any = await runAs(admin, () => M.Tenant.findOne({ slug }).lean());
  if (!tenant) return null;
  return runAs({ tenantId: String(tenant._id), userId: "public", role: "student" }, async () => {
    const course: any = await M.Course.findById(courseId).lean();
    if (!course || !course.published) return null;
    const tpl = TEMPLATES.find((t) => t.id === (tenant.site?.publishedTemplate || tenant.site?.template)) || TEMPLATES[0];
    return { tenant, course, tpl };
  });
}

export async function generateMetadata({ params }: { params: { slug: string; courseId: string } }): Promise<Metadata> {
  const data = await load(params.slug, params.courseId);
  if (!data) return { title: "الكورس مش موجود" };
  const base = await baseUrl();
  const { tenant, course } = data;
  const title = `${course.title} — ${tenant.name}`;
  const description = course.subtitle || course.description?.slice(0, 150) || `كورس ${course.title} على ${tenant.name}`;
  const url = `${base}/s/${params.slug}/c/${params.courseId}`;
  return {
    title, description,
    alternates: { canonical: url },
    openGraph: { title, description, url, siteName: tenant.name, locale: "ar_EG", type: "article", images: course.cover ? [{ url: course.cover }] : undefined },
  };
}

export default async function CoursePage({ params }: { params: { slug: string; courseId: string } }) {
  const data = await load(params.slug, params.courseId);
  const base = await baseUrl();
  if (!data) {
    return <main style={{ direction: "rtl", padding: 40, textAlign: "center", fontFamily: "system-ui" }}><h1>الكورس مش موجود</h1></main>;
  }
  const { tenant, course, tpl } = data;
  const chapters: any[] = course.chapters || [];
  const units: any[] = course.units || [];
  const lessons: any[] = course.lessons || [];
  const price = Number(course.price || 0);
  const final = Math.round((price - (price * Number(course.discountPercent || 0)) / 100) * 100) / 100;
  const ld = {
    "@context": "https://schema.org",
    "@type": "Course",
    name: course.title,
    description: course.description || course.subtitle || course.title,
    provider: { "@type": "Organization", name: tenant.name },
    url: `${base}/s/${params.slug}/c/${params.courseId}`,
    offers: { "@type": "Offer", price: String(final), priceCurrency: "EGP", availability: "https://schema.org/InStock" },
    hasCourseInstance: { "@type": "CourseInstance", courseMode: "online", courseWorkload: `${lessons.length} lessons` },
  };
  const brand = tenant.site?.publishedBrandColor || tenant.site?.brandColor || tpl.brand;
  const bg = tpl.bg, ink = tpl.ink, muted = tpl.muted, surface = tpl.surface;

  return (
    <main style={{ direction: "rtl", background: bg, color: ink, fontFamily: tpl.font, minHeight: "100vh", lineHeight: 1.65 }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <div style={{ maxWidth: 980, margin: "0 auto", padding: "28px 20px 60px" }}>
        <a href={`/s/${params.slug}`} style={{ color: muted, fontSize: ".9rem", textDecoration: "none" }}>← {tenant.name}</a>
        <h1 style={{ fontSize: "clamp(1.6rem,4vw,2.6rem)", margin: "14px 0 8px", letterSpacing: "-.01em" }}>{course.title}</h1>
        {course.subtitle ? <p style={{ color: muted, margin: 0 }}>{course.subtitle}</p> : null}
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 16, color: muted, fontSize: ".88rem" }}>
          {course.grade ? <span>{course.grade}</span> : null}
          {course.subject ? <span>• {course.subject}</span> : null}
          <span>• {lessons.length} درس</span>
          <span>• {lessons.filter((l: any) => l.free).length} معاينة مجانية</span>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1.4fr .8fr", gap: 24, marginTop: 28, alignItems: "start" }}>
          <div>
            {course.description ? (
              <div style={{ background: surface, borderRadius: tpl.radius, padding: 20, marginBottom: 16 }}>
                <h2 style={{ fontSize: "1.1rem", marginTop: 0 }}>عن الكورس</h2>
                <p style={{ color: muted, whiteSpace: "pre-wrap" }}>{course.description}</p>
              </div>
            ) : null}
            <div style={{ background: surface, borderRadius: tpl.radius, padding: 20 }}>
              <h2 style={{ fontSize: "1.1rem", marginTop: 0 }}>المحتوى</h2>
              {chapters.length === 0 && <p style={{ color: muted }}>المحتوى بيتجهّز.</p>}
              {chapters.map((ch: any) => (
                <div key={String(ch._id)} style={{ borderTop: `1px solid ${muted}22`, padding: "10px 0" }}>
                  <strong>{ch.title}</strong>
                  {units.filter((u: any) => String(u.chapterId) === String(ch._id)).map((u: any) => (
                    <div key={String(u._id)} style={{ paddingInlineStart: 12, marginTop: 6 }}>
                      <div style={{ color: muted, fontSize: ".85rem" }}>{u.title}</div>
                      {lessons.filter((l: any) => String(l.unitId) === String(u._id)).map((l: any) => (
                        <div key={String(l._id)} style={{ display: "flex", justifyContent: "space-between", padding: "4px 0", fontSize: ".9rem" }}>
                          <span>{l.title}{l.free ? <span style={{ color: brand, fontSize: ".75rem", marginInlineStart: 8 }}>معاينة</span> : null}</span>
                          <span style={{ color: muted }}>{l.durationSec ? `${Math.round(l.durationSec / 60)} د` : ""}</span>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>

          <aside style={{ background: surface, borderRadius: tpl.radius, padding: 20, position: "sticky", top: 20 }}>
            <div style={{ fontSize: "1.4rem", fontWeight: 800, color: brand }}>{final > 0 ? `${final} ج.م` : "مجاني"}</div>
            {Number(course.discountPercent) > 0 && <div style={{ color: muted, fontSize: ".82rem", textDecoration: "line-through" }}>{price} ج.م</div>}
            <a
              href={`https://omarabdelaziz2.github.io/manhaj-web/s/?t=${params.slug}#join`}
              style={{ display: "block", textAlign: "center", marginTop: 14, background: brand, color: "#fff", padding: "12px 16px", borderRadius: 999, fontWeight: 700, textDecoration: "none" }}
            >
              سجّل واشترك
            </a>
            <p style={{ color: muted, fontSize: ".82rem", marginTop: 12 }}>
              عندك كود دخول من المدرس؟ اكتبه في صفحة الأكاديمية وهتدخل على طول.
            </p>
          </aside>
        </div>
      </div>
    </main>
  );
}
