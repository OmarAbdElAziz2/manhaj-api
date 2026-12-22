import crypto from "node:crypto";
import { M } from "./models";
import { inTenant, ok, err, needRole, isId, requireUser, type Ctx } from "./api-core";
import { connect } from "./db";
import { runAs } from "./tenant";
import { ensurePlans } from "./features";
import { getProvider } from "./payments";
import type { ProviderConfig, IntentKind } from "./payments";
import { encryptSecret, decryptSecret, mask } from "./payment-crypto";
import { toPiastres, toEgp, recordSale } from "./money";
import { PLANS } from "./api-billing";

/* ================= إعدادات الدفع (سوبر بانل) ================= */

const settingsKey = "payments";

/** يجهّز ctx.user لأي مسار بره tenant (إعدادات الدفع على مستوى المنصة) */
async function asUser(ctx: Ctx) {
  await connect();
  const u = await requireUser();
  if (!u) return null;
  ctx.user = { tenantId: u.tid as any, userId: u.uid, role: u.role as any } as any;
  return ctx.user;
}

async function loadSettings() {
  // إعدادات الدفع على مستوى المنصة: لازم تتقرا في سياق المنصة مش سياق أكاديمية،
  // وإلا عزل الـtenant بيرجّع «مفيش إعدادات» ويرجع mock حتى في وضع live
  const doc: any = await runAs({ tenantId: null, userId: "system", role: "platform_admin" } as any,
    () => (M.PlatformSettings as any).findOne({ key: settingsKey }).lean());
  return doc || { provider: "mock", mode: "test", integrationIds: {} };
}

/** الإعدادات اللي المزوّد بيشتغل بيها — المفاتيح بتتفك هنا بس */
function providerConfig(doc: any): ProviderConfig {
  return {
    mode: doc.mode === "live" ? "live" : "test",
    apiKey: decryptSecret(doc.apiKeyEnc),
    hmacSecret: decryptSecret(doc.hmacSecretEnc),
    iframeId: doc.iframeId || "",
    integrationIds: doc.integrationIds || {},
  };
}

export async function getPaymentSettings(ctx: Ctx) {
  const u = await asUser(ctx);
  if (!u) return err("UNAUTHENTICATED", 401);
  if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
  return runAs(u as any, () => getPaymentSettingsInner(ctx));
}

async function getPaymentSettingsInner(ctx: Ctx) {
  const doc = await loadSettings();
  const cfg = providerConfig(doc);
  const provider = getProvider(doc.provider);
  const configured = provider.isConfigured(cfg) && !!cfg.apiKey && !!cfg.hmacSecret;
  return ok({
    settings: {
      provider: doc.provider || "mock",
      mode: doc.mode || "test",
      iframeId: doc.iframeId || "",
      integrationIds: doc.integrationIds || {},
      apiKeyMask: mask(cfg.apiKey || ""),
      hmacMask: mask(cfg.hmacSecret || ""),
      hasApiKey: !!cfg.apiKey,
      hasHmac: !!cfg.hmacSecret,
      status: configured ? "connected" : "disconnected",
      modeLabel: doc.mode === "live" ? "وضع حقيقي (live)" : "وضع تجريبي (test)",
      modeLabelEn: doc.mode === "live" ? "Live mode" : "Test mode",
      providerConfigured: configured,
      providers: ["mock", "paymob"],
    },
  });
}

export async function updatePaymentSettings(ctx: Ctx) {
  const u = await asUser(ctx);
  if (!u) return err("UNAUTHENTICATED", 401);
  if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
  return runAs(u as any, () => updatePaymentSettingsInner(ctx));
}

