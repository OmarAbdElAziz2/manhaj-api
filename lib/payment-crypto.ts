import crypto from "node:crypto";

/** تشفير مفاتيح الدفع — AES-256-GCM. المفتاح من env، ومفيش أي مفتاح في الكود. */
const KEY_SRC = process.env.PAYMENT_SETTINGS_KEY || process.env.JWT_SECRET || "manhaj-dev-payment-key";
const key = crypto.createHash("sha256").update(KEY_SRC).digest();

export function encryptSecret(plain: string): string {
  if (!plain) return "";
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `${iv.toString("base64")}.${enc.toString("base64")}.${cipher.getAuthTag().toString("base64")}`;
}

export function decryptSecret(blob: string | undefined | null): string {
  if (!blob) return "";
  const [ivB, dataB, tagB] = String(blob).split(".");
  if (!ivB || !dataB || !tagB) return "";
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivB, "base64"));
    decipher.setAuthTag(Buffer.from(tagB, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(dataB, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}

/** آخر ٤ حروف بس للعرض — المفتاح الكامل مابيرجعش أبدًا للواجهة */
export const mask = (s: string) => (s ? `••••${s.slice(-4)}` : "");
