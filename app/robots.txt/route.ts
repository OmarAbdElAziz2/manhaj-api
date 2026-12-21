export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const host = new URL(req.url).host;
  const body = `User-agent: *
Allow: /s/
Disallow: /api/

Sitemap: https://${host}/sitemap-index.xml
`;
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
