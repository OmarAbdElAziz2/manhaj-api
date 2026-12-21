import { M } from "@/lib/models";
import { runAs } from "@/lib/tenant";
import { connect } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const host = new URL(req.url).host;
  await connect();
  const admin = { tenantId: null, userId: "public", role: "platform_admin" as const };
  const tenants: any[] = await runAs(admin, () => M.Tenant.find({}).select("slug site").lean()) as any[];
  const live = tenants.filter((t) => t.site?.published);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${live.map((t) => `<sitemap><loc>https://${host}/s/${t.slug}/sitemap.xml</loc></sitemap>`).join("\n")}
</sitemapindex>`;
  return new Response(xml, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=600" } });
}
