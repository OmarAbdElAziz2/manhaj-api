import type { Ctx } from "./api-core";
import { ok, err } from "./api-core";
import { M } from "./models";
import { listCourses, getTenant, listStudents } from "./api-core";
import { listExams, listPayments } from "./api-more";
import { listContests } from "./contests";
import { tutorInsights } from "./tutor";
import { meetings } from "./api-meetings";
import { assignments } from "./api-extras";
import { adminTeachers, adminStudents, adminRevenue } from "./api-admin";
import { platformMoney, adminPayouts, wallet } from "./money";
import { adminStats } from "./admin-manage";

/**
 * بنشغّل نفس الهاندلر اللي الصفحة بتستخدمه وبنقرا ناتجه — فالشكل مطابق ١٠٠٪،
 * بس الطلبات كلها بتحصل جوه request واحد بدل ٥–١٠ رحلات شبكة.
 */
async function grab(fn: (c: Ctx) => Promise<Response>, ctx: Ctx): Promise<any | null> {
  try {
    const res = await fn(ctx);
    if (!res || res.status >= 400) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/** كل بيانات لوحة المدرس في طلب واحد */
export async function teacherHome(ctx: Ctx) {
  const [courses, students, walletData, exams, tenant, payments, contests, insights, meetingsData, assignmentsData] =
    await Promise.all([
      grab(listCourses, ctx), grab(listStudents, ctx), grab(wallet, ctx), grab(listExams, ctx), grab(getTenant, ctx),
      grab(listPayments, ctx), grab(listContests, ctx), grab(tutorInsights, ctx), grab(meetings, ctx), grab(assignments, ctx),
    ]);
  if (!courses && !students && !tenant) return err("UNAUTHENTICATED", 401);
  return ok({
    courses: courses?.courses || [],
    students: students?.students || [],
    wallet: walletData || {},
    exams: exams?.exams || [],
    tenant: tenant?.tenant || null,
    invoices: payments?.payments || [],
    contests: contests?.contests || [],
    insights: insights || null,
    meetings: meetingsData?.meetings || [],
    assignments: assignmentsData || null,
  });
}

/** كل بيانات لوحة السوبر أدمن في طلب واحد */
export async function adminHome(ctx: Ctx) {
  const [teachers, students, revenue, money, payouts, stats] = await Promise.all([
    grab(adminTeachers, ctx), grab(adminStudents, ctx), grab(adminRevenue, ctx),
    grab(platformMoney, ctx), grab(adminPayouts, ctx), grab(adminStats, ctx),
  ]);
  if (!teachers && !students && !revenue) return err("UNAUTHENTICATED", 401);
  return ok({
    teachers: teachers || null,
    students: students || null,
    revenue: revenue || null,
    money: money || null,
    payouts: payouts || null,
    stats: stats?.totals ? stats : null,
    tenants: (stats as any)?.tenants || [],
  });
}

/** نقطة صحية خفيفة — بتصحّي الـfunction وتأكد اتصال الداتابيز */
export async function health(ctx: Ctx) {
  const started = Date.now();
  let db = false;
  try {
    const { connect, dbStats } = await import("./db");
    const tConnect = Date.now();
    await connect();
    const connectMs = Date.now() - tConnect;
    const tQuery = Date.now();
    await (M.Tenant as any).findOne({}).select("_id").lean();
    var queryMs = Date.now() - tQuery;
    var stats = dbStats();
    db = true;
  } catch {}
  return ok({ ok: true, db, ms: Date.now() - started, connectMs: (typeof connectMs !== "undefined" ? connectMs : null), queryMs: (typeof queryMs !== "undefined" ? queryMs : null), dbStats: (typeof stats !== "undefined" ? stats : null), at: new Date().toISOString() });
}
