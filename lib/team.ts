import { M } from "./models";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";
import { runAs } from "./tenant";
import { connect } from "./db";
import { sessionFromCookies } from "./auth";
import { hashPassword, verifyPassword } from "./auth";
import { FEATURES, resolveFeatures, featureOffResponse } from "./features";

/** أدوار افتراضية لكل مدرس — كل مدرس يقدر يعدّلها أو يضيف غيرها */
export const PRESET_ROLES = [
  { key: "manager", name: "مدير", perms: FEATURES.map((f) => f.id) },
  { key: "instructor", name: "مدرّس مساعد", perms: ["courses", "builder", "exams", "assignments", "questions", "meetings"] },
  { key: "assistant", name: "مساعد تدريس", perms: ["manage", "assignments", "questions"] },
  { key: "accountant", name: "محاسب", perms: ["coupons", "manage", "analytics"] },
  { key: "support", name: "دعم فني", perms: ["manage", "questions", "parents"] },
];

/** بذر الأدوار لمدرس أول مرة */
async function ensureRoles(tenantId: string) {
  const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };
  const count = await runAs(admin, () => (M.TeamRole as any).countDocuments({ tenantId }));
  if (count > 0) {
    // مزامنة الأدوار الافتراضية مع التعريف الحالي (بدون لمس الأدوار اللي المدرس عملها)
    for (const r of PRESET_ROLES) {
      await runAs({ tenantId, userId: "system", role: "platform_admin" }, () =>
        (M.TeamRole as any).updateOne({ tenantId, key: r.key, isPreset: true }, { $set: { perms: r.perms, name: r.name } }));
    }
    return;
  }
  for (const r of PRESET_ROLES) {
    await runAs({ tenantId, userId: "system", role: "platform_admin" }, () => M.TeamRole.create({ tenantId, key: r.key, name: r.name, perms: r.perms, isPreset: true }));
  }
}

/** صلاحيات عضو الفريق الفعلية = (صلاحيات دوره) ∩ (ميزات المدرس المفعّلة) */
export async function effectivePerms(memberId: string, tenantId: string): Promise<{ perms: string[]; roleName: string; blocked: string[] }> {
  const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };
  const member: any = await runAs(admin, () => (M.TeamMember as any).findById(memberId).lean());
  const role: any = member?.roleId ? await runAs(admin, () => (M.TeamRole as any).findById(member.roleId).lean()) : null;
  const tenant: any = await runAs(admin, () => (M.Tenant as any).findById(tenantId).lean());
  const features = await resolveFeatures(tenant);
  const rolePerms: string[] = role?.perms || [];
  const perms = rolePerms.filter((p) => features.enabled[p]);
  const blocked = rolePerms.filter((p) => !features.enabled[p]);
  return { perms, roleName: role?.name || "—", blocked };
}

/** بوابة جلسة الفريق: بترفض لو العضو مش عنده الصلاحية */
export async function gateTeam(featureId: string): Promise<Response | null> {
  try {
    const s = sessionFromCookies();
    if (!s || s.role !== "team" || !s.tid) return null;
    await connect();
    const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };
    const user: any = await runAs(admin, () => (M.User as any).findById(s.uid).lean());
    if (!user?.teamMemberId) return Response.json({ ok: false, error: "TEAM_MEMBER_MISSING" }, { status: 403 });
    const { perms } = await effectivePerms(String(user.teamMemberId), String(s.tid));
    if (perms.includes(featureId)) return null;
    const f = FEATURES.find((x) => x.id === featureId);
    return Response.json({
      ok: false, error: "TEAM_NO_PERM", feature: featureId,
      hint: `دورك في الفريق مش مسموح له بـ«${f?.name || featureId}». كلّم صاحب الأكاديمية.`,
    }, { status: 403 });
  } catch {
    return null;
  }
}

/* ============================ API: المدرس ============================ */

