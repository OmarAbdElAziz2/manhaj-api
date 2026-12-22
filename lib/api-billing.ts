import { M } from "./models";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";

/** الاسم الإنجليزي للباقة — للواجهة في الوضع الإنجليزي */
export const PLAN_NAME_EN: Record<string, string> = {
  trial: "Trial", free: "Free plan", basic: "Basic plan", pro: "Pro plan", enterprise: "Enterprise plan",
};

/** الباقات: مجانية بالكامل، بدون كارت. الباقة المفعّلة شرط النشر. */
export const PLANS = [
  {
    id: "free",
    name: "الباقة المجانية",
    price: 0,
    currency: "EGP",
    days: 30,
    tagline: "كورس واحد و٥٠ طالب — بدون كارت",
    features: [
      "موقع كامل بتاعك على لينك خاص",
      "كورس واحد و٥٠ طالب",
      "باني الكورسات وكل أنواع الدروس",
      "امتحانات وواجبات وأسئلة الطلبة",
      "بوابة ولي الأمر وكود دخول للطلبة",
      "إدارة الطلاب",
    ],
  },
] as const;

const DAY = 864e5;

export type SubState = {
  plan: string;
  planName: string;
  planNameEn: string;
  status: "trial" | "active" | "expired" | "archived";
  subscribedAt?: string | null;
  endsAt?: string | null;
  daysLeft?: number | null;
  warn: boolean;
  archiveInDays?: number | null;
  canPublish: boolean;
  plans: any[];
};

export function subStateOf(tenant: any): SubState {
  const plan = String(tenant?.plan || "trial");
  const ends = tenant?.subscriptionEndsAt ? new Date(tenant.subscriptionEndsAt).getTime() : null;
  const now = Date.now();
  const daysLeft = ends ? Math.ceil((ends - now) / DAY) : null;
  let status: SubState["status"] = "trial";
  if (tenant?.status === "archived") status = "archived";
  else if (plan !== "trial" && ends && ends > now) status = "active";
  else if (plan !== "trial" && ends && ends <= now) status = "expired";
  else if (plan !== "trial") status = "active";
  const canPublish = status === "active" && (ends === null || ends > now);
  const archiveInDays = tenant?.archiveAt
    ? Math.max(0, Math.ceil((new Date(tenant.archiveAt).getTime() - now) / DAY))
    : status === "expired" && ends ? 10 : null;
  return {
    plan,
    planName: plan === "trial" ? "تجربة" : (PLANS.find((p) => p.id === plan)?.name ?? plan),
    planNameEn: plan === "trial" ? "Trial" : PLAN_NAME_EN[plan] || plan,
    status,
    subscribedAt: tenant?.subscribedAt ?? null,
    endsAt: tenant?.subscriptionEndsAt ?? null,
    daysLeft,
    warn: status === "active" && daysLeft !== null && daysLeft <= 10,
    archiveInDays,
    canPublish,
    plans: PLANS.map((p) => ({ ...p })),
  };
}

export async function getSubscription(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const t: any = await M.Tenant.findById(ctx.user!.tenantId).lean();
    if (!t) return err("TENANT_NOT_FOUND", 404);
    return ok({ subscription: subStateOf(t), limits: t.limits, tenantName: t.name });
  });
}

export async function activatePlan(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const raw = (ctx.body || {}).plan;
    if (raw === undefined || raw === null || String(raw).trim() === "") {
      return err("PLAN_REQUIRED", 400, { hint: "حدد الباقة المطلوبة — مفيش تفعيل من غير باقة." });
    }
    const planId = String(raw).trim();
    const plan = PLANS.find((p) => p.id === planId);
    if (!plan) return err("PLAN_NOT_FOUND", 400, { hint: "الباقة غير معروفة — راجع صفحة الباقات." });
    const t: any = await M.Tenant.findById(ctx.user!.tenantId);
    if (!t) return err("TENANT_NOT_FOUND", 404);
    // مفيش تنزيل باقة إلا بطلب صريح
    const current = String(t.plan || "trial");
    if (plan.id === "free" && current !== "free" && current !== "trial" && ctx.body?.downgrade !== true) {
      return err("PLAN_DOWNGRADE_NOT_EXPLICIT", 400, { hint: `أكاديميتك على باقة ${current}. التنزيل لازم يكون بطلب صريح (downgrade:true).` });
    }
    const base = t.subscriptionEndsAt && new Date(t.subscriptionEndsAt).getTime() > Date.now()
      ? new Date(t.subscriptionEndsAt).getTime()
      : Date.now();
    t.plan = plan.id;
    t.lastPlan = plan.id;
    t.subscribedAt = t.subscribedAt ?? new Date();
    t.subscriptionEndsAt = new Date(base + plan.days * DAY);
    t.archiveAt = null;
    if (t.status === "archived" || t.status === "suspended") t.status = "active";
    t.markModified("site");
    await t.save();
    return ok({ subscription: subStateOf(t) });
  });
}

/** إلغاء الباقة: بيوصل لآخر المدة، وبعدها الموقع أوفلاين مع الاحتفاظ بالبيانات */
export async function cancelPlan(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const t: any = await M.Tenant.findById(ctx.user!.tenantId);
    if (!t) return err("TENANT_NOT_FOUND", 404);
    t.subscriptionEndsAt = new Date();
    t.archiveAt = new Date(Date.now() + 10 * DAY);
    await t.save();
    return ok({ subscription: subStateOf(t) });
  });
}
