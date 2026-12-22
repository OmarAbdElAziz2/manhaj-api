import React from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { M } from "@/lib/models";
import { runAs } from "@/lib/tenant";
import { connect } from "@/lib/db";
import { PROVIDER_TYPES, STAGES, SUBJECTS } from "@/lib/api-directory";

export const dynamic = "force-dynamic";

async function baseUrl() {
  const h = headers();
  const host = h.get("x-forwarded-host") || h.get("host") || "manhaj-eta.vercel.app";
  const proto = h.get("x-forwarded-proto") || "https";
  return `${proto}://${host}`;
}

type Search = { q?: string; type?: string; subject?: string; stage?: string };

async function load(search: Search) {
  await connect();
  const MM: any = M;
  const admin = { tenantId: null, userId: "public", role: "platform_admin" as const };
  const tenants: any[] = await runAs(admin, () => M.Tenant.find({}).lean()) as any[];
  const courses: any[] = await runAs(admin, () => M.Course.find({ published: true }).lean()) as any[];
  const students: any[] = await runAs(admin, () => M.Student.find({}).lean()) as any[];
  const q = (search.q || "").trim().toLowerCase();
  return tenants
    .filter((t) => t.site?.published || t.status === "active" || courses.some((c: any) => String(c.tenantId) === String(t._id)))
    .filter((t) => (search.type ? (t.providerType || "teacher") === search.type : true))
    .filter((t) => (search.subject ? (t.subjects || []).includes(search.subject) : true))
    .filter((t) => (search.stage ? (t.stages || []).includes(search.stage) : true))
    .filter((t) => {
      if (!q) return true;
      return `${t.name} ${(t.subjects || []).join(" ")} ${(t.stages || []).join(" ")} ${t.city || ""}`.toLowerCase().includes(q);
    })
    .map((t) => {
      const tid = String(t._id);
      const mine = courses.filter((c) => String(c.tenantId) === tid);
      return {
        slug: t.slug, name: t.name, type: t.providerType || "teacher",
        subjects: t.subjects || [], stages: t.stages || [], city: t.city || "", bio: t.bio || "",
        verified: !!t.verified, courses: mine.length,
        students: students.filter((s) => String(s.tenantId) === tid).length,
        freeLessons: mine.reduce((n, c) => n + (c.lessons || []).filter((l: any) => l.free).length, 0),
      };
    })
    .sort((a, b) => b.courses - a.courses || b.students - a.students);
}

export async function generateMetadata({ searchParams }: { searchParams: Search }): Promise<Metadata> {
  const base = await baseUrl();
  const bits = [searchParams.subject, searchParams.stage && STAGES.find((s) => s.id === searchParams.stage)?.name, searchParams.type && PROVIDER_TYPES.find((t) => t.id === searchParams.type)?.name].filter(Boolean);
  const title = bits.length ? `مدرسون ومراكز ${bits.join(" — ")} | منهاج` : "دليل المدرسين والمراكز | منهاج";
  const description = "دليل منهاج: ابحث عن مدرس أو مركز أو مدرب بمادة ومرحلة دراسية، وادخل صفحته واشترك في كورساته.";
  return {
    title, description,
    alternates: { canonical: `${base}/directory` },
    openGraph: { title, description, url: `${base}/directory`, siteName: "منهاج", locale: "ar_EG", type: "website" },
  };
}

const chip = (active: boolean): React.CSSProperties => ({
  display: "inline-flex", alignItems: "center", padding: "6px 12px", borderRadius: 999, fontSize: ".82rem",
  border: `1px solid ${active ? "#0e5c4a" : "#e3ded4"}`, background: active ? "#0e5c4a" : "#fff",
  color: active ? "#fff" : "#2b2823", textDecoration: "none", fontWeight: 600,
});

