import { createIntent } from "./api-payments";
import { M } from "./models";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";
import { runAs } from "./tenant";

/** كل الحسابات بالقرش (أعداد صحيحة) — مفيش كسور عشرية عائمة في الفلوس */
export const toPiastres = (egp: number) => Math.round(egp * 100);
export const toEgp = (p: number) => Math.round(p) / 100;

export const commissionRateFor = (plan: string) => (plan === "مركز" || plan === "centre" ? 0.02 : 0);

/** تسجيل بيعة: مبيعات + عمولة المنصة، والرصيد = مجموع الحركات */
export async function recordSale(tenantId: string, paymentId: any, amountEgp: number, note = "بيع كورس") {
  const tenant = await M.Tenant.findById(tenantId).lean() as any;
  const rate = commissionRateFor(tenant?.plan ?? "basic");
  const gross = toPiastres(amountEgp);
  const commission = Math.round(gross * rate);
  const net = gross - commission;
  await M.LedgerEntry.create({ tenantId, type: "sale", amount: net, refKind: "payment", refId: paymentId, note });
  if (commission > 0) {
    await M.LedgerEntry.create({ tenantId, type: "commission", amount: -commission, refKind: "payment", refId: paymentId, note: `عمولة المنصة ${(rate * 100).toFixed(0)}٪` });
  }
  return { gross, commission, net, rate };
}

export async function wallet(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    // سدّ أي فرق: أي دفعة مدفوعة في الأكاديمية دي من غير قيد بيع تتضاف قبل ما نحسب الرصيد
    const paidHere = await M.Payment.find({ status: "paid" }).lean() as any[];
    const salesHere = await M.LedgerEntry.find({ type: "sale" }).lean() as any[];
    const haveSale = new Set(salesHere.map((e) => String(e.refId)));
    for (const p of paidHere) {
      if (haveSale.has(String(p._id))) continue;
      await recordSale((p as any).tenantId, (p as any)._id, (p as any).amount || 0, "ترحيل دفعة قديمة للدفتر");
    }
    const entries = await M.LedgerEntry.find({}).sort({ at: -1 }).lean() as any[];
    const payouts = await M.Payout.find({}).sort({ requestedAt: -1 }).lean() as any[];
    const balance = entries.reduce((n, e) => n + (e.amount || 0), 0);
    const held = payouts.filter((p) => p.status === "requested" || p.status === "approved").reduce((n, p) => n + p.amount, 0);
    const sales = entries.filter((e) => e.type === "sale").reduce((n, e) => n + e.amount, 0);
    const commissions = entries.filter((e) => e.type === "commission").reduce((n, e) => n + e.amount, 0);
    return ok({
      balancePiastres: balance, availablePiastres: balance - held, heldPiastres: held,
      balance: toEgp(balance), available: toEgp(balance - held), held: toEgp(held),
      grossSales: toEgp(sales), commission: toEgp(commissions),
      entries: entries.slice(0, 50).map((e) => ({ ...e, amountEgp: toEgp(e.amount) })),
      payouts: payouts.map((p) => ({ ...p, amountEgp: toEgp(p.amount) })),
      transferConnected: false,
      note: "تحويل الأموال غير موصول. المطلوب للربط: حساب مقدم دفع + وجهة بنكية أو محفظة + تحقق هوية (KYC).",
      noteEn: "Money transfers are not connected. Connecting needs a payment-provider account, a bank or wallet destination, and identity verification (KYC).",
    });
  });
}

export async function requestPayout(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const entries = await M.LedgerEntry.find({}).lean() as any[];
    const payouts = await M.Payout.find({}).lean() as any[];
    const balance = entries.reduce((n, e) => n + (e.amount || 0), 0);
    const held = payouts.filter((p) => ["requested", "approved"].includes(p.status)).reduce((n, p) => n + p.amount, 0);
    const amount = toPiastres(Number(ctx.body.amount) || 0);
    if (amount <= 0) return err("INVALID_AMOUNT");
    if (amount > balance - held) return err("INSUFFICIENT_BALANCE", 409, { available: toEgp(balance - held) });
    const p = await M.Payout.create({ amount, status: "requested", note: ctx.body.note ?? "" });
    return ok({ payout: p, amountEgp: toEgp(amount), available: toEgp(balance - held - amount) }, 201);
  });
}

export async function decidePayout(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    const p = await M.Payout.findById(id);
    if (!p) return err("NOT_FOUND", 404);
    const status = String(ctx.body.status);
    if (!["approved", "paid", "rejected"].includes(status)) return err("INVALID_STATUS");
    if (p.status === "paid" || p.status === "rejected") return err("ALREADY_DECIDED", 409);
    p.status = status as any; p.decidedAt = new Date(); p.note = ctx.body.note ?? p.note;
    await p.save();
    if (status === "paid") {
      await M.LedgerEntry.create({ tenantId: (p as any).tenantId, type: "payout", amount: -p.amount, refKind: "payout", refId: p._id, note: "تحويل (غير موصول — تسجيل فقط)" });
    }
    return ok({ payout: p, transferConnected: false });
  });
}

export async function adminPayouts(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    const payouts = await M.Payout.find({}).sort({ requestedAt: -1 }).lean() as any[];
    const tenants = await M.Tenant.find({}).lean() as any[];
    return ok({ payouts: payouts.map((p) => ({ ...p, amountEgp: toEgp(p.amount), tenantName: tenants.find((t) => String(t._id) === String(p.tenantId))?.name })) });
  });
}