async function updatePaymentSettingsInner(ctx: Ctx) {
  const b = ctx.body || {};
  const patch: any = { updatedAt: new Date(), updatedBy: ctx.user!.userId };
  if (b.provider !== undefined) {
    if (!["mock", "paymob"].includes(String(b.provider))) return err("PROVIDER_UNKNOWN", 400);
    patch.provider = String(b.provider);
  }
  if (b.mode !== undefined) {
    if (!["test", "live"].includes(String(b.mode))) return err("MODE_INVALID", 400);
    patch.mode = String(b.mode);
  }
  if (b.iframeId !== undefined) {
    const v = String(b.iframeId || "").trim();
    if (v && !/^\d+$/.test(v)) return err("IFRAME_ID_INVALID", 400, { hint: "iframe ID لازم يكون أرقام بس." });
    patch.iframeId = v;
  }
  if (b.integrationIds !== undefined) {
    const src = b.integrationIds && typeof b.integrationIds === "object" ? b.integrationIds : {};
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(src)) {
      if (!v) continue;
      const val = String(v).trim();
      if (!/^\d+$/.test(val)) return err("INTEGRATION_ID_INVALID", 400, { hint: `Integration ID بتاع «${k}» لازم يكون أرقام بس.` });
      clean[String(k)] = val;
    }
    patch.integrationIds = clean;
  }
  // المفاتيح: بتتشفّر قبل التخزين، والقيمة الفاضية معناها "سيب اللي موجود"
  if (typeof b.apiKey === "string" && b.apiKey.trim()) patch.apiKeyEnc = encryptSecret(b.apiKey.trim());
  if (typeof b.hmacSecret === "string" && b.hmacSecret.trim()) patch.hmacSecretEnc = encryptSecret(b.hmacSecret.trim());
  if (b.clearApiKey === true) patch.apiKeyEnc = "";
  if (b.clearHmac === true) patch.hmacSecretEnc = "";

  await (M.PlatformSettings as any).findOneAndUpdate(
    { key: settingsKey },
    { $set: patch, $setOnInsert: { key: settingsKey } },
    { upsert: true, new: true }
  );
  return getPaymentSettings(ctx);
}

/* ================= نوايا الدفع ================= */

const KIND_LABEL: Record<string, string> = {
  course: "شراء كورس",
  course_monthly: "اشتراك شهري في كورس",
  plan: "اشتراك باقة الأكاديمية",
  tool: "أداة مدفوعة",
  wallet_topup: "شحن المحفظة",
  installment: "قسط",
  booking: "حجز فردي",
};

async function couponDiscount(tenantId: any, code: string, amountPiastres: number, courseId: any) {
  const c: any = await (M.Coupon as any).findOne({ code: String(code || "").toUpperCase(), tenantId }).lean();
  if (!c) return { error: "COUPON_INVALID" as const };
  if (c.active === false) return { error: "COUPON_INVALID" as const };
  if (c.expiresAt && new Date(c.expiresAt).getTime() < Date.now()) return { error: "COUPON_EXPIRED" as const };
  if (c.usageCap && (c.usedCount || 0) >= c.usageCap) return { error: "COUPON_LIMIT_REACHED" as const };
  if (courseId && c.scope === "courses" && Array.isArray(c.courseIds) && c.courseIds.length &&
      !c.courseIds.some((id: any) => String(id) === String(courseId))) return { error: "COUPON_WRONG_COURSE" as const };
  // نوع الكوبون هو اللي بيحدد الحساب: نسبة من السعر، أو مبلغ ثابت بالجنيه
  const isPercent = c.type === "percent" || c.percent != null;
  const raw = Number(c.percent ?? c.value ?? 0);
  const off = isPercent
    ? Math.round(amountPiastres * (raw / 100))
    : Math.round(raw * 100);
  // الخصم مايزيدش عن السعر وماينزلش تحت صفر
  return { coupon: c, discount: Math.max(0, Math.min(off, amountPiastres)) };
}

