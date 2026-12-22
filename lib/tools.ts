import { M } from "./models";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";
import { runAs } from "./tenant";
import { FEATURES, TOOL_META, TOOL_PACKS, TOOL_IDS, resolveFeatures } from "./features";
import { createIntent } from "./api-payments";

const ADMIN = { tenantId: null, userId: "system", role: "platform_admin" as const };
const asAdmin = <T>(fn: () => Promise<T>) => runAs(ADMIN, fn);
const oid = (s?: string) => (s && /^[a-f0-9]{24}$/i.test(s) ? s : null);

/** أسعار الأدوات (يحددها السوبر أدمن): سعر + مدة بالأيام (0 = للأبد) */
export async function loadToolPricing(): Promise<Record<string, { price: number; days: number }>> {
  const row: any = await asAdmin(() => (M.Setting as any).findOne({ key: "tool_pricing" }).lean());
  return (row?.value || {}) as any;
}

async function saveToolPricing(value: any) {
  await asAdmin(() => (M.Setting as any).updateOne({ key: "tool_pricing" }, { $set: { value } }, { upsert: true }));
}

/** الاشتراكات الفعّالة للأدوات عند مدرس */
async function activePurchases(tenantId: string, userId: string) {
  const rows: any[] = await asAdmin(() => (M.ToolPurchase as any).find({ tenantId, status: "active" }).lean()) as any[];
  const now = Date.now();
  const map: Record<string, { expiresAt: string | null; forever: boolean }> = {};
  for (const r of rows) {
    if (r.userId && String(r.userId) !== userId) continue;
    const expired = r.expiresAt && new Date(r.expiresAt).getTime() < now;
    if (expired) {
      await asAdmin(() => (M.ToolPurchase as any).updateOne({ _id: r._id }, { $set: { status: "expired" } }));
      continue;
    }
    map[r.toolId] = { expiresAt: r.expiresAt ? new Date(r.expiresAt).toISOString() : null, forever: !r.expiresAt };
  }
  return map;
}

/** كتالوج الأدوات للمدرس: حزمته + العامة، والمقفول بسعره */
export async function toolsCatalog(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "team")) return err("FORBIDDEN", 403);
    const tenant: any = await asAdmin(() => (M.Tenant as any).findById(ctx.user!.tenantId).lean());
    const resolved = await resolveFeatures(tenant);
    const pricing = await loadToolPricing();
    const bought = await activePurchases(String(ctx.user!.tenantId), String(ctx.user!.userId));
    const subjects: string[] = (tenant?.subjects || []).map((s: string) => String(s));
    const packs = TOOL_PACKS.map((p) => ({
      ...p,
      mine: p.id === "general" || p.subjects.some((s) => subjects.some((x) => x.includes(s) || s.includes(x))),
    }));
    const tools = TOOL_META.map((t) => {
      const enabledByPlan = !!resolved.enabled[t.id];
      const purchase = bought[t.id] || null;
      const price = pricing[t.id] || null;
      return {
        id: t.id, name: t.name, nameEn: t.nameEn || t.name, desc: t.desc, descEn: t.descEn || t.desc, pack: t.pack,
        enabled: enabledByPlan || !!purchase,
        source: purchase ? "purchase" : resolved.features.find((f) => f.id === t.id)?.source || "default",
        purchase,
        price: price?.price ?? 0,
        days: price?.days ?? 0,
        canBuy: !enabledByPlan && !purchase && !!price && price.price > 0,
      };
    });
    return ok({ packs, tools, plan: resolved.plan, planName: resolved.planName });
  });
}

/** شراء أداة منفردة (طلب بانتظار تأكيد السوبر أدمن) */
export async function buyTool(ctx: Ctx, toolId: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    if (!TOOL_IDS.includes(toolId)) return err("TOOL_NOT_FOUND", 404);
    const pricing = await loadToolPricing();
    const price = pricing[toolId];
    if (!price || !price.price) return err("TOOL_NOT_FOR_SALE", 400, { hint: "الأداة دي مش متاحة للشراء المنفرد — كلّم إدارة المنصة." });
    const tenant: any = await asAdmin(() => (M.Tenant as any).findById(ctx.user!.tenantId).lean());
    const resolved = await resolveFeatures(tenant);
    if (resolved.enabled[toolId]) return err("ALREADY_INCLUDED", 400, { hint: "الأداة دي موجودة في باقتك أصلاً." });
    // الشراء بقى بيمرّ على بوابة الدفع: نية دفع بنوع tool، والأداة بتفتح بعد تأكيد الدفع
    const key = String(ctx.body?.idempotencyKey || `tool:${toolId}:${ctx.user!.userId}:${Date.now()}`);
    const intentCtx: any = {
      ...ctx,
      body: {
        kind: "tool",
        amount: Number(price.price),
        refId: null,
        idempotencyKey: key,
        description: `شراء أداة — ${(TOOL_META as any[]).find((x) => x.id === toolId)?.name || toolId}`,
        metadata: { toolId, userId: ctx.user!.userId, days: price.days || 0 },
      },
    };
    const res = await createIntent(intentCtx);
    const payload: any = await res.json().catch(() => ({}));
    if (!payload?.ok) return res;
    return ok({
      intent: payload.intent,
      checkoutUrl: payload.checkoutUrl || null,
      hint: "افتح صفحة الدفع عشان تكمّل شراء الأداة.",
    }, 201);
  });
}

