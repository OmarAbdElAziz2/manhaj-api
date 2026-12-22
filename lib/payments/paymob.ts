import crypto from "node:crypto";
import type { PaymentProvider, CreateIntentInput, ProviderConfig, ProviderIntent, RefundInput, RefundResult, WebhookResult, IntentStatus } from "./types";

/**
 * محرك Paymob (Accept) — جاهز للربط.
 * المطلوب من صاحب الحساب: API key + integration IDs + iframe ID + HMAC secret.
 * مفيش أي مفتاح في الكود: كله بييجي من إعدادات السوبر بانل (مشفّرة) أو env.
 */

const BASE = "https://accept.paymob.com/api";

async function call(path: string, body: any, token?: string) {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (!res.ok) throw new Error(`PAYMOB_${res.status}: ${text.slice(0, 200)}`);
  return data;
}

const statusFromPaymob = (obj: any): IntentStatus => {
  const s = String(obj?.status || obj?.data?.status || "").toLowerCase();
  const success = obj?.success === true || obj?.data?.success === true;
  if (s === "refunded" || obj?.is_refunded === true) return "refunded";
  if (success) return "paid";
  if (s === "failed" || s === "declined" || obj?.success === false) return "failed";
  if (s === "expired") return "expired";
  if (s === "canceled" || s === "voided") return "canceled";
  return "pending";
};

export const paymobProvider: PaymentProvider = {
  id: "paymob",

  isConfigured(cfg: ProviderConfig) {
    return !!(cfg.apiKey && cfg.integrationIds && Object.keys(cfg.integrationIds).length && cfg.iframeId && cfg.hmacSecret);
  },

  async createIntent(input: CreateIntentInput, cfg: ProviderConfig): Promise<ProviderIntent> {
    if (!cfg.apiKey) throw new Error("PAYMOB_NOT_CONFIGURED");
    // 1) مصادقة
    const auth = await call("/auth/tokens", { api_key: cfg.apiKey });
    const token = auth?.token;
    if (!token) throw new Error("PAYMOB_AUTH_FAILED");

    const amountCents = Math.round(input.amount.amount * 100);
    const integrationId =
      cfg.integrationIds?.[input.kind] ||
      cfg.integrationIds?.default ||
      Object.values(cfg.integrationIds || {})[0];

    // 2) إنشاء الطلب
    const order = await call("/ecommerce/orders", {
      auth_token: token,
      delivery_needed: false,
      amount_cents: amountCents,
      currency: input.amount.currency,
      merchant_order_id: input.idempotencyKey,
      items: [{ name: input.description, amount_cents: amountCents, quantity: 1 }],
    }, token);

    // 3) مفتاح الدفع
    const key = await call("/acceptance/payment_keys", {
      auth_token: token,
      amount_cents: amountCents,
      expiration: 3600,
      order_id: order.id,
      billing_data: {
        first_name: input.customer?.name?.split(" ")[0] || "NA",
        last_name: input.customer?.name?.split(" ").slice(1).join(" ") || "NA",
        email: input.customer?.email || "na@example.com",
        phone_number: input.customer?.phone || "NA",
        country: "EG",
        city: "NA", street: "NA", building: "NA", floor: "NA", apartment: "NA", state: "NA",
      },
      currency: input.amount.currency,
      integration_id: integrationId,
      lock_order_when_paid: true,
    }, token);

    return {
      provider: "paymob",
      providerRef: String(order.id),
      status: "pending",
      checkoutUrl: `${BASE}/acceptance/iframes/${cfg.iframeId}?payment_token=${key?.token}`,
      clientData: { paymentKey: key?.token, iframeId: cfg.iframeId, orderId: order.id },
      raw: { order, mode: cfg.mode },
    };
  },

  async getStatus(providerRef: string, cfg: ProviderConfig) {
    const auth = await call("/auth/tokens", { api_key: cfg.apiKey });
    const res = await fetch(`${BASE}/ecommerce/orders/${providerRef}`, {
      headers: { authorization: `Bearer ${auth?.token}` },
    });
    const data = await res.json();
    return { status: statusFromPaymob(data), raw: data };
  },

  /** HMAC على الحقول المرتبة زي ما Paymob بتوثّق */
  async verifyWebhook(_headers: Record<string, string>, rawBody: string, cfg: ProviderConfig): Promise<WebhookResult> {
    let payload: any = {};
    try { payload = JSON.parse(rawBody || "{}"); } catch { payload = {}; }
    const obj = payload.obj || payload;
    const concat = [
      obj.amount_cents, obj.created_at, obj.currency, obj.error_occured, obj.has_parent_transaction,
      obj.id, obj.integration_id, obj.is_3d_secure, obj.is_auth, obj.is_capture, obj.is_refunded,
      obj.is_standalone_payment, obj.is_voided, obj.order?.id, obj.owner, obj.pending,
      obj.source_data?.pan, obj.source_data?.sub_type, obj.source_data?.type, obj.success,
    ].map((v) => (v === undefined || v === null ? "" : String(v))).join("");

    const expected = crypto.createHmac("sha512", cfg.hmacSecret || "").update(concat).digest("hex");
    const given = String(payload.hmac || payload.obj?.hmac || "");
    const verified = !!given && given.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));

    return {
      verified,
      providerRef: obj.order?.id ? String(obj.order.id) : null,
      status: statusFromPaymob(obj),
      amount: obj.amount_cents ? Math.round(Number(obj.amount_cents)) / 100 : null,
      eventId: obj.id ? String(obj.id) : null,
      eventType: obj.is_refunded ? "refund" : "transaction",
      raw: payload,
      reason: verified ? undefined : "HMAC مش مطابق",
    };
  },

  async refund(input: RefundInput, cfg: ProviderConfig): Promise<RefundResult> {
    const auth = await call("/auth/tokens", { api_key: cfg.apiKey });
    const res = await call("/acceptance/void_refund/refund", {
      auth_token: auth?.token,
      transaction_id: input.providerRef,
      amount_cents: Math.round(input.amount.amount * 100),
    }, auth?.token);
    return {
      provider: "paymob",
      providerRef: String(res?.id || input.providerRef),
      status: res?.success === false ? "failed" : "succeeded",
      raw: res,
    };
  },
};