export async function createIntent(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const u = ctx.user!;
    // مفيش نية دفع من غير أكاديمية: بيمنع نوايا يتيمة (tenantId = null) بعدين تفشل عند التفعيل
    if (!u.tenantId) return err("TENANT_REQUIRED", 400, { hint: "سجّل دخولك من حساب الأكاديمية الأول." });
    const b = ctx.body || {};
    const kind = (["course", "course_monthly", "plan", "tool", "wallet_topup", "installment", "booking"].includes(b.kind) ? b.kind : "course") as IntentKind;

    // المفتاح إلزامي: نفس العملية مايتعملش مرتين
    const idem = String(b.idempotencyKey || "").trim();
    if (!idem) return err("IDEMPOTENCY_KEY_REQUIRED", 400);
    const existing: any = await (M.PaymentIntent as any).findOne({ idempotencyKey: idem }).lean();
    if (existing) return ok({ intent: existing, reused: true });

    let amountPiastres = 0;
    let description = String(b.description || KIND_LABEL[kind] || "دفعة");
    let refId: any = null;
    let planCycle: "monthly" | "yearly" = "monthly";
    let planSlug = "";
    let studentId: any = null;

    if (kind === "course" || kind === "course_monthly") {
      if (!isId(b.courseId)) return err("COURSE_REQUIRED", 400);
      const course: any = await (M.Course as any).findById(b.courseId).lean();
      if (!course) return err("COURSE_NOT_FOUND", 404);
      const monthly = kind === "course_monthly";
      const price = monthly ? (course.monthlyPrice ?? course.price ?? 0) : (course.price ?? 0);
      amountPiastres = toPiastres(Number(price) || 0);
      description = `${monthly ? "اشتراك شهري" : "شراء"} — ${course.title}`;
      refId = course._id;
      if (u.role === "student") {
        const me: any = await (M.User as any).findById(u.userId).lean();
        studentId = me?.studentId || null;
      }
    } else if (kind === "plan") {
      const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };
      const slug = String(b.planId || b.plan || "free").trim();
      const plan: any = await runAs(admin, () => (M.Plan as any).findOne({ slug }).lean());
      if (!plan) return err("PLAN_NOT_FOUND", 404);
      const cycle = String(b.cycle || "monthly") === "yearly" ? "yearly" : "monthly";
      const price = cycle === "yearly" ? (plan.priceYearly ?? 0) : (plan.priceMonthly ?? plan.price ?? 0);
      amountPiastres = toPiastres(Number(price) || 0);
      description = `اشتراك ${plan.name} — ${cycle === "yearly" ? "سنوي" : "شهري"}`;
      refId = plan._id;
      planSlug = slug;
      planCycle = cycle;
    } else if (kind === "wallet_topup" || kind === "installment" || kind === "tool" || kind === "booking") {
      amountPiastres = toPiastres(Number(b.amount) || 0);
      if (amountPiastres <= 0) return err("AMOUNT_INVALID", 400);
      refId = isId(b.refId) ? b.refId : null;
    }

    if (amountPiastres <= 0 && kind !== "plan") return err("AMOUNT_INVALID", 400);

    // الكوبون: بيتخصم قبل الدفع، وبيتسجل استخدامه مرة واحدة
    let discount = 0;
    let couponCode: string | undefined;
    if (b.couponCode) {
      const res = await couponDiscount(u.tenantId, String(b.couponCode), amountPiastres, refId);
      if ("error" in res) return err(res.error, 400);
      discount = res.discount || 0;
      couponCode = String(b.couponCode).toUpperCase();
    }
    // الإحالة بتتخصم زي الكوبون، واستخدامها بيتسجل بعد الدفع بس
    let referralCode: string | undefined;
    if (b.referralCode) {
      const rr: any = await (M.Referral as any).findOne({ code: String(b.referralCode).toUpperCase(), active: true }).lean();
      if (!rr) return err("REFERRAL_INVALID", 400, { hint: "كود الإحالة مش موجود أو مقفول." });
      const me: any = u.role === "student" ? await (M.User as any).findById(u.userId).lean() : null;
      const mySid = me?.studentId ? String(me.studentId) : null;
      const used: any[] = rr.usedBy || [];
      if (mySid && used.some((x) => String(x) === mySid)) return err("REFERRAL_ALREADY_USED", 409, { hint: "استخدمت كود الإحالة ده قبل كده." });
      if (mySid && rr.ownerStudentId && String(rr.ownerStudentId) === mySid) return err("REFERRAL_SELF", 409, { hint: "ماينفعش تستخدم إحالتك." });
      if (used.length >= Number(rr.limit || 50)) return err("REFERRAL_LIMIT", 409, { hint: "كود الإحالة وصل حده." });
      if (rr.courseId && refId && String(rr.courseId) !== String(refId)) return err("REFERRAL_WRONG_COURSE", 400, { hint: "كود الإحالة لكورس تاني." });
      const off = rr.kind === "percent"
        ? Math.round(amountPiastres * (Number(rr.value || 0) / 100))
        : toPiastres(Number(rr.value || 0));
      discount += Math.max(0, Math.min(off, amountPiastres));
      referralCode = String(b.referralCode).toUpperCase();
    }

    const payable = Math.max(0, amountPiastres - discount);

    const doc = await loadSettings();
    const cfg = providerConfig(doc);
    // الوضع الحقيقي مايعديش على mock أبدًا: لازم مزوّد حقيقي بمفاتيح كاملة
    if (cfg.mode === "live" && (doc.provider || "mock") === "mock") {
      return err("PROVIDER_NOT_CONFIGURED", 400, { hint: "الوضع live محتاج مزوّد حقيقي (Paymob) بمفاتيحه — الوضع التجريبي هو اللي بيستخدم mock." });
    }
    const provider = getProvider(doc.provider);
    if (!provider.isConfigured(cfg)) {
      return err("PROVIDER_NOT_CONFIGURED", 400, { hint: "مفاتيح المزوّد ناقصة — كمّلها من إعدادات الدفع." });
    }

    const intent: any = await (M.PaymentIntent as any).create({
      tenantId: u.tenantId, kind, refId, studentId,
      amountPiastres: payable, currency: "EGP",
      status: "pending", provider: provider.id,
      idempotencyKey: idem, description,
      couponCode, discountPiastres: discount,
      metadata: { ...(b.metadata || {}), ...(referralCode ? { referralCode } : {}), ...(kind === "plan" ? { cycle: planCycle, planSlug } : {}) },
    });

    try {
      const out = await provider.createIntent({
        tenantId: String(u.tenantId), kind,
        amount: { amount: toEgp(payable), currency: "EGP" },
        refId: refId ? String(refId) : null,
        studentId: studentId ? String(studentId) : null,
        idempotencyKey: idem, description,
        customer: { name: ctx.user!.name, email: (ctx.user as any).email },
        metadata: b.metadata || {},
      }, cfg);
      intent.providerRef = out.providerRef;
      intent.checkoutUrl = out.checkoutUrl || "";
      await intent.save();
      return ok({ intent, checkoutUrl: out.checkoutUrl || null, clientData: out.clientData || null }, 201);
    } catch (e: any) {
      intent.status = "failed";
      intent.metadata = { ...(intent.metadata || {}), error: String(e?.message || e) };
      await intent.save();
      return err("PROVIDER_ERROR", 502, { detail: String(e?.message || e) });
    }
  });
}