export default async function DirectoryPage({ searchParams }: { searchParams: Search }) {
  const rows = await load(searchParams);
  const base = await baseUrl();
  const build = (patch: Search) => {
    const q = new URLSearchParams();
    const merged = { ...searchParams, ...patch };
    Object.entries(merged).forEach(([k, v]) => { if (v) q.set(k, String(v)); });
    const s = q.toString();
    return `${base}/directory${s ? `?${s}` : ""}`;
  };
  const ld = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "دليل المدرسين والمراكز — منهاج",
    numberOfItems: rows.length,
    itemListElement: rows.slice(0, 20).map((r, i) => ({
      "@type": "ListItem", position: i + 1, url: `${base}/s/${r.slug}`, name: r.name,
    })),
  };

  return (
    <main style={{ direction: "rtl", fontFamily: "'Cairo', system-ui, sans-serif", background: "#fbf8f3", color: "#12100e", minHeight: "100vh" }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <header style={{ borderBottom: "1px solid #e7dfd2", background: "#fff" }}>
        <div style={{ maxWidth: 1080, margin: "0 auto", padding: "14px 20px", display: "flex", alignItems: "center", gap: 12 }}>
          <a href="https://omarabdelaziz2.github.io/manhaj-web/" style={{ display: "flex", alignItems: "center", gap: 10, textDecoration: "none", color: "inherit" }}>
            <span style={{ width: 34, height: 34, borderRadius: 10, background: "#0e5c4a", color: "#fff", display: "grid", placeItems: "center", fontWeight: 800 }}>م</span>
            <strong>منهاج</strong>
          </a>
          <span style={{ color: "#6d675e", fontSize: ".85rem", marginInlineStart: "auto" }}>دليل المدرسين والمراكز</span>
        </div>
      </header>

      <div style={{ maxWidth: 1080, margin: "0 auto", padding: "28px 20px 60px" }}>
        <h1 style={{ fontSize: "clamp(1.6rem,4vw,2.4rem)", margin: 0 }}>ابحث عن مدرس أو مركز</h1>
        <p style={{ color: "#6d675e", marginTop: 8 }}>كل مقدّم محتوى له صفحته وكورساته. اختار المادة والمرحلة وابدأ.</p>

        <form method="get" action="/directory" style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 18 }}>
          <input name="q" defaultValue={searchParams.q || ""} placeholder="اسم المدرس أو المركز أو المادة"
            style={{ flex: 1, minWidth: 240, padding: "12px 16px", borderRadius: 999, border: "1px solid #e3ded4", background: "#fff", font: "inherit" }} />
          <select name="type" defaultValue={searchParams.type || ""} style={{ padding: "12px 16px", borderRadius: 999, border: "1px solid #e3ded4", background: "#fff", font: "inherit" }}>
            <option value="">كل الأنواع</option>
            {PROVIDER_TYPES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <select name="stage" defaultValue={searchParams.stage || ""} style={{ padding: "12px 16px", borderRadius: 999, border: "1px solid #e3ded4", background: "#fff", font: "inherit" }}>
            <option value="">كل المراحل</option>
            {STAGES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <button type="submit" style={{ padding: "12px 22px", borderRadius: 999, border: 0, background: "#0e5c4a", color: "#fff", fontWeight: 700, font: "inherit", cursor: "pointer" }}>ابحث</button>
        </form>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 16 }}>
          <a href={build({ subject: "" })} style={chip(!searchParams.subject)}>كل المواد</a>
          {SUBJECTS.slice(0, 12).map((s) => (
            <a key={s} href={build({ subject: s })} style={chip(searchParams.subject === s)}>{s}</a>
          ))}
        </div>

        <p style={{ color: "#6d675e", marginTop: 20, fontSize: ".9rem" }}>{rows.length} نتيجة</p>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 16, marginTop: 12 }}>
          {rows.length === 0 && (
            <div style={{ background: "#fff", border: "1px solid #e7dfd2", borderRadius: 16, padding: 20 }}>
              <strong>مفيش نتائج بالفلاتر دي</strong>
              <p style={{ color: "#6d675e", marginTop: 6 }}>جرّب مادة أو مرحلة تانية.</p>
            </div>
          )}
          {rows.map((r) => (
            <a key={r.slug} href={`/s/${r.slug}`} style={{ background: "#fff", border: "1px solid #e7dfd2", borderRadius: 16, padding: 18, textDecoration: "none", color: "inherit", display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ width: 38, height: 38, borderRadius: 12, background: "#e4f0ec", color: "#0e5c4a", display: "grid", placeItems: "center", fontWeight: 800 }}>{r.name.charAt(0)}</span>
                <div>
                  <strong style={{ display: "block" }}>{r.name}</strong>
                  <span style={{ fontSize: ".76rem", color: "#6d675e" }}>
                    {(PROVIDER_TYPES.find((t) => t.id === r.type) || PROVIDER_TYPES[0]).name}
                    {r.city ? ` • ${r.city}` : ""}
                  </span>
                </div>
              </div>
              {r.subjects.length > 0 && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {r.subjects.slice(0, 3).map((s: string) => (
                    <span key={s} style={{ fontSize: ".72rem", background: "#f4efe7", padding: "3px 8px", borderRadius: 999 }}>{s}</span>
                  ))}
                </div>
              )}
              {r.stages.length > 0 && (
                <div style={{ fontSize: ".76rem", color: "#6d675e" }}>
                  {r.stages.map((s: string) => STAGES.find((x) => x.id === s)?.name || s).join(" • ")}
                </div>
              )}
              <div style={{ display: "flex", gap: 12, fontSize: ".8rem", color: "#6d675e", marginTop: "auto" }}>
                <span>{r.courses} كورس</span>
                <span>{r.students} طالب</span>
                {r.freeLessons > 0 && <span>{r.freeLessons} معاينة</span>}
              </div>
            </a>
          ))}
        </div>
      </div>
    </main>
  );
}
