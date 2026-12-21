import { authAction, listCourses, createCourse, getCourse, treeOp, updateTenant, getTenant, listStudents, enroll, listInvoices, getLesson, getStudent, getMyProfile, fixPaidTotals, cleanupTestData, ok, err } from "@/lib/api-core";
import { runIsolationTest } from "@/lib/selftest";
import { listContests, createContest, getContest, enterContest, submitContest, contestResults, publicContests } from "@/lib/contests";
import { gradeSheet, acceptAutoGrade, publicCourse, publicCourses, publicTeacher } from "@/lib/api-vision";
import { sessions, revokeSession, lessonCheckpoints, setCheckpoints, answerCheckpoint } from "@/lib/api-session";
import { startAttempt, tabSwitch, submitTimed, bookings, createBooking, payBooking } from "@/lib/api-exams2";
import { groups, createGroup, addMembers, issueCertificate, certificates, schedule, addSlot, checkSlot, referrals, createReferral, redeemReferral } from "@/lib/api-teaching";
import { wallet, requestPayout, decidePayout, adminPayouts, platformMoney } from "@/lib/money";
import { indexCourse, ask, escalate, tutorQueue, tutorInsights, providerInfo, setUsageCap } from "@/lib/tutor";
import { assignments, createAssignment, submitAssignment, gradeSubmission, questions, addQuestion, examFromBank, coupons, createCoupon, redeemCoupon, createInstallments, payInstallment } from "@/lib/api-extras";
import { listExams, createExam, publishExam, submitAttempt, watch, analytics, paymentIntent, confirmPayment, redeemVoucher, parentsAction, adminOverview } from "@/lib/api-more";
import { builderOp } from "@/lib/api-builder";
import { meetings, createMeeting, updateMeeting, deleteMeeting, joinMeeting } from "@/lib/api-meetings";
import { myQuestions, answerQuestion, dismissQuestion } from "@/lib/api-qa";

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
  h.set("Access-Control-Allow-Credentials", "true");
  return new Response(res.body, { status: res.status, headers: h });
}
export const dynamic = "force-dynamic";