/** تنفيذ العملية بعد الدفع — نقطة واحدة لكل الأنواع */
async function fulfill(intent: any) {
  const kind = intent.kind;
  if (kind === "course" || kind === "course_monthly") {
    if (!intent.studentId || !intent.refId) return;
    const existing: any = await (M.Enrollment as any).findOne({ studentId: intent.studentId, courseId: intent.refId });
    if (existing) {
      existing.paid = true;
      existing.paidTotal = (existing.paidTotal || 0) + toEgp(intent.amountPiastres);
      if (kind === "course_monthly") existing.monthly = true;
      await existing.save();
    } else {
      await (M.Enrollment as any).create({
        tenantId: intent.tenantId, studentId: intent.studentId, courseId: intent.refId,
        paid: true, paidTotal: toEgp(intent.amountPiastres), monthly: kind === "course_monthly",
        enrolledAt: new Date(),
      });
    }
  } else if (kind === "plan") {
    const plan = String((intent.metadata || {}).planSlug || "free");
    const cycle = String((intent.metadata || {}).cycle || "monthly") === "yearly" ? "yearly" : "monthly";
    const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };
    const planDoc: any = await runAs(admin, () => (M.Plan as any).findOne({ slug: plan }).lean());
    const days = cycle === "yearly" ? 365 : Number(planDoc?.days || 30);
    // التجديد بيمد من آخر تاريخ لو لسه ساري، مش بيصفّره
    const cur: any = await runAs(admin, () => (M.Tenant as any).findById(intent.tenantId).lean());
    const base = cur?.subscriptionEndsAt && new Date(cur.subscriptionEndsAt).getTime() > Date.now()
      ? new Date(cur.subscriptionEndsAt).getTime()
      : Date.now();
    const ends = new Date(base + days * 864e5);
    await (M.Tenant as any).findByIdAndUpdate(intent.tenantId, {
      $set: { plan, status: "active", subscriptionEndsAt: ends, subscribedAt: new Date() },
    });
  } else if (kind === "installment") {
    // القسط بيتعلّم مدفوع هنا بس — بعد webhook موقّع، مش بمجرد ما الطالب يطلب
    const enr: any = intent.refId ? await runAs({ tenantId: intent.tenantId, userId: "system", role: "platform_admin" } as any,
      () => (M.Enrollment as any).findById(intent.refId)) : null;
    if (!enr) return;
    const n = Number((intent.metadata || {}).installmentN || 0);
    const parts: any[] = enr.installments || [];
    const part = parts.find((i: any) => Number(i.n) === n) || parts.find((i: any) => i.status === "due");
    if (part && part.status !== "paid") {
      part.status = "paid";
      part.paidAt = new Date();
      enr.paidTotal = Math.round(((enr.paidTotal || 0) + Number(part.amount || 0)) * 100) / 100;
      enr.paid = parts.every((i: any) => i.status === "paid");
      await runAs({ tenantId: intent.tenantId, userId: "system", role: "platform_admin" } as any, () => enr.save());
    }
  } else if (kind === "booking") {
    const bid = intent.refId || (intent.metadata || {}).bookingId;
    const booking: any = bid ? await runAs({ tenantId: intent.tenantId, userId: "system", role: "platform_admin" } as any,
      () => (M.Booking as any).findById(bid)) : null;
    if (booking && booking.status !== "paid") {
      booking.status = "paid";
      booking.paidAt = new Date();
      booking.intentId = intent._id;
      await runAs({ tenantId: intent.tenantId, userId: "system", role: "platform_admin" } as any, () => booking.save());
    }
  } else if (kind === "wallet_topup") {
    await (M.LedgerEntry as any).create({
      tenantId: intent.tenantId, type: "topup", amount: intent.amountPiastres,
      refKind: "intent", refId: intent._id, note: "شحن محفظة",
    });
  } else if (kind === "tool") {
    await (M.ToolPurchase as any).create({
      tenantId: intent.tenantId,
      toolId: String((intent.metadata || {}).toolId || ""), userId: (intent.metadata || {}).userId || null,
      price: toEgp(intent.amountPiastres), days: Number((intent.metadata || {}).days) || 30,
      status: "active", startsAt: new Date(), expiresAt: new Date(Date.now() + 30 * 864e5),
    });
  }
  await recordSale(String(intent.tenantId), intent._id, toEgp(intent.amountPiastres), intent.description || "دفعة");
  // فاتورة مسجلة لكل دفعة مدفوعة (مرجعها النية نفسها)
  try {
    const already = await (M.Invoice as any).findOne({ intentId: intent._id }).lean();
    if (!already) {
      await (M.Invoice as any).create({
        tenantId: intent.tenantId,
        studentId: intent.studentId || null,
        title: intent.description || "دفعة",
        amount: toEgp(intent.amountPiastres),
        status: "paid",
        intentId: intent._id,
        issuedAt: new Date(),
      });
    }
  } catch {}
  const refCode = (intent.metadata || {}).referralCode;
  if (refCode) {
    const rr: any = await runAs({ tenantId: intent.tenantId, userId: "system", role: "platform_admin" } as any,
      () => (M.Referral as any).findOne({ code: refCode }).lean());
    const sid = intent.studentId || null;
    if (rr && sid && !(rr.usedBy || []).some((x: any) => String(x) === String(sid))) {
      await runAs({ tenantId: intent.tenantId, userId: "system", role: "platform_admin" } as any,
        () => (M.Referral as any).updateOne({ _id: rr._id }, { $push: { usedBy: sid } }));
      if (rr.ownerStudentId && rr.kind === "credit") {
        await runAs({ tenantId: intent.tenantId, userId: "system", role: "platform_admin" } as any,
          () => (M.LedgerEntry as any).create({
            tenantId: intent.tenantId, type: "adjustment", amount: toPiastres(Number(rr.value || 0)),
            refKind: "referral", refId: rr._id, note: `رصيد إحالة ${refCode}`,
          }));
      }
    }
  }
  if (intent.couponCode) {
    await (M.Coupon as any).updateOne({ code: intent.couponCode, tenantId: intent.tenantId }, { $inc: { usedCount: 1 } });
  }
}

