/**
 * طبقة مزوّد الدفع المجرّدة.
 * مفيش أي كود بزنس بيتكلم مع بوابة مباشرة — كل حاجة بتعدي من الواجهة دي.
 * إضافة بوابة جديدة = ملف واحد + سطر في السجل (index.ts) + إعدادات في السوبر بانل.
 */

export type Money = { amount: number; currency: "EGP" };

export type IntentStatus =
  | "pending"
  | "authorized"
  | "paid"
  | "failed"
  | "refunded"
  | "expired"
  | "canceled";

export type IntentKind =
  | "course"          // شراء طالب لكورس (دفعة واحدة)
  | "course_monthly"  // اشتراك شهري لكورس
  | "plan"            // اشتراك الأكاديمية في باقة
  | "tool"            // أداة مدفوعة (سعر + مدة)
  | "wallet_topup"    // شحن محفظة
  | "installment"     // قسط
  | "booking";        // حجز فردي

export type CreateIntentInput = {
  tenantId: string;
  kind: IntentKind;
  amount: Money;
  /** مرجع داخلي (courseId / planId / toolId / …) */
  refId?: string | null;
  studentId?: string | null;
  /** مفتاح التكرار — نفس المفتاح مايعملش عمليتين */
  idempotencyKey: string;
  description: string;
  customer?: { name?: string; email?: string; phone?: string };
  /** مسار الرجوع بعد الدفع (نجاح/فشل) */
  returnUrl?: string;
  metadata?: Record<string, string>;
};

export type ProviderIntent = {
  provider: string;
  providerRef: string;
  status: IntentStatus;
  /** رابط صفحة الدفع عند البوابة (لو موجود) */
  checkoutUrl?: string | null;
  /** بيانات إضافية للبوابة (iframe id, client secret …) */
  clientData?: Record<string, any>;
  raw?: any;
};

export type WebhookResult = {
  /** هل التوقيع سليم؟ لو false ممنوع أي تغيير في الحالة */
  verified: boolean;
  providerRef?: string | null;
  status?: IntentStatus;
  amount?: number | null;
  eventId?: string | null;
  eventType?: string | null;
  raw?: any;
  reason?: string;
};

export type RefundInput = {
  providerRef: string;
  amount: Money;
  reason?: string;
  idempotencyKey: string;
};

export type RefundResult = {
  provider: string;
  providerRef: string;
  status: "pending" | "succeeded" | "failed";
  raw?: any;
};

export type ProviderConfig = {
  mode: "test" | "live";
  apiKey?: string;
  integrationIds?: Record<string, string>;
  iframeId?: string;
  hmacSecret?: string;
  extra?: Record<string, string>;
};

export interface PaymentProvider {
  /** معرّف المزوّد: mock / paymob / … */
  readonly id: string;
  /** هل الإعدادات كافية للعمل؟ */
  isConfigured(cfg: ProviderConfig): boolean;
  createIntent(input: CreateIntentInput, cfg: ProviderConfig): Promise<ProviderIntent>;
  /** استعلام حالة من البوابة (للمطابقة عند غياب الـwebhook) */
  getStatus(providerRef: string, cfg: ProviderConfig): Promise<{ status: IntentStatus; raw?: any }>;
  verifyWebhook(headers: Record<string, string>, rawBody: string, cfg: ProviderConfig): Promise<WebhookResult>;
  refund(input: RefundInput, cfg: ProviderConfig): Promise<RefundResult>;
}
