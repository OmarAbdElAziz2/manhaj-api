import crypto from "node:crypto";

/**
 * توكن الغرفة: الـJWT بيتوقّع هنا عشان سيرفر Jitsi بتاعنا مايقبلش غير الناس اللي عدّت من منهاج.
 * المفتاح من env (MEETING_JWT_SECRET) — مفيش مفتاح في الكود.
 */
const b64url = (input: Buffer | string) =>
  Buffer.from(input).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");

export function meetingJwt(opts: {
  room: string;
  name: string;
  moderator: boolean;
  email?: string;
  appId?: string;
  secret?: string;
  ttlSec?: number;
}): string | null {
  const appId = opts.appId || process.env.MEETING_JWT_APP_ID || "";
  const secret = opts.secret || process.env.MEETING_JWT_SECRET || "";
  if (!appId || !secret) return null;
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "HS256", typ: "JWT" };
  const payload = {
    aud: appId,
    iss: appId,
    sub: appId,
    room: opts.room,
    iat: now,
    nbf: now - 10,
    exp: now + (opts.ttlSec || 7200),
    context: {
      user: {
        name: opts.name || "مستخدم منهاج",
        email: opts.email || "",
        moderator: !!opts.moderator,
      },
    },
  };
  const body = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const sig = crypto.createHmac("sha256", secret).update(body).digest();
  return `${body}.${b64url(sig)}`;
}

export const isOwnMeetingServer = (domain: string) => {
  const own = (process.env.MEETING_DOMAIN || "").trim().toLowerCase();
  return !!own && !!domain && domain.toLowerCase() === own;
};