/** webhook: التحقق من التوقيع، ثم منع التكرار، وبعدها تغيير الحالة */
export async function paymentWebhook(ctx: Ctx, providerId: string) {
  const doc = await loadSettings();
  const cfg = providerConfig(doc);
  const provider = getProvider(providerId);
  const raw = (ctx as any).raw || JSON.stringify(ctx.body || {});
  const headers = ((ctx as any).headers || {}) as Record<string, string>;
  const res = await provider.verifyWebhook(headers, raw, cfg);

  const event = await (M.WebhookEvent as any).create({
    provider: provider.id, eventId: res.eventId || null, eventType: res.eventType || null,
    providerRef: res.providerRef || null, signatureOk: !!res.verified,
    handled: false, note: res.reason || "", raw: res.raw || ctx.body,
  });

  if (!res.verified) return err("SIGNATURE_INVALID", 401, { eventId: String(event._id) });

  // نفس الحدث مرتين؟ مايتعملش حاجة
  if (res.eventId) {
    const dup = await (M.WebhookEvent as any).findOne({ provider: provider.id, eventId: res.eventId, _id: { $ne: event._id }, handled: true }).lean();
    if (dup) {
      event.handled = true;
      event.note = "مكرر — اتجاهل";
      await event.save();
      return ok({ duplicated: true });
    }
  }

  const intent: any = res.providerRef
    ? await (M.PaymentIntent as any).findOne({ providerRef: res.providerRef }).lean()
    : null;
  if (!intent) {
    event.note = "مفيش نية دفع مطابقة";
    await event.save();
    return ok({ matched: false });
  }
  if (res.amount != null && Math.round(res.amount * 100) !== intent.amountPiastres) {
    event.note = "المبلغ مش مطابق";
    await event.save();
    return err("AMOUNT_MISMATCH", 400);
  }
  event.intentId = intent._id;

  const status = res.status || "pending";
  if (intent.status === "paid" && status === "paid") {
    event.handled = true; event.note = "مدفوع قبل كده — اتجاهل"; await event.save();
    return ok({ duplicated: true });
  }
  await (M.PaymentIntent as any).updateOne(
    { _id: intent._id },
    { $set: { status, ...(status === "paid" ? { paidAt: new Date() } : {}) } }
  );
  if (status === "paid") await fulfill({ ...intent, status });
  event.handled = true;
  await event.save();
  return ok({ matched: true, status });
}