/** السوبر أدمن: قائمة الأسعار */
export async function adminToolPricing(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    const pricing = await loadToolPricing();
    if (ctx.method === "PATCH") {
      const toolId = String(ctx.body?.toolId || "");
      if (!TOOL_IDS.includes(toolId)) return err("TOOL_NOT_FOUND", 404);
      const price = Math.max(0, Number(ctx.body?.price || 0));
      const days = Math.max(0, Number(ctx.body?.days || 0));
      const next = { ...pricing };
      if (price <= 0) delete next[toolId];
      else next[toolId] = { price, days };
      await saveToolPricing(next);
      return ok({ pricing: next });
    }
    return ok({
      pricing,
      packs: TOOL_PACKS,
      tools: TOOL_META.map((t) => ({
        ...t,
        inPlans: FEATURES.find((f) => f.id === t.id)?.plans || [],
        price: pricing[t.id]?.price || 0,
        days: pricing[t.id]?.days || 0,
      })),
    });
  });
}

/** السوبر أدمن: طلبات شراء الأدوات وموافقتها */
export async function adminToolPurchases(ctx: Ctx, id?: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    if (id && ctx.method === "POST") {
      const pid = oid(id);
      const p: any = pid ? await asAdmin(() => (M.ToolPurchase as any).findById(pid)) : null;
      if (!p) return err("PURCHASE_NOT_FOUND", 404);
      const decision = String(ctx.body?.decision || "approve");
      if (decision === "reject") {
        p.status = "rejected"; p.decidedAt = new Date();
        await asAdmin(() => p.save());
        return ok({ purchase: { id: String(p._id), status: p.status } });
      }
      p.status = "active";
      p.startsAt = new Date();
      p.expiresAt = p.days > 0 ? new Date(Date.now() + p.days * 864e5) : null;
      p.decidedAt = new Date();
      await asAdmin(() => p.save());
      return ok({ purchase: { id: String(p._id), status: p.status, expiresAt: p.expiresAt } });
    }
    const rows: any[] = await asAdmin(() => (M.ToolPurchase as any).find({}).sort({ createdAt: -1 }).limit(200).lean()) as any[];
    const tenants: any[] = await asAdmin(() => (M.Tenant as any).find({}).lean()) as any[];
    const tById = new Map(tenants.map((t) => [String(t._id), t]));
    const now = Date.now();
    return ok({
      purchases: rows.map((r) => ({
        id: String(r._id), toolId: r.toolId,
        tool: TOOL_META.find((t) => t.id === r.toolId)?.name || r.toolId,
        academy: tById.get(String(r.tenantId))?.name || "—",
        tenantId: String(r.tenantId),
        price: r.price || 0, days: r.days || 0, status: r.status,
        expiresAt: r.expiresAt || null,
        expired: !!(r.expiresAt && new Date(r.expiresAt).getTime() < now),
        createdAt: r.createdAt || null,
      })),
    });
  });
}

/** بطاقات مراجعة: مجموعات (decks) بحفظ على السيرفر */
export async function decksApi(ctx: Ctx, id?: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin", "student")) return err("FORBIDDEN", 403);
    const tid = String(ctx.user!.tenantId);

    if (!id && ctx.method === "GET") {
      const rows: any[] = await asAdmin(() => (M.Deck as any).find({ tenantId: tid }).lean()) as any[];
      return ok({
        decks: rows.map((d) => ({
          id: String(d._id), name: d.name, note: d.note || "", courseId: d.courseId ? String(d.courseId) : null,
          cards: (d.cards || []).map((c: any) => ({ front: c.front, back: c.back, hint: c.hint || "" })),
          count: (d.cards || []).length, published: d.published !== false,
        })),
      });
    }
    if (!id && ctx.method === "POST") {
      const b = ctx.body || {};
      const d: any = await asAdmin(() => (M.Deck as any).create({
        tenantId: tid, name: String(b.name || "مجموعة بطاقات"), note: b.note ? String(b.note) : "",
        courseId: oid(String(b.courseId || "")) || undefined,
        cards: Array.isArray(b.cards) ? b.cards.map((c: any) => ({ front: String(c.front || ""), back: String(c.back || ""), hint: String(c.hint || "") })).filter((c: any) => c.front && c.back) : [],
      }));
      return ok({ deck: { id: String(d._id), name: d.name, count: (d.cards || []).length } }, 201);
    }
    const did = oid(id);
    const deck: any = did ? await asAdmin(() => (M.Deck as any).findById(did)) : null;
    if (!deck) return err("DECK_NOT_FOUND", 404);
    if (String(deck.tenantId) !== tid && ctx.user!.role !== "platform_admin") return err("DECK_NOT_FOUND", 404);
    if (ctx.method === "PATCH") {
      const b = ctx.body || {};
      if (b.name !== undefined) deck.name = String(b.name);
      if (b.note !== undefined) deck.note = String(b.note);
      if (b.published !== undefined) deck.published = !!b.published;
      if (b.courseId !== undefined) deck.courseId = oid(String(b.courseId)) || undefined;
      if (Array.isArray(b.cards)) {
        deck.cards = b.cards.map((c: any) => ({ front: String(c.front || ""), back: String(c.back || ""), hint: String(c.hint || "") })).filter((c: any) => c.front && c.back);
      }
      await asAdmin(() => deck.save());
      return ok({ updated: true, count: (deck.cards || []).length });
    }
    if (ctx.method === "DELETE") {
      await asAdmin(() => (M.Deck as any).deleteOne({ _id: did }));
      return ok({ deleted: true });
    }
    return err("METHOD_NOT_ALLOWED", 405);
  });
}
