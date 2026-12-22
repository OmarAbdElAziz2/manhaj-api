import { authAction, listCourses, createCourse, updateCourse, getCourse, archiveCourse, meOverview, treeOp, updateTenant, getTenant, listStudents, enroll, listInvoices, getLesson, getStudent, getMyProfile, updateMyProfile, fixPaidTotals, cleanupTestData, ok, err } from "@/lib/api-core";
import { behaviorPoints, awardBehaviorPoints } from "@/lib/api-behavior";
import { adminDeleteUser, adminArchiveUser } from "@/lib/admin-users";
import { createIntent, getIntent, listIntents, refundIntent, paymentWebhook, mockSettle, getPaymentSettings, updatePaymentSettings } from "@/lib/api-payments";
import { runIsolationTest } from "@/lib/selftest";
import { listContests, createContest, getContest, enterContest, submitContest, contestResults, publicContests, updateContest, deleteContest, publicLeaderboard } from "@/lib/contests";
import { gradeSheet, acceptAutoGrade, publicCourse, publicCourses, publicTeacher } from "@/lib/api-vision";
import { sessions, revokeSession, revokeAllSessions, lessonCheckpoints, setCheckpoints, answerCheckpoint } from "@/lib/api-session";
import { startAttempt, tabSwitch, submitTimed, bookings, createBooking, payBooking } from "@/lib/api-exams2";
import { certTemplates, issueCertificates, certificatesList, verifyCertificate, certificateDetail, certificatePdf, certificatesPdf, dedupeCertificates } from "@/lib/certificates";
import { teacherHome, adminHome, health } from "@/lib/home";
import { toolsCatalog, buyTool, adminToolPricing, adminToolPurchases, decksApi } from "@/lib/tools";
import { rescueDashboard, rescueScan, rescueRules, rescueCase } from "@/lib/rescue";
import { skillsApi, studentMastery, classMastery, myPrefs, lessonOfflinePackage } from "@/lib/mastery";
import { versionsApi, restoreVersion, impactedStudents, activityFeed } from "@/lib/memory";
import { parentProactiveReport, reportSettings } from "@/lib/parent-report";
import { adminStats, adminTeachers as adminTeachersV2, adminTeacherDetail, adminDeleteTenant, adminAllStudents, adminUpdateUser, adminExportTenant, adminImportTenant, adminExportStudent, adminImportStudent } from "@/lib/admin-manage";
import { studentsHub, createStudent, studentProfile, studentNotes, studentParent, bulkStudents, cohortsApi, attendanceApi, gradesApi, parentsHub } from "@/lib/students2";
import { groups, createGroup, addMembers, issueCertificate, certificates, schedule, addSlot, checkSlot, referrals, createReferral, redeemReferral } from "@/lib/api-teaching";
import { wallet, walletTopup, requestPayout, decidePayout, adminPayouts, platformMoney } from "@/lib/money";
import { indexCourse, ask, escalate, tutorQueue, tutorInsights, providerInfo, setUsageCap } from "@/lib/tutor";
import { assignments, createAssignment, submitAssignment, gradeSubmission, questions, addQuestion, examFromBank, coupons, createCoupon, updateCoupon, deleteCoupon, redeemCoupon, createInstallments, payInstallment } from "@/lib/api-extras";
import { listExams, createExam, publishExam, submitAttempt, watch, analytics, paymentIntent, confirmPayment, redeemVoucher, parentsAction, adminOverview, listPayments } from "@/lib/api-more";
import { builderOp } from "@/lib/api-builder";
import { meetings, createMeeting, updateMeeting, deleteMeeting, joinMeeting } from "@/lib/api-meetings";
import { myQuestions, answerQuestion, dismissQuestion } from "@/lib/api-qa";
import { adminStudents, adminTeachers, adminRevenue, adminTenantUpdate, adminUserUpdate } from "@/lib/api-admin";
import { listCodes, createCode, updateCode, deleteCode, redeemCode } from "@/lib/api-access";
import { getSite, updateSite, publishSite, unpublishSite } from "@/lib/site";
import { getSubscription, activatePlan, cancelPlan } from "@/lib/api-billing";
import { myFeatures, adminFeatureMatrix, adminSetFeature, adminPlans, adminPlanUpdate, adminAssignPlan, publicPlans, gate } from "@/lib/features";
import { teamHome, teamRoles, teamMembers, teamMe, gateTeam } from "@/lib/team";
import { sessionFromCookies } from "@/lib/auth";
import { parentInvite, parentDashboard, parentWeekly, parentNote } from "@/lib/api-parent";
import { directory, updateProvider } from "@/lib/api-directory";