/** صفحة الدفع التجريبية: بتحوّل الحالة عبر نفس مسار الـwebhook الموقّع */
export async function mockSettle(ctx: Ctx, providerRef: string) {
  const u = await asUser(ctx);
  if (!u) return err("UNAUTHENTICATED", 401);
  return runAs({ tenantId: null, userId: u.userId, role: "platform_admin" } as any, () => mockSettleInner(ctx, providerRef));
}

async function mockSettleInner(ctx: Ctx, providerRef: string) {
  const doc = await loadSettings();
  if ((doc.provider || "mock") !== "mock") return err("MOCK_DISABLED", 400);
  if ((doc.mode || "test") !== "test") return err("MOCK_ONLY_IN_TEST_MODE", 400);
  const intent: any = await (M.PaymentIntent as any).findOne({ providerRef }).lean();
  if (!intent) return err("INTENT_NOT_FOUND", 404);
  const status = ["paid", "failed", "canceled", "expired"].includes(String(ctx.body?.status)) ? ctx.body.status : "paid";
  const cfg = providerConfig(doc);
  const body = JSON.stringify({ providerRef, status, amount: toEgp(intent.amountPiastres), eventId: `mock_${providerRef}_${status}` });
  const signature = crypto.createHmac("sha256", cfg.hmacSecret || "mock-secret").update(body).digest("hex");
  const fakeCtx: any = { body: JSON.parse(body), raw: body, headers: { "x-mock-signature": signature } };
  const out = await paymentWebhook(fakeCtx, "mock");
  const payload = await out.json().catch(() => ({}));
  const after: any = await (M.PaymentIntent as any).findOne({ providerRef }).lean();
  return ok({
    intent: after,
    status: after?.status || payload?.status || null,
    duplicated: !!payload?.duplicated,
    webhook: payload,
  });
}