async function handle(req: Request, method: string) {
  const url = new URL(req.url);
  const parts = url.pathname.replace(/^\/api\/v1\//, "").split("/").filter(Boolean);
  const ctx = { params: parts, query: url.searchParams, body: {} as any };
  if (method !== "GET") { try { ctx.body = await req.json(); } catch { ctx.body = {}; } }
  const [a, b, c] = parts;

  try {
    if (a === "auth") return await authAction(b, ctx);
    if (a === "tenant" && !b) return method === "GET" ? await getTenant(ctx) : method === "PATCH" ? await updateTenant(ctx) : err("METHOD_NOT_ALLOWED", 405);
    if (a === "students" && !b) return await listStudents(ctx);
    if (a === "courses" && !b) return method === "GET" ? await listCourses(ctx) : await createCourse(ctx);
    if (a === "courses" && b && c === "tree") return await treeOp(ctx, b);
    if (a === "courses" && b && c === "builder") return await builderOp(ctx, b);
    if (a === "courses" && b && c === "installments") return await createInstallments(ctx, b);
    if (a === "courses" && b) return await getCourse(ctx, b);
    if (a === "exams" && !b) return method === "GET" ? await listExams(ctx) : await createExam(ctx);
    if (a === "exams" && b && c === "publish") return await publishExam(ctx, b);
    if (a === "exams" && b && c === "attempts") return await submitAttempt(ctx, b);
    if (a === "watch") return await watch(ctx);
    if (a === "analytics" && b && c) return await analytics(ctx, b, c);
    if (a === "payments" && b === "intent") return await paymentIntent(ctx);
    if (a === "payments" && b === "confirm") return await confirmPayment(ctx);
    if (a === "vouchers" && b === "redeem") return await redeemVoucher(ctx);
    if (a === "parents" && b) return await parentsAction(b, ctx);
    if (a === "selftest" && b === "isolation") return await runIsolationTest();
    if (a === "submissions" && b && c === "grade-image") return await gradeSheet(ctx, b);
    if (a === "submissions" && b && c === "accept-grade") return await acceptAutoGrade(ctx, b);
    if (a === "public" && b === "courses" && !c) return await publicCourses(ctx);
    if (a === "public" && b === "courses" && c) return await publicCourse(ctx, c);
    if (a === "sessions" && !b) return await sessions(ctx);
    if (a === "sessions" && b && c === "revoke") return await revokeSession(ctx, b);
    if (a === "lessons" && b && c === "checkpoints") return method === "GET" ? await lessonCheckpoints(ctx, b) : await setCheckpoints(ctx, b);
    if (a === "lessons" && b && c === "checkpoint-answer") return await answerCheckpoint(ctx, b);
    if (a === "exams" && b && c === "start") return await startAttempt(ctx, b);
    if (a === "exams" && b && c === "submit") return await submitTimed(ctx, b);
    if (a === "attempts" && b && c === "tab-switch") return await tabSwitch(ctx, b);
    if (a === "bookings" && !b) return method === "GET" ? await bookings(ctx) : await createBooking(ctx);
    if (a === "bookings" && b && c === "pay") return await payBooking(ctx, b);
    if (a === "groups" && !b) return method === "GET" ? await groups(ctx) : await createGroup(ctx);
    if (a === "groups" && b && c === "members") return await addMembers(ctx, b);
    if (a === "certificates" && !b) return method === "GET" ? await certificates(ctx) : await issueCertificate(ctx);
    if (a === "schedule" && !b) return method === "GET" ? await schedule(ctx) : await addSlot(ctx);
    if (a === "schedule" && b === "check") return await checkSlot(ctx);
    if (a === "referrals" && !b) return method === "GET" ? await referrals(ctx) : await createReferral(ctx);
    if (a === "referrals" && b === "redeem") return await redeemReferral(ctx);
    if (a === "wallet" && !b) return await wallet(ctx);
    if (a === "wallet" && b === "payout") return await requestPayout(ctx);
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
    if (a === "assignments" && !b) return method === "GET" ? await assignments(ctx) : await createAssignment(ctx);
    if (a === "assignments" && b && c === "submissions") return await submitAssignment(ctx, b);
    if (a === "submissions" && b && c === "grade") return await gradeSubmission(ctx, b);
    if (a === "questions" && !b) return method === "GET" ? await questions(ctx) : await addQuestion(ctx);
    if (a === "exams" && b && c === "from-bank") return await examFromBank(ctx, b);
    if (a === "coupons" && !b) return method === "GET" ? await coupons(ctx) : await createCoupon(ctx);
    if (a === "coupons" && b === "redeem") return await redeemCoupon(ctx);
    if (a === "contests" && !b) return method === "GET" ? await listContests(ctx) : await createContest(ctx);
    if (a === "contests" && b && c === "enter") return await enterContest(ctx, b);
    if (a === "contests" && b && c === "submit") return await submitContest(ctx, b);
    if (a === "contests" && b && c === "results") return await contestResults(ctx, b);
    if (a === "contests" && b) return await getContest(ctx, b);
    if (a === "public" && b === "contests") return await publicContests(ctx);
    if (a === "public" && b === "teacher") return await publicTeacher(ctx);
    if (a === "invoices" && !b) return await listInvoices(ctx);
    if (a === "lessons" && b) return await getLesson(ctx, b);
    if (a === "students" && b) return await getStudent(ctx, b);
    if (a === "profile") return await getMyProfile(ctx);
    if (a === "admin" && b === "fix-paidtotal") return await fixPaidTotals(ctx);
    if (a === "admin" && b === "cleanup") return await cleanupTestData(ctx);
    if (a === "enrollments" && !b) return await enroll(ctx);
    if (a === "enrollments" && b && c === "pay-installment") return await payInstallment(ctx, b);
    if (a === "meetings" && !b) return method === "GET" ? await meetings(ctx) : await createMeeting(ctx);
    if (a === "meetings" && b && c === "join") return await joinMeeting(ctx, b);
    if (a === "meetings" && b && method === "PATCH") return await updateMeeting(ctx, b);
    if (a === "meetings" && b && method === "DELETE") return await deleteMeeting(ctx, b);
    if (a === "admin" && b === "overview") return await adminOverview(ctx);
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
export const DELETE = async (req: Request) => cors(req, await handle(req, "DELETE"));
export const OPTIONS = async (req: Request) => cors(req, new Response(null, { status: 204 }));