export async function teamHome(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const tenantId = String(ctx.user!.tenantId);
    await ensureRoles(tenantId);
    const tenant: any = await M.Tenant.findById(tenantId).lean();
    const features = await resolveFeatures(tenant);
    const roles: any[] = await M.TeamRole.find({}).lean() as any[];
    const members: any[] = await M.TeamMember.find({}).lean() as any[];
    return ok({
      plan: features.plan, planName: features.planName,
      teamEnabled: !!features.enabled.team,
      available: features.features.filter((f) => f.enabled).map((f) => ({ id: f.id, name: FEATURES.find((x) => x.id === f.id)?.name || f.id, group: FEATURES.find((x) => x.id === f.id)?.group || "" })),
      roles: roles.map((r) => ({ id: String(r._id), name: r.name, key: r.key, perms: r.perms || [], isPreset: !!r.isPreset, usable: (r.perms || []).filter((p: string) => features.enabled[p]) })),
      members: members.map((m) => ({ id: String(m._id), name: m.name, email: m.email, phone: m.phone, roleId: m.roleId ? String(m.roleId) : null, active: m.active !== false, lastSeenAt: m.lastSeenAt || null })),
    });
  });
}

const oid = (s?: string) => (s && /^[a-f0-9]{24}$/i.test(s) ? s : null);

export async function teamRoles(ctx: Ctx, id?: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const tenantId = String(ctx.user!.tenantId);
    await ensureRoles(tenantId);
    const tenant: any = await M.Tenant.findById(tenantId).lean();
    const features = await resolveFeatures(tenant);

    if (!id && ctx.method === "POST") {
      const name = String(ctx.body.name || "").trim();
      if (!name) return err("NAME_REQUIRED", 400);
      const wanted: string[] = Array.isArray(ctx.body.perms) ? ctx.body.perms.map(String) : [];
      const notAllowed = wanted.filter((p) => !features.enabled[p]);
      if (notAllowed.length) return err("PERM_NOT_IN_PLAN", 403, { perms: notAllowed, hint: "مش ممكن تدّي عضو صلاحية إنت نفسك مش مالكها." });
      const role = await M.TeamRole.create({ tenantId, name, perms: wanted, isPreset: false });
      return ok({ role }, 201);
    }
    if (id && (ctx.method === "PATCH" || ctx.method === "DELETE")) {
      const role: any = oid(id) ? await M.TeamRole.findById(oid(id)) : null;
      if (!role) return err("ROLE_NOT_FOUND", 404);
      if (ctx.method === "DELETE") {
        const used = await M.TeamMember.countDocuments({ roleId: role._id });
        if (used > 0) return err("ROLE_IN_USE", 409, { members: used });
        await M.TeamRole.deleteOne({ _id: role._id });
        return ok({ deleted: true });
      }
      if (ctx.body.name !== undefined) role.name = String(ctx.body.name);
      if (Array.isArray(ctx.body.perms)) {
        const wanted = ctx.body.perms.map(String);
        const notAllowed = wanted.filter((p) => !features.enabled[p]);
        if (notAllowed.length) return err("PERM_NOT_IN_PLAN", 403, { perms: notAllowed });
        role.perms = wanted;
      }
      await role.save();
      return ok({ role });
    }
    return err("METHOD_NOT_ALLOWED", 405);
  });
}

