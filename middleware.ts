import { NextResponse, type NextRequest } from "next/server";

/**
 * حماية الميثودات على المسارات العامة في /api/v1.
 *
 * المسارات دي كانت بتردّ 200 على أي ميثود (GET/POST/PUT/PATCH/DELETE) لأن الـhandler
 * بيقرأ ويتجاهل الميثود. هنا بنحدد الميثودات المسموحة لكل مسار، وأي ميثود تانية
 * بترجع 405 مع هيدر Allow قبل ما توصل لأي handler.
 *
 * المسارات اللي تحتها (/wallet/topup · /sessions/revoke-all · /payments/intent …)
 * مالهاش علاقة بالقايمة دي — القاعدة بتتطبق على المسار الأعلى بس.
 */
const COLLECTION_METHODS: Record<string, string[]> = {
  team: ["GET"],
  directory: ["GET"],
  features: ["GET"],
  "certificate-templates": ["GET", "POST"],
  home: ["GET"],
  decks: ["GET", "POST"],
  tools: ["GET"],
  cohorts: ["GET", "POST"],
  attendance: ["GET", "POST"],
  grades: ["GET", "POST"],
  "parent-records": ["GET"],
  payments: ["GET"],
  sessions: ["GET"],
  wallet: ["GET"],
};

export function middleware(req: NextRequest) {
  const url = new URL(req.url);
  const parts = url.pathname.replace(/^\/api\/v1\/?/, "").split("/").filter(Boolean);
  const [a, b] = parts;
  const allowed = !b && a ? COLLECTION_METHODS[a] : undefined;
  if (!allowed) return NextResponse.next();

  // OPTIONS = preflight بتاع CORS، وHEAD بيمشي زي GET
  if (req.method === "OPTIONS") return NextResponse.next();
  const method = req.method === "HEAD" ? "GET" : req.method;
  if (allowed.includes(method)) return NextResponse.next();

  const headers: Record<string, string> = {
    Allow: allowed.join(", "),
    "content-type": "application/json",
  };
  const origin = req.headers.get("origin") || "";
  if (origin) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Vary"] = "Origin";
    headers["Access-Control-Allow-Credentials"] = "true";
  }
  return new NextResponse(
    JSON.stringify({ ok: false, error: "METHOD_NOT_ALLOWED", allow: allowed }),
    { status: 405, headers }
  );
}

export const config = { matcher: "/api/v1/:path*" };