export const runtime = "nodejs";

const ORIGINS = (process.env.CORS_ORIGINS || "").split(",").map((x) => x.trim()).filter(Boolean);
function cors(req: Request, res: Response) {
  const origin = req.headers.get("origin") || "";
  if (!origin) return res;
  const allowed = ORIGINS.length === 0 || ORIGINS.includes(origin);
  if (!allowed) return res;
  const h = new Headers(res.headers);
  h.set("Access-Control-Allow-Origin", origin);
  h.set("Vary", "Origin");
  h.set("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
  h.set("Access-Control-Allow-Headers", "content-type,authorization");
  h.set("Access-Control-Expose-Headers", "content-disposition,content-type");
  h.set("Access-Control-Allow-Credentials", "true");
  return new Response(res.body, { status: res.status, headers: h });
}
export const dynamic = "force-dynamic";


/** تجميع قراءات الصفحة في رد واحد: /bundle?p=students&p=cohorts */
const BUNDLE_ALLOWED = new Set([
  "home", "site", "meetings", "team", "team/members", "team/roles", "tools", "students", "courses",
  "cohorts", "attendance", "decks", "invoices", "exams", "assignments", "contests", "access-codes",
  "parents", "directory", "behavior-points", "features", "subscription", "tenant", "wallet", "profile",
  "certificates", "certificate-templates", "groups", "grades", "me/overview",
  "coupons", "parent-records", "questions", "tutor", "payouts", "refunds", "plans",
]);

async function bundleRead(req: Request, paths: string[]) {
  const url = new URL(req.url);
  const results = await Promise.all(paths.map(async (p) => {
    if (!BUNDLE_ALLOWED.has(p)) return [p, { ok: false, error: "BUNDLE_NOT_ALLOWED" }];
    const sub = new URL(url.toString());
    sub.pathname = `/api/v1/${p}`;
    const subReq = new Request(sub.toString(), { method: "GET", headers: req.headers });
    try {
      const res = await handle(subReq, "GET");
      const json = await res.json().catch(() => ({}));
      return [p, json];
    } catch (e: any) {
      return [p, { ok: false, error: "BUNDLE_FAILED" }];
    }
  }));
  return Response.json({ ok: true, parts: Object.fromEntries(results) });
}

async function handle(req: Request, method: string) {
  const url = new URL(req.url);
  const parts = url.pathname.replace(/^\/api\/v1\//, "").split("/").filter(Boolean);
  const ctx: any = { params: parts, query: url.searchParams, body: {} as any, method, headers: Object.fromEntries(req.headers.entries()), raw: "" };
  if (method !== "GET") {
    try {
      const text = await req.text();
      ctx.raw = text;
      ctx.body = text ? JSON.parse(text) : {};
    } catch { ctx.body = {}; }
  }
  const [a, b, c] = parts;

  try {
    if (a === "health") return await health(ctx);
    if (a === "bundle" && method === "GET") return await bundleRead(req, (url.searchParams.get("p") || "").split(",").map((x) => x.trim()).filter(Boolean));
    if (a === "plans" && !b && method === "GET") return await publicPlans(ctx);
    if (a === "auth") return await authAction(b, ctx);

    // بوابات الميزات: لو السوبر أدمن قفلها لمدرس، الـAPI بيرفض فعلًا
    const FEATURE_GUARDS: Record<string, string> = {
      meetings: "meetings", "access-codes": "access_codes", parents: "parents", team: "team",
      manage: "manage", coupons: "coupons", site: "site", contests: "contests",
      courses: "courses", students: "manage", exams: "exams", assignments: "assignments",
      tutor: "questions", invoices: "coupons", analytics: "analytics",
      certificates: "certificates", "certificate-templates": "certificates", groups: "manage", cohorts: "manage", attendance: "manage", grades: "manage", "parent-records": "parents",
    };
    if (a === "team" && b === "me" && !c) return await teamMe(ctx);
    if (a === "admin" && b === "user" && c && method === "DELETE") return await adminDeleteUser(ctx, c);
    if (a === "admin" && b === "user" && c && parts[3] === "archive" && method === "POST") return await adminArchiveUser(ctx, c);
    if (a === "behavior-points" && method === "GET") return await behaviorPoints(ctx);
    if (a === "behavior-points" && method === "POST") return await awardBehaviorPoints(ctx);

    // ===== الدفع =====
    if (a === "payments" && b === "webhook" && c) return await paymentWebhook(ctx, c);
    if (a === "payments" && b === "mock" && c && parts[3] === "settle") return await mockSettle(ctx, c);
    if (a === "payments" && b === "intent" && method === "POST") return await createIntent(ctx);
    if (a === "payments" && b === "intents" && c && method === "GET") return await getIntent(ctx, c);
    if (a === "payments" && b === "intents" && method === "GET") return await listIntents(ctx);
    if (a === "payments" && b && c === "refund" && method === "POST") return await refundIntent(ctx, b);
    if (a === "admin" && b === "payments" && c === "settings") {
      return method === "GET" ? await getPaymentSettings(ctx) : method === "PATCH" ? await updatePaymentSettings(ctx) : err("METHOD_NOT_ALLOWED", 405);
    }
    const guardId = FEATURE_GUARDS[a];
    const session = sessionFromCookies();
    if (guardId) {
      const blocked = session?.role === "team" ? await gateTeam(guardId) : await gate(guardId);
      if (blocked) return blocked;
    } else if (session?.role === "team" && !["auth", "features", "directory", "team"].includes(a)) {
      return Response.json({ ok: false, error: "TEAM_NO_PERM", hint: "دورك في الفريق مش مسموح له بالجزء ده من المنصة." }, { status: 403 });
    }

    if (a === "team" && b === "roles" && !c) return await teamRoles(ctx);
    if (a === "team" && b === "roles" && c) return await teamRoles(ctx, c);
    if (a === "team" && b === "members" && !c) return await teamMembers(ctx);
    if (a === "team" && b === "members" && c) return await teamMembers(ctx, c);
    if (a === "team" && !b) return await teamHome(ctx);
    if (a === "directory" && !b) return await directory(ctx);
    if (a === "provider" && method === "PATCH") return await updateProvider(ctx);
    if (a === "features" && !b) return await myFeatures(ctx);
    if (a === "certificate-templates" && !b) return await certTemplates(ctx);
    if (a === "certificate-templates" && b) return await certTemplates(ctx, b);
    if (a === "certificates" && b === "issue") return await issueCertificates(ctx);
    if (a === "certificates" && b === "pdf") return await certificatesPdf(ctx);
    if (a === "certificates" && b && c === "pdf") return await certificatePdf(ctx, b);
    if (a === "certificates" && !b) {
      if (method === "GET") return await certificatesList(ctx);
      if (method === "POST") return await issueCertificate(ctx);
      return err("METHOD_NOT_ALLOWED", 405);
    }
    if (a === "certificates" && b && !c) {
      if (method === "GET") return await certificateDetail(ctx, b);
      // الحذف مش مدعوم: الشهادة سجل مش بيتشال
      return err("METHOD_NOT_ALLOWED", 405, { hint: "الشهادات مش بتتحذف — ده سجل دائم للطالب." });
    }
    if (a === "certificates" && b && c) return err("NOT_FOUND", 404);
    if (a === "public" && b === "verify") return await verifyCertificate(ctx);
    if (a === "home" && !b) return await teacherHome(ctx);
    if (a === "admin" && b === "home") return await adminHome(ctx);
    if (a === "decks" && !b) return await decksApi(ctx);
    if (a === "decks" && b) return await decksApi(ctx, b);
    if (a === "parents" && b === "report") return await parentProactiveReport(ctx);
    if (a === "parents" && b === "report-settings") return await reportSettings(ctx);
    if (a === "memory" && b === "versions" && !c) return await versionsApi(ctx);
    if (a === "memory" && b === "versions" && c === "restore" && method === "POST") return await restoreVersion(ctx, parts[3]);
    if (a === "memory" && b === "versions" && c) return await versionsApi(ctx, c);
    if (a === "memory" && b === "impacted") return await impactedStudents(ctx);
    if (a === "memory" && b === "activity") return await activityFeed(ctx);
    if (a === "me" && b === "prefs") return await myPrefs(ctx);
    if (a === "lessons" && b && c === "offline") return await lessonOfflinePackage(ctx, b);
    if (a === "skills" && !b && method === "GET") return await skillsApi(ctx);
    if (a === "skills" && !b && (method === "POST" || method === "PUT")) return await skillsApi(ctx);
    if (a === "skills" && b && (method === "PATCH" || method === "DELETE")) return await skillsApi(ctx, b);
    if (a === "mastery" && b === "class") return await classMastery(ctx);
    if (a === "mastery" && b) return await studentMastery(ctx, b);
    if (a === "rescue" && !b && method === "GET") return await rescueDashboard(ctx);
    if (a === "rescue" && b === "scan" && method === "POST") return await rescueScan(ctx);
    if (a === "rescue" && b === "rules") return await rescueRules(ctx);
    if (a === "rescue" && b === "cases" && !c) return await rescueDashboard(ctx);
    if (a === "rescue" && b === "cases" && c) return await rescueCase(ctx, c);
    if (a === "tools" && !b) return await toolsCatalog(ctx);
    if (a === "tools" && b && c === "buy") return await buyTool(ctx, b);
    if (a === "admin" && b === "tool-pricing") return await adminToolPricing(ctx);
    if (a === "admin" && b === "tool-purchases" && !c) return await adminToolPurchases(ctx);
    if (a === "admin" && b === "tool-purchases" && c) return await adminToolPurchases(ctx, c);
    if (a === "admin" && b === "certificates" && c === "dedupe") return method === "POST" ? await dedupeCertificates(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "admin" && b === "stats") return await adminStats(ctx);
    if (a === "admin" && b === "teachers" && !c) return await adminTeachersV2(ctx);
    if (a === "admin" && b === "teachers" && c === "export") return await adminExportTenant(ctx, parts[3]);
    if (a === "admin" && b === "teachers" && parts[3] === "update") return await adminUpdateUser(ctx, "teacher", c);
    if (a === "admin" && b === "teachers" && c && method === "DELETE") return await adminDeleteTenant(ctx, c);
    if (a === "admin" && b === "teachers" && c) return await adminTeacherDetail(ctx, c);
    if (a === "admin" && b === "all-students" && !c) return await adminAllStudents(ctx);
    if (a === "admin" && b === "students" && c === "export") return await adminExportStudent(ctx, parts[3]);
    if (a === "admin" && b === "students" && parts[3] === "update") return await adminUpdateUser(ctx, "student", c);
    if (a === "admin" && b === "import" && c === "tenant") return await adminImportTenant(ctx);
    if (a === "admin" && b === "import" && c === "student") return await adminImportStudent(ctx);
    if (a === "admin" && b === "features") return method === "GET" ? await adminFeatureMatrix(ctx) : method === "PATCH" ? await adminSetFeature(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "admin" && b === "plans" && !c) return await adminPlans(ctx);
    if (a === "admin" && b === "plans" && c) return await adminPlanUpdate(ctx, c);
    if (a === "admin" && b === "plan" && c === "assign") return await adminAssignPlan(ctx);
    if (a === "subscription" && !b) return method === "GET" ? await getSubscription(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "subscription" && b === "activate") return await activatePlan(ctx);
    if (a === "subscription" && b === "cancel") return await cancelPlan(ctx);
    if (a === "site" && !b) return method === "GET" ? await getSite(ctx) : (method === "PATCH" || method === "PUT") ? await updateSite(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "site" && b === "publish") return await publishSite(ctx);
    if (a === "site" && b === "unpublish") return await unpublishSite(ctx);
    if (a === "tenant" && !b) return method === "GET" ? await getTenant(ctx) : method === "PATCH" ? await updateTenant(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "students" && !b) return method === "GET" ? await studentsHub(ctx) : method === "POST" ? await createStudent(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "students" && b === "bulk" && !c) return await bulkStudents(ctx);
    if (a === "students" && b && c === "notes") return await studentNotes(ctx, b);
    if (a === "students" && b && c === "parent") return await studentParent(ctx, b);
    if (a === "students" && b && c === "full") return await studentProfile(ctx, b);
    if (a === "cohorts" && !b) return await cohortsApi(ctx);
    if (a === "cohorts" && b) return await cohortsApi(ctx, b);
    if (a === "attendance" && !b) return await attendanceApi(ctx);
    if (a === "grades" && !b) return await gradesApi(ctx);
    if (a === "parent-records" && !b) return await parentsHub(ctx);
    if (a === "parent-records" && b) return await parentsHub(ctx, b);
    if (a === "courses" && !b) return method === "GET" ? await listCourses(ctx) : method === "POST" ? await createCourse(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "courses" && b && method === "PATCH") return await updateCourse(ctx, b);
    if (a === "courses" && b && method === "DELETE") return await archiveCourse(ctx, b);
    if (a === "courses" && b && c === "tree") return await treeOp(ctx, b);
    if (a === "courses" && b && c === "builder") return await builderOp(ctx, b);
    if (a === "courses" && b && c === "installments") return await createInstallments(ctx, b);
    if (a === "courses" && b && !c) return await getCourse(ctx, b);
    if (a === "courses" && b && c === "lessons") return err("METHOD_NOT_ALLOWED", 405, { hint: "الدروس بتتضاف من باني الكورسات: POST /courses/<id>/builder." });
    if (a === "courses" && b && c) return err("NOT_FOUND", 404);
    if (a === "exams" && !b) return method === "GET" ? await listExams(ctx) : method === "POST" ? await createExam(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "exams" && b && c === "publish") return await publishExam(ctx, b);
    if (a === "exams" && b && c === "attempts") return await submitAttempt(ctx, b);
    if (a === "watch") return await watch(ctx);
    if (a === "analytics" && b && c) return await analytics(ctx, b, c);
    if (a === "payments" && !b) return await listPayments(ctx);
    if (a === "payments" && b === "intent") return await paymentIntent(ctx);
    if (a === "payments" && b === "confirm") return await confirmPayment(ctx);
    if (a === "vouchers" && b === "redeem") return await redeemVoucher(ctx);
    if (a === "parents" && b === "invite") {
      if (method !== "GET" && method !== "POST") return err("METHOD_NOT_ALLOWED", 405);
      return await parentInvite(ctx);
    }
    if (a === "parents" && b === "dashboard") return await parentDashboard(ctx);
    if (a === "parents" && b === "weekly") return await parentWeekly(ctx);
    if (a === "parents" && b === "note") return await parentNote(ctx);
    if (a === "parents" && b) return await parentsAction(b, ctx);
    if (a === "selftest" && b === "isolation") return await runIsolationTest();
    if (a === "submissions" && b && c === "grade-image") return await gradeSheet(ctx, b);
    if (a === "submissions" && b && c === "accept-grade") return await acceptAutoGrade(ctx, b);
    if (a === "public" && b === "courses" && !c) return await publicCourses(ctx);
    if (a === "public" && b === "courses" && c) return await publicCourse(ctx, c);
    if (a === "sessions" && !b) return await sessions(ctx);
    if (a === "sessions" && b === "revoke-all") return await revokeAllSessions(ctx);
    if (a === "sessions" && b && c === "revoke") return await revokeSession(ctx, b);
    if (a === "lessons" && b && c === "checkpoints") return method === "GET" ? await lessonCheckpoints(ctx, b) : await setCheckpoints(ctx, b);
    if (a === "lessons" && b && c === "checkpoint-answer") return await answerCheckpoint(ctx, b);
    if (a === "exams" && b && c === "start") return await startAttempt(ctx, b);
    if (a === "exams" && b && c === "submit") return await submitTimed(ctx, b);
    if (a === "attempts" && b && c === "tab-switch") return await tabSwitch(ctx, b);
    if (a === "bookings" && !b) return method === "GET" ? await bookings(ctx) : method === "POST" ? await createBooking(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "bookings" && b && c === "pay") return await payBooking(ctx, b);
    if (a === "groups" && !b) return method === "GET" ? await groups(ctx) : method === "POST" ? await createGroup(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "groups" && b && c === "members") return await addMembers(ctx, b);
    if (a === "schedule" && !b) return method === "GET" ? await schedule(ctx) : method === "POST" ? await addSlot(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "schedule" && b === "check") return await checkSlot(ctx);
    if (a === "referrals" && !b) return method === "GET" ? await referrals(ctx) : method === "POST" ? await createReferral(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "referrals" && b === "redeem") return await redeemReferral(ctx);
    if (a === "wallet" && !b) return await wallet(ctx);
    if (a === "wallet" && b === "payout") return await requestPayout(ctx);
    if (a === "wallet" && b === "topup" && method === "POST") return await walletTopup(ctx);
    if (a === "payouts" && b && c === "decide") return await decidePayout(ctx, b);
    if (a === "admin" && b === "payouts") return await adminPayouts(ctx);
    if (a === "admin" && b === "money") return await platformMoney(ctx);
    if (a === "tutor" && b === "index") return await indexCourse(ctx, ctx.body.courseId);
    if (a === "tutor" && b === "ask") return await ask(ctx);
    if (a === "tutor" && b === "escalate") return await escalate(ctx, ctx.body.questionId);
    if (a === "tutor" && b === "queue") return await tutorQueue(ctx);
    if (a === "tutor" && b === "insights") return await tutorInsights(ctx);
    if (a === "tutor" && b === "providers") return await providerInfo(ctx);
    if (a === "tutor" && b === "cap") return await setUsageCap(ctx);
    if (a === "tutor" && b === "my") return await myQuestions(ctx);
    if (a === "tutor" && b === "answer") return await answerQuestion(ctx, ctx.body.questionId);
    if (a === "tutor" && b === "dismiss") return await dismissQuestion(ctx, ctx.body.questionId);
    if (a === "assignments" && !b) return method === "GET" ? await assignments(ctx) : method === "POST" ? await createAssignment(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "assignments" && b && c === "submissions") return await submitAssignment(ctx, b);
    if (a === "submissions" && b && c === "grade") return await gradeSubmission(ctx, b);
    if (a === "questions" && !b) return method === "GET" ? await questions(ctx) : method === "POST" ? await addQuestion(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "exams" && b && c === "from-bank") return await examFromBank(ctx, b);
    if (a === "coupons" && !b) return method === "GET" ? await coupons(ctx) : method === "POST" ? await createCoupon(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "coupons" && b && method === "PATCH") return await updateCoupon(ctx, b);
    if (a === "coupons" && b && method === "DELETE") return await deleteCoupon(ctx, b);
    if (a === "coupons" && b === "redeem") return await redeemCoupon(ctx);
    if (a === "contests" && !b) return method === "GET" ? await listContests(ctx) : method === "POST" ? await createContest(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "contests" && b && method === "PATCH") return await updateContest(ctx, b);
    if (a === "contests" && b && method === "DELETE") return await deleteContest(ctx, b);
    if (a === "public" && b === "leaderboard") return await publicLeaderboard(ctx);
    if (a === "contests" && b && c === "enter") return await enterContest(ctx, b);
    if (a === "contests" && b && c === "submit") return await submitContest(ctx, b);
    if (a === "contests" && b && c === "results") return await contestResults(ctx, b);
    if (a === "contests" && b) return await getContest(ctx, b);
    if (a === "public" && b === "contests") return await publicContests(ctx);
    if (a === "public" && b === "teacher") return await publicTeacher(ctx);
    if (a === "invoices" && !b) return method === "GET" ? await listInvoices(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "lessons" && b && !c) {
      // تعديل الدرس من باني الكورسات (POST /courses/:id/builder) — مش من هنا
      if (method === "GET") return await getLesson(ctx, b);
      return err("METHOD_NOT_ALLOWED", 405, { hint: "تعديل الدرس من باني الكورسات: POST /courses/:id/builder." });
    }
    if (a === "lessons" && b && c) return err("NOT_FOUND", 404);
    if (a === "students" && b && !c && method === "GET") return await getStudent(ctx, b);
    // أي مسار فرعي تاني تحت /students/ مش معروف: 404 بدل ما يرجّع بيانات الطالب
    if (a === "students" && b && c) return err("NOT_FOUND", 404);
    if (a === "profile") {
      if (method === "GET") return await getMyProfile(ctx);
      if (method === "PATCH" || method === "PUT") return await updateMyProfile(ctx);
      return err("METHOD_NOT_ALLOWED", 405);
    }
    if (a === "me" && b === "overview" && method === "GET") return await meOverview(ctx);
    if (a === "admin" && b === "fix-paidtotal") return method === "POST" ? await fixPaidTotals(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "admin" && b === "cleanup") return method === "POST" ? await cleanupTestData(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "enrollments" && !b) return method === "POST" ? await enroll(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "enrollments" && b && c === "pay-installment") return await payInstallment(ctx, b);
    if (a === "access-codes" && !b) return method === "GET" ? await listCodes(ctx) : method === "POST" ? await createCode(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "access-codes" && b && method === "PATCH") return await updateCode(ctx, b);
    if (a === "access-codes" && b && method === "DELETE") return await deleteCode(ctx, b);
    if (a === "access" && b === "redeem") return method === "POST" ? await redeemCode(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "meetings" && !b) return method === "GET" ? await meetings(ctx) : method === "POST" ? await createMeeting(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "meetings" && b && c === "join") return method === "POST" ? await joinMeeting(ctx, b) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "meetings" && b && method === "PATCH") return await updateMeeting(ctx, b);
    if (a === "meetings" && b && method === "DELETE") return await deleteMeeting(ctx, b);
    if (a === "admin" && b === "overview") return method === "GET" ? await adminOverview(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "admin" && b === "students") return method === "GET" ? await adminStudents(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "admin" && b === "teachers") return method === "GET" ? await adminTeachers(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "admin" && b === "revenue") return method === "GET" ? await adminRevenue(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "admin" && b === "tenant" && method === "PATCH") return await adminTenantUpdate(ctx);
    if (a === "admin" && b === "user" && method === "PATCH") return await adminUserUpdate(ctx);
    return err("NOT_FOUND", 404);
  } catch (e: any) {
    const msg = String(e?.message || e);
    console.error("[api-error]", req.method, req.url, msg, e?.stack?.split("\n")[1] || "");
    const code = msg.includes("TENANT") ? msg : "SERVER_ERROR";
    return err(code, msg.includes("TENANT") ? 403 : 500);
  }
}

export const GET = async (req: Request) => cors(req, await handle(req, "GET"));
export const POST = async (req: Request) => cors(req, await handle(req, "POST"));
export const PATCH = async (req: Request) => cors(req, await handle(req, "PATCH"));
export const PUT = async (req: Request) => cors(req, await handle(req, "PUT"));
export const DELETE = async (req: Request) => cors(req, await handle(req, "DELETE"));
export const OPTIONS = async (req: Request) => cors(req, new Response(null, { status: 204 }));