const ADMIN_CTX = { tenantId: null, userId: "system", role: "platform_admin" as const };
const asAdmin = <T>(fn: () => Promise<T> | T) => runAs(ADMIN_CTX, fn);

export type TenantMoney = {
  id: string; name: string; slug: string; plan: string;
  gross: number; commission: number; net: number; paidOut: number; owed: number; paidCount: number;
};

export type MoneySnapshot = {
  gross: number; commission: number; net: number; paidOut: number; owed: number;
  paidCount: number; pendingCount: number; pendingAmount: number;
  tenants: TenantMoney[];
};

/**
 * المصدر الوحيد لأرقام الفلوس على مستوى المنصة.
 * الإجمالي = مجموع المدفوعات المعلّمة «مدفوعة» (مش من الدفتر، عشان أي دفعة قديمة من غير قيد تتحسب).
 * العمولة = نسبة باقة كل أكاديمية × مدفوعاتها. المستحق = الصافي − التحويلات المنفذة.
 */
export async function moneySnapshot(): Promise<MoneySnapshot> {
  const [tenants, payments, payouts] = (await Promise.all([
    asAdmin(() => (M.Tenant as any).find({}).lean()),
    asAdmin(() => (M.Payment as any).find({}).lean()),
    asAdmin(() => (M.Payout as any).find({}).lean()),
  ])) as any[][];

  const paid = payments.filter((p) => p.status === "paid");
  const pending = payments.filter((p) => p.status === "pending");
  const rows: TenantMoney[] = tenants.map((t) => {
    const tid = String(t._id);
    const mine = paid.filter((p) => String(p.tenantId) === tid);
    const rate = commissionRateFor(t.plan ?? "free");
    const grossP = mine.reduce((n, p) => n + toPiastres(p.amount || 0), 0);
    const commP = mine.reduce((n, p) => n + Math.round(toPiastres(p.amount || 0) * rate), 0);
    const outP = payouts
      .filter((x) => String(x.tenantId) === tid && x.status === "paid")
      .reduce((n, x) => n + (x.amount || 0), 0);
    return {
      id: tid, name: t.name, slug: t.slug, plan: t.plan ?? "free",
      gross: toEgp(grossP), commission: toEgp(commP), net: toEgp(grossP - commP),
      paidOut: toEgp(outP), owed: toEgp(grossP - commP - outP), paidCount: mine.length,
    };
  });

  const sum = (k: keyof TenantMoney) => rows.reduce((n, r) => n + toPiastres(Number(r[k]) || 0), 0);
  return {
    gross: toEgp(sum("gross")), commission: toEgp(sum("commission")), net: toEgp(sum("net")),
    paidOut: toEgp(sum("paidOut")), owed: toEgp(sum("owed")),
    paidCount: paid.length,
    pendingCount: pending.length,
    pendingAmount: toEgp(pending.reduce((n, p) => n + toPiastres(p.amount || 0), 0)),
    tenants: rows,
  };
}

let reconciling: Promise<number> | null = null;

/** يسدّ فرق الدفتر: أي دفعة «مدفوعة» من غير قيد بيع تتضاف للدفتر، فمحفظة المدرس تطابق المستحق */
export function reconcileLedger(): Promise<number> {
  if (!reconciling) {
    reconciling = (async () => {
      const [payments, sales] = (await Promise.all([
        asAdmin(() => (M.Payment as any).find({ status: "paid" }).lean()),
        asAdmin(() => (M.LedgerEntry as any).find({ type: "sale" }).lean()),
      ])) as any[][];
      const have = new Set(sales.map((e) => String(e.refId)));
      let fixed = 0;
      for (const p of payments) {
        if (have.has(String(p._id))) continue;
        await asAdmin(() => recordSale(p.tenantId, p._id, p.amount || 0, "ترحيل دفعة قديمة للدفتر"));
        fixed += 1;
      }
      return fixed;
    })().finally(() => { reconciling = null; });
  }
  return reconciling;
}

export async function platformMoney(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    const fixed = await reconcileLedger();
    const s = await moneySnapshot();
    return ok({
      tenants: s.tenants.map((t) => ({
        tenant: t.name, slug: t.slug, plan: t.plan,
        gross: t.gross, commission: t.commission, net: t.net, balance: t.owed, paidOut: t.paidOut,
      })),
      totals: {
        gross: s.gross, commission: s.commission, net: s.net,
        paidOut: s.paidOut, owed: s.owed,
        paidCount: s.paidCount, pendingCount: s.pendingCount, pendingAmount: s.pendingAmount,
      },
      ledgerFixed: fixed,
      source: "مدفوعات معلّمة «مدفوعة» − عمولة الباقة − التحويلات المنفذة",
    });
  });
}

/** شحن المحفظة: نية دفع بنوع wallet_topup — الرصيد بيزيد بعد تأكيد الدفع */
export async function walletTopup(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const amount = Number(ctx.body?.amount || 0);
    if (!Number.isFinite(amount) || amount < 50) return err("AMOUNT_INVALID", 400, { hint: "أقل مبلغ للشحن ٥٠ جنيه." });
    const key = String(ctx.body?.idempotencyKey || `topup:${ctx.user!.userId}:${Date.now()}`);
    const intentCtx: any = { ...ctx, body: { kind: "wallet_topup", amount, idempotencyKey: key, description: "شحن المحفظة" } };
    const res = await createIntent(intentCtx);
    const payload: any = await res.json().catch(() => ({}));
    if (!payload?.ok) return res;
    return ok({ intent: payload.intent, checkoutUrl: payload.checkoutUrl || null }, 201);
  });
}
