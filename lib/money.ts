import { M } from "./models";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";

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

export async function platformMoney(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    const tenants = await M.Tenant.find({}).lean() as any[];
    const rows = [];
    for (const t of tenants) {
      const entries = await M.LedgerEntry.find({ tenantId: t._id }).lean() as any[];
      const gross = entries.filter((e) => e.type === "sale").reduce((n, e) => n + e.amount, 0);
      const comm = entries.filter((e) => e.type === "commission").reduce((n, e) => n + Math.abs(e.amount), 0);
      const bal = entries.reduce((n, e) => n + e.amount, 0);
      rows.push({ tenant: t.name, plan: t.plan, gross: toEgp(gross), commission: toEgp(comm), balance: toEgp(bal) });
    }
    return ok({
      tenants: rows,
      totals: {
        gross: toEgp(rows.reduce((n, r) => n + r.gross * 100, 0)),
        commission: toEgp(rows.reduce((n, r) => n + r.commission * 100, 0)),
        owed: toEgp(rows.reduce((n, r) => n + r.balance * 100, 0)),
      },
    });
  });
}
