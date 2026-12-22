import React from "react";
import type { Metadata } from "next";
import { connect } from "@/lib/db";
import { M } from "@/lib/models";
import { runAs } from "@/lib/tenant";

export const dynamic = "force-dynamic";

async function load(slug: string, contestId?: string) {
  await connect();
  const admin = { tenantId: null, userId: "public", role: "platform_admin" as const };
  const t: any = await runAs(admin, () => (M.Tenant as any).findOne({ slug }).lean());
  if (!t) return null;
  const tenantId = String(t._id);
  return runAs({ tenantId, userId: "public", role: "student" }, async () => {
    let contest: any = null;
    if (contestId && /^[a-f0-9]{24}$/i.test(contestId)) contest = await M.Contest.findById(contestId).lean() as any;
    if (!contest) contest = await M.Contest.findOne({ published: { $ne: false } }).sort({ startsAt: -1 }).lean() as any;
    if (!contest) return { tenant: t, contest: null, rows: [], contests: [] as any[] };
    const entries: any[] = await M.ContestEntry.find({ contestId: String(contest._id), submittedAt: { $ne: null } })
      .sort({ score: -1, submittedAt: 1 }).limit(50).lean() as any[];
    const contests: any[] = await M.Contest.find({ published: { $ne: false } }).sort({ startsAt: -1 }).limit(12).lean() as any[];
    return {
      tenant: t,
      contest: { id: String(contest._id), title: contest.title, prize: contest.prize || "", questions: (contest.questions || []).length, startsAt: contest.startsAt, endsAt: contest.endsAt },
      rows: entries.map((e, i) => ({ rank: i + 1, name: e.studentName, score: e.score, total: e.total })),
      contests: contests.map((c) => ({ id: String(c._id), title: c.title })),
    };
  });
}

export async function generateMetadata({ params }: { params: { slug: string } }): Promise<Metadata> {
  const data = await load(params.slug);
  if (!data) return { title: "الأكاديمية مش موجودة" };
  return { title: `لوحة الصدارة · ${data.tenant.name}`, description: `ترتيب الطلاب في مسابقات ${data.tenant.name}.` };
}

export default async function LeaderboardPage({ params, searchParams }: { params: { slug: string }; searchParams: { contest?: string } }) {
  const data = await load(params.slug, searchParams?.contest);
  if (!data) {
    return (
      <main style={{ fontFamily: "system-ui, sans-serif", padding: 40, textAlign: "center", direction: "rtl" }}>
        <h1>الأكاديمية مش موجودة</h1>
      </main>
    );
  }
  const { tenant, contest, rows, contests } = data as any;
  const medal = (r: number) => (r === 1 ? "🥇" : r === 2 ? "🥈" : r === 3 ? "🥉" : `#${r}`);
  return (
    <main dir="rtl" style={{ fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif", background: "#f7f5ef", minHeight: "100vh", padding: "2.5rem 1rem" }}>
      <div style={{ maxWidth: 760, margin: "0 auto" }}>
        <a href={`/s/${tenant.slug}`} style={{ color: "#0e5c4a", fontSize: ".85rem", textDecoration: "none" }}>← {tenant.name}</a>
        <h1 style={{ margin: ".6rem 0 .2rem", fontSize: "1.7rem" }}>لوحة الصدارة</h1>
        {contest ? (
          <>
            <p style={{ color: "#6b6b6b", marginTop: 0 }}>
              {contest.title} · {contest.questions} سؤال{contest.prize ? ` · الجايزة: ${contest.prize}` : ""}
            </p>
            {contests.length > 1 && (
              <div style={{ display: "flex", gap: ".4rem", flexWrap: "wrap", margin: "1rem 0" }}>
                {contests.map((c: any) => (
                  <a key={c.id} href={`/s/${tenant.slug}/leaderboard?contest=${c.id}`}
                     style={{ padding: ".35rem .7rem", borderRadius: 999, border: "1px solid #ddd8ca", background: c.id === contest.id ? "#0e5c4a" : "#fff", color: c.id === contest.id ? "#fff" : "#333", fontSize: ".8rem", textDecoration: "none" }}>
                    {c.title}
                  </a>
                ))}
              </div>
            )}
            {rows.length === 0 ? (
              <p style={{ background: "#fff", borderRadius: 14, padding: "1.2rem", border: "1px solid #e8e4da" }}>لسه محدش سلّم في المسابقة دي.</p>
            ) : (
              <div style={{ background: "#fff", borderRadius: 14, border: "1px solid #e8e4da", overflow: "hidden" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: ".95rem" }}>
                  <thead>
                    <tr style={{ background: "#faf8f2", textAlign: "right" }}>
                      <th style={{ padding: ".7rem" }}>الترتيب</th>
                      <th style={{ padding: ".7rem" }}>الطالب</th>
                      <th style={{ padding: ".7rem" }}>الدرجة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r: any) => (
                      <tr key={r.rank} style={{ borderTop: "1px solid #f0ede4" }}>
                        <td style={{ padding: ".7rem", fontWeight: 700 }}>{medal(r.rank)}</td>
                        <td style={{ padding: ".7rem" }}>{r.name}</td>
                        <td style={{ padding: ".7rem" }}>{r.score} / {r.total}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : (
          <p style={{ background: "#fff", borderRadius: 14, padding: "1.2rem", border: "1px solid #e8e4da" }}>مفيش مسابقات منشورة لسه.</p>
        )}
      </div>
    </main>
  );
}