export async function teamMembers(ctx: Ctx, id?: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const tenantId = String(ctx.user!.tenantId);
    const tenant: any = await M.Tenant.findById(tenantId).lean();
    const features = await resolveFeatures(tenant);
    if (!features.enabled.team) return featureOffResponse("team", tenant?.plan);
    // الباقة التجريبية بتجرب فريق العمل بحد أقصى ٣ أعضاء
    const teamCap = tenant?.plan === "trial" ? 3 : 25;

    if (!id && ctx.method === "POST") {
      const b = ctx.body || {};
      const email = String(b.email || "").trim().toLowerCase();
      if (!email || !String(b.password || "").length || String(b.password).length < 6) return err("INVALID_INPUT", 400, { hint: "إيميل وباسورد ٦ حروف على الأقل." });
      if (!/^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(email)) return err("EMAIL_INVALID", 400, { hint: "الإيميل مش صحيح." });
      const count = await M.TeamMember.countDocuments({});
      if (count >= teamCap) return err("TEAM_LIMIT", 409, { hint: `الحد الأقصى ${teamCap} أعضاء في باقتك الحالية.` });
      const role: any = oid(b.roleId) ? await M.TeamRole.findById(oid(b.roleId)) : null;
      if (!role) return err("ROLE_NOT_FOUND", 404);
      const dupe = await M.User.findOne({ email }).lean();
      if (dupe) return err("EMAIL_TAKEN", 409);
      const member = await M.TeamMember.create({ tenantId, name: String(b.name || email), email, phone: b.phone ? String(b.phone) : undefined, passwordHash: hashPassword(String(b.password)), roleId: role._id, active: true });
      const user = await M.User.create({ tenantId, role: "team", name: member.name, email, phone: member.phone, passwordHash: member.passwordHash, teamMemberId: member._id });
      return ok({ member: { id: String(member._id), name: member.name, email: member.email, roleId: String(role._id), active: true }, userId: String(user._id) }, 201);
    }
    if (id && ctx.method === "PATCH") {
      const member: any = oid(id) ? await M.TeamMember.findById(oid(id)) : null;
      if (!member) return err("MEMBER_NOT_FOUND", 404);
      if (ctx.body.name !== undefined) member.name = String(ctx.body.name);
      if (ctx.body.roleId) {
        const role: any = oid(ctx.body.roleId) ? await M.TeamRole.findById(oid(ctx.body.roleId)) : null;
        if (!role) return err("ROLE_NOT_FOUND", 404);
        member.roleId = role._id;
      }
      if (ctx.body.active !== undefined) member.active = !!ctx.body.active;
      if (ctx.body.password) member.passwordHash = hashPassword(String(ctx.body.password));
      await member.save();
      await M.User.updateOne({ teamMemberId: member._id }, { $set: { name: member.name, active: member.active !== false, ...(ctx.body.password ? { passwordHash: member.passwordHash } : {}) } });
      return ok({ member: { id: String(member._id), name: member.name, roleId: String(member.roleId), active: member.active !== false } });
    }
    if (id && ctx.method === "DELETE") {
      const member: any = oid(id) ? await M.TeamMember.findById(oid(id)) : null;
      if (!member) return err("MEMBER_NOT_FOUND", 404);
      await M.User.deleteMany({ teamMemberId: member._id });
      await M.TeamMember.deleteOne({ _id: member._id });
      return ok({ deleted: true });
    }
    return err("METHOD_NOT_ALLOWED", 405);
  });
}

/** العضو نفسه: يشوف دوره وصلاحياته وليه حاجة مقفولة */
export async function teamMe(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (ctx.user!.role !== "team") return err("NOT_A_TEAM_MEMBER", 400);
    const admin = { tenantId: null, userId: "system", role: "platform_admin" as const };
    const user: any = await runAs(admin, () => (M.User as any).findById(ctx.user!.userId).lean());
    const member: any = user?.teamMemberId ? await runAs(admin, () => (M.TeamMember as any).findById(user.teamMemberId).lean()) : null;
    if (!member) return err("TEAM_MEMBER_MISSING", 404);
    const tenant: any = await M.Tenant.findById(ctx.user!.tenantId).lean();
    const eff = await effectivePerms(String(member._id), String(ctx.user!.tenantId));
    return ok({
      member: { id: String(member._id), name: member.name, email: member.email },
      academy: { name: tenant?.name, slug: tenant?.slug },
      role: { name: eff.roleName },
      perms: eff.perms.map((p) => ({ id: p, name: FEATURES.find((f) => f.id === p)?.name || p })),
      blocked: eff.blocked.map((p) => ({ id: p, name: FEATURES.find((f) => f.id === p)?.name || p })),
    });
  });
}
