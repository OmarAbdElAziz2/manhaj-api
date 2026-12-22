import crypto from "node:crypto";
import { cookies, headers } from "next/headers";

const SECRET = process.env.AUTH_SECRET || "dev-only-secret-change-me";

export function hashPassword(pw: string) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(pw, salt, 64).toString("hex");
  return `scrypt:${salt}:${hash}`;
}
export function verifyPassword(pw: string, stored: string) {
  const [scheme, salt, hash] = (stored || "").split(":");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const test = crypto.scryptSync(pw, salt, 64).toString("hex");
  const a = Buffer.from(hash, "hex"), b = Buffer.from(test, "hex");
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface Session { uid: string; tid: string | null; role: "teacher" | "student" | "parent" | "platform_admin" | "team"; exp: number; jti?: string }

export function signSession(s: Omit<Session, "exp" | "jti">, days = 7): string {
  const payload: Session = { ...s, jti: crypto.randomBytes(9).toString("hex"), exp: Date.now() + days * 864e5 };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", SECRET).update(body).digest("base64url");
  return `${body}.${sig}`;
}
export function readSession(token?: string): Session | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expect = crypto.createHmac("sha256", SECRET).update(body).digest("base64url");
  if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  const payload = JSON.parse(Buffer.from(body, "base64url").toString()) as Session;
  if (payload.exp < Date.now()) return null;
  return payload;
}
export const COOKIE = "mh_sid";
export const setSessionCookie = (token: string) =>
  cookies().set(COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 7 * 86400 });
export const clearSessionCookie = () => cookies().set(COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
export const sessionFromCookies = () => {
  const fromCookie = cookies().get(COOKIE)?.value;
  if (fromCookie) return readSession(fromCookie);
  // عميل استاتيك على دومين تاني: التوكن في الهيدر بدل الكوكي
  const auth = headers().get("authorization") || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  return readSession(bearer || undefined);
};