/** قراءة نية واحدة — لصاحبها أو للمدرس/السوبر أدمن */
export async function getIntent(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!isId(id)) return err("INTENT_NOT_FOUND", 404);
    const intent: any = await (M.PaymentIntent as any).findById(id).lean();
    if (!intent) return err("INTENT_NOT_FOUND", 404);
    const u = ctx.user!;
    let allowed = u.role === "teacher" || u.role === "platform_admin";
    if (!allowed && intent.studentId) {
      const me: any = await (M.User as any).findById(u.userId).lean();
      allowed = String(me?.studentId || "") === String(intent.studentId);
    }
    if (!allowed) return err("FORBIDDEN", 403);
    return ok({
      intent: {
        ...intent,
        amount: toEgp(intent.amountPiastres || 0),
        discount: toEgp(intent.discountPiastres || 0),
      },
    });
  });
}

export async function listIntents(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const rows: any[] = await (M.PaymentIntent as any).find({}).sort({ createdAt: -1 }).limit(100).lean();
    const refunds: any[] = await (M.Refund as any).find({}).lean();
    return ok({
      intents: rows.map((r) => ({
        ...r, amount: toEgp(r.amountPiastres || 0),
        discount: toEgp(r.discountPiastres || 0),
        refunded: refunds.filter((x) => String(x.intentId) === String(r._id)).reduce((n, x) => n + (x.amountPiastres || 0), 0) / 100,
        kindLabel: KIND_LABEL[r.kind] || r.kind,
      })),
    });
  });
}

export async function refundIntent(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    if (!isId(id)) return err("NOT_FOUND", 404);
    const intent: any = await (M.PaymentIntent as any).findById(id);
    if (!intent) return err("NOT_FOUND", 404);
    if (intent.status !== "paid") return err("NOT_REFUNDABLE", 400);
    const idem = String(ctx.body?.idempotencyKey || `refund_${id}`);
    const dup = await (M.Refund as any).findOne({ idempotencyKey: idem }).lean();
    if (dup) return ok({ refund: dup, reused: true });

    const doc = await loadSettings();
    const cfg = providerConfig(doc);
    const provider = getProvider(doc.provider);
    const amountPiastres = Number(ctx.body?.amountPiastres) > 0 ? Number(ctx.body.amountPiastres) : intent.amountPiastres;

    const refund = await (M.Refund as any).create({
      tenantId: intent.tenantId, intentId: intent._id, amountPiastres,
      reason: String(ctx.body?.reason || "مرتجع"), provider: provider.id,
      idempotencyKey: idem, status: "pending",
    });

    let out: any = null;
    try {
      out = await provider.refund({
        providerRef: intent.providerRef, amount: { amount: toEgp(amountPiastres), currency: "EGP" },
        reason: refund.reason, idempotencyKey: idem,
      }, cfg);
      refund.status = out.status === "failed" ? "failed" : "succeeded";
      refund.providerRef = out.providerRef;
      await refund.save();
    } catch (e: any) {
      refund.status = "failed";
      refund.note = String(e?.message || e);
      await refund.save();
      return err("REFUND_FAILED", 502, { detail: String(e?.message || e) });
    }

    if (refund.status === "succeeded") {
      intent.status = "refunded";
      intent.refundedPiastres = (intent.refundedPiastres || 0) + amountPiastres;
      await intent.save();
      // الفاتورة لازم تعكس الحقيقة: مسترجعة مش مدفوعة
      await (M.Invoice as any).updateOne(
        { intentId: intent._id },
        { $set: { status: "refunded", refundedAt: new Date(), refundedAmount: toEgp(amountPiastres) } }
      );
      // سحب الصلاحية
      if ((intent.kind === "course" || intent.kind === "course_monthly") && intent.studentId && intent.refId) {
        await (M.Enrollment as any).updateOne(
          { studentId: intent.studentId, courseId: intent.refId },
          { $set: { paid: false, paidTotal: 0, refundedAt: new Date() } }
        );
      }
      if (intent.kind === "wallet_topup") {
        await (M.LedgerEntry as any).create({
          tenantId: intent.tenantId, type: "refund", amount: -amountPiastres,
          refKind: "refund", refId: refund._id, note: "مرتجع شحن",
        });
      }
    }
    return ok({ refund });
  });
}
