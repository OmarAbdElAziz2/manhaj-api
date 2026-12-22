import crypto from "node:crypto";
import type { PaymentProvider, CreateIntentInput, ProviderConfig, ProviderIntent, RefundInput, RefundResult, WebhookResult } from "./types";

/**
 * مزوّد تجريبي كامل — بيشتغل من غير أي مفاتيح حقيقية.
 * بيولّد صفحة دفع داخلية (/pay/mock/<ref>) فيها «ادفع» و«افشل» و«الغي».
 */
export const mockProvider: PaymentProvider = {
  id: "mock",

  isConfigured() {
    return true;
  },

  async createIntent(input: CreateIntentInput, cfg: ProviderConfig): Promise<ProviderIntent> {
    const providerRef = `mock_${crypto.randomBytes(8).toString("hex")}`;
    return {
      provider: "mock",
      providerRef,
      status: "pending",
      checkoutUrl: `/pay/mock/${providerRef}`,
      clientData: { mode: cfg.mode, amount: input.amount.amount, currency: input.amount.currency },
      raw: { idempotencyKey: input.idempotencyKey, description: input.description },
    };
  },

  async getStatus(providerRef: string) {
    // الحالة الحقيقية محفوظة عندنا؛ المزوّد التجريبي مابيعرفش حاجة أكتر
    return { status: "pending" as const, raw: { providerRef } };
  },

  /** التوقيع في الوضع التجريبي: HMAC على الجسم بمفتاح الإعدادات (أو مفتاح افتراضي) */
  async verifyWebhook(headers: Record<string, string>, rawBody: string, cfg: ProviderConfig): Promise<WebhookResult> {
    const secret = cfg.hmacSecret || "mock-secret";
    const given = headers["x-mock-signature"] || headers["X-Mock-Signature"] || "";
    const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
    const verified = !!given && given.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
    let parsed: any = {};
    try { parsed = JSON.parse(rawBody || "{}"); } catch { parsed = {}; }
    const map: Record<string, any> = {
      paid: "paid", authorized: "authorized", failed: "failed",
      refunded: "refunded", expired: "expired", canceled: "canceled",
    };
    return {
      verified,
      providerRef: parsed.providerRef || null,
      status: map[String(parsed.status || "")] || undefined,
      amount: typeof parsed.amount === "number" ? parsed.amount : null,
      eventId: parsed.eventId || null,
      eventType: parsed.status ? `mock.${parsed.status}` : null,
      raw: parsed,
      reason: verified ? undefined : "توقيع الـwebhook مش مطابق",
    };
  },

  async refund(input: RefundInput, _cfg: ProviderConfig): Promise<RefundResult> {
    return {
      provider: "mock",
      providerRef: `mockrf_${crypto.randomBytes(6).toString("hex")}`,
      status: "succeeded",
      raw: { for: input.providerRef, amount: input.amount.amount },
    };
  },
};
