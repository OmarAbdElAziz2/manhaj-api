import { M } from "@/lib/models";
import { runAs } from "@/lib/tenant";
import { connect } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: { slug: string } }) {
  await connect();
  const admin = { tenantId: null, userId: "public", role: "platform_admin" as const };
  const tenant: any = await runAs(admin, () => M.Tenant.findOne({ slug: params.slug }).lean());
  const host = new URL(req.url).host;
  const base = `https://${host}`;
  if (!tenant) return new Response("not found", { status: 404 });
  const courses: any[] = await runAs({ tenantId: String(tenant._id), userId: "public", role: "student" }, () =>
    M.Course.find({ published: true }).select("_id updatedAt").lean()) as any[];
  const urls = [
    `<url><loc>${base}/s/${params.slug}</loc><changefreq>weekly</changefreq><priority>1.0</priority></url>`,
    ...courses.map((c) => `<url><loc>${base}/s/${params.slug}/c/${c._id}</loc><changefreq>weekly</changefreq><priority>0.8</priority></url>`),
  ];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join("")}</urlset>`;
  return new Response(xml, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=600" } });
}
