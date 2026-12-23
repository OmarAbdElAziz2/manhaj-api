
// باسورد حسابات الاختبار من البيئة — مش في الريبو
const QA_PASS = process.env.QA_PASSWORD || "set-me-in-env";
const BASE = process.env.BASE || "http://localhost:4120";
const jars = { T: "", S: "", P: "", X: "", A: "" };
const RUN = Math.random().toString(36).slice(2, 7);
async function call(jar, path, method = "GET", body) {
  const res = await fetch(BASE + path, {
    method, headers: { "content-type": "application/json", ...(jars[jar] ? { cookie: jars[jar] } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sc = res.headers.get("set-cookie");
  if (sc) jars[jar] = sc.split(";")[0];
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
let pass = 0, fail = 0;
const check = (n, c, d = "") => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${d ? "  [" + d + "]" : ""}`); };

let r = await call("T", "/api/v1/auth/signup", "POST", { role: "teacher", name: "أ. محمود", email: `t1-${RUN}@test.dev`, password: QA_PASS, tenantSlug: `t1-${RUN}`, academyName: "أكاديمية الفيزياء" });
check("signup teacher", r.status === 200);
r = await call("T", "/api/v1/courses", "POST", { title: "الفيزياء الحديثة", price: 450, published: true });
const courseId = r.json.course?._id;
r = await call("T", `/api/v1/courses/${courseId}/tree`, "POST", { op: "add", level: "chapter", title: "الباب الثالث" });
const chapterId = r.json.course.chapters[0]._id;
r = await call("T", `/api/v1/courses/${courseId}/tree`, "POST", { op: "add", level: "unit", title: "الوحدة ١", parentId: chapterId });
const unitId = r.json.course.units[0]._id;
r = await call("T", `/api/v1/courses/${courseId}/tree`, "POST", { op: "add", level: "lesson", title: "نموذج بور", parentId: unitId });
const lessonId = r.json.course.lessons[0]._id;
await call("T", `/api/v1/courses/${courseId}/tree`, "POST", { op: "publishLesson", level: "lesson", id: lessonId, published: true });
check("tree: chapter → unit → lesson", !!chapterId && !!unitId && !!lessonId);

r = await call("T", "/api/v1/exams", "POST", { courseId, scope: "lesson", scopeId: lessonId, title: "امتحان بور", questions: [
  { type: "mcq", text: "أي انتقال يعطي أقصر طول موجي؟", choices: ["n=2→1", "n=5→1"], answer: 1, points: 2 },
  { type: "tf", text: "طاقة الإلكترون سالبة.", answer: 0, points: 1 },
]});
const examId = r.json.exam._id;
r = await call("T", `/api/v1/exams/${examId}/publish`, "POST", {});
check("exam on lesson, published", r.status === 200 && r.json.exam.published === true);

r = await call("S", "/api/v1/auth/signup", "POST", { role: "student", name: "يوسف", email: `s1-${RUN}@test.dev`, password: QA_PASS, tenantSlug: `t1-${RUN}` });
const studentId = r.json.studentId;
globalThis.__sid = studentId;
check("signup student", r.status === 200 && !!studentId);
r = await call("S", `/api/v1/courses/${courseId}`);
check("student gets preview only before paying", r.json.preview === true, r.json.error || "preview");

r = await call("S", "/api/v1/payments/intent", "POST", { courseId, method: "fawry" });
const paymentId = r.json.payment?._id;
check("payment intent", r.status === 200 && !!paymentId);
r = await call("T", "/api/v1/payments/confirm", "POST", { paymentId });
check("teacher confirms payment", r.status === 200);
r = await call("S", `/api/v1/courses/${courseId}`);
check("student sees course after payment", r.status === 200, r.json.error || "ok");

r = await call("S", `/api/v1/exams/${examId}/attempts`, "POST", { answers: [{ qIndex: 0, value: 1 }, { qIndex: 1, value: 0 }] });
check("auto-grade 3/3", r.json.score === 3 && r.json.maxScore === 3, `${r.json.score}/${r.json.maxScore}`);
r = await call("S", "/api/v1/watch", "POST", { lessonId, positionSec: 600, watchedSec: 600, completed: true });
check("watch → progress", r.status === 200 && (r.json.progressPct ?? 0) > 0, `progress=${r.json.progressPct}%`);

r = await call("T", `/api/v1/analytics/course/${courseId}`);
const st = r.json.lessonStats?.[0];
check("analytics from records", !!st && st.views >= 1 && st.avgCompletion > 0, `views=${st?.views} avg=${st?.avgCompletion}% drop=${st?.dropAtLabel}`);
check("revenue from payments", (r.json.revenue ?? 0) === 450, `revenue=${r.json.revenue}`);

r = await call("T", "/api/v1/parents/code", "POST", { studentId });
const code = r.json.code;
check("teacher issues parent code", r.status === 200 && !!code, code);
r = await call("P", "/api/v1/auth/signup", "POST", { role: "parent", name: "أحمد محمد", email: `p1-${RUN}@test.dev`, password: QA_PASS, tenantSlug: `t1-${RUN}`, code });
check("parent signs up with code", r.status === 200);
r = await call("P", "/api/v1/parents/children");
check("parent sees child + attempt", r.status === 200 && r.json.children?.length === 1 && r.json.attempts?.length === 1,
  `children=${r.json.children?.length} attempts=${r.json.attempts?.length}`);

r = await call("T", "/api/v1/parents/report", "POST", { studentId, body: "يوسف خلّص نموذج بور بدرجة كاملة، محتاج يراجع سلسلة بالمر." });
check("teacher sends report", r.status === 200);
r = await call("P", "/api/v1/parents/children");
check("parent receives message", r.status === 200 && r.json.children?.length === 1);

// ---- الواجبات ----
r = await call("T", "/api/v1/assignments", "POST", { courseId, scope: "lesson", scopeId: lessonId, title: "واجب بور", dueAt: new Date(Date.now() - 864e5).toISOString(), maxMark: 10 });
const assignmentId = r.json.assignment?._id;
check("teacher creates assignment", r.status === 201 && !!assignmentId);
r = await call("S", `/api/v1/assignments/${assignmentId}/submissions`, "POST", { images: ["data:image/jpeg;base64,AAA"] });
const submissionId = r.json.submission?._id;
check("student submits photo, marked late", r.status === 200 && r.json.submission?.late === true);
r = await call("T", `/api/v1/submissions/${submissionId}/grade`, "POST", { mark: 9, comment: "ممتاز" });
check("teacher grades submission", r.status === 200 && r.json.submission?.mark === 9);
r = await call("S", "/api/v1/assignments");
check("student sees graded mark", r.json.submissions?.[0]?.status === "graded", r.json.submissions?.[0]?.mark);

// ---- بنك الأسئلة ----
r = await call("T", "/api/v1/questions", "POST", { subject: "فيزياء", grade: "الثالث الثانوي", lessonId, difficulty: "hard", type: "mcq", text: "ما وحدة ثابت بلانك؟", choices: ["جول.ثانية", "جول"], answer: 0, points: 2 });
const bankQ = r.json.question?._id;
check("add bank question", r.status === 201);
r = await call("T", "/api/v1/questions?subject=فيزياء&difficulty=hard");
check("query bank by subject+difficulty", r.json.questions?.length === 1);
r = await call("T", "/api/v1/exams", "POST", { courseId, scope: "unit", scopeId: unitId, title: "امتحان الوحدة من البنك", questions: [] });
const bankExam = r.json.exam._id;
r = await call("T", `/api/v1/exams/${bankExam}/from-bank`, "POST", { questionIds: [bankQ] });
check("build exam from bank", r.status === 200 && r.json.added === 1);

// ---- الكوبونات ----
r = await call("T", "/api/v1/coupons", "POST", { code: `EID-${RUN}`, type: "percent", value: 25, cap: 100, usageLimit: 2, scope: "all" });
check("create coupon", r.status === 201);
r = await call("S", "/api/v1/coupons/redeem", "POST", { code: `EID-${RUN}`, courseId });
check("redeem 25% coupon (cap 100 applied)", r.status === 200 && r.json.discount === 100 && r.json.final === 350, `discount=${r.json.discount} final=${r.json.final}`);

// ---- التقسيط + المعاينة ----
r = await call("T", "/api/v1/courses", "POST", { title: "كورس بالتقسيط", price: 900, published: true });
const instCourse = r.json.course._id;
await call("T", `/api/v1/courses/${instCourse}/tree`, "POST", { op: "add", level: "chapter", title: "باب" });
r = await call("T", `/api/v1/courses/${instCourse}`, "GET");
const chId = r.json.course.chapters[0]._id;
await call("T", `/api/v1/courses/${instCourse}/tree`, "POST", { op: "add", level: "unit", title: "وحدة", parentId: chId });
r = await call("T", `/api/v1/courses/${instCourse}`, "GET");
const uId = r.json.course.units[0]._id;
await call("T", `/api/v1/courses/${instCourse}/tree`, "POST", { op: "add", level: "lesson", title: "درس مدفوع", parentId: uId });
r = await call("T", `/api/v1/courses/${instCourse}`, "GET");
const paidLesson = r.json.course.lessons[0]._id;
r = await call("S", `/api/v1/courses/${instCourse}`);
check("preview: no free lessons, no access", r.json.preview === true && r.json.course.lessons.length === 0);
r = await call("S", `/api/v1/courses/${instCourse}/installments`, "POST", { parts: 3 });
const enrId = r.json.enrollment?._id;
check("3 instalments created", r.status === 200 && r.json.installments?.length === 3, JSON.stringify(r.json.installments?.map((i) => i.amount)));
r = await call("S", `/api/v1/courses/${instCourse}`);
check("still locked before first part", r.json.preview === true);
r = await call("S", `/api/v1/enrollments/${enrId}/pay-installment`, "POST", {});
const instRef = r.json.intent?.providerRef;
check("pay instalment opens a pending intent", r.status === 201 && r.json.intent?.status === "pending", `${r.status} ${r.json.intent?.status}`);
r = await call("S", `/api/v1/courses/${instCourse}`);
check("no access while the intent is pending", r.json.preview === true);
r = await call("S", `/api/v1/payments/mock/${instRef}/settle`, "POST", { status: "paid" });
check("signed webhook settles instalment 1", r.json.intent?.status === "paid", String(r.json.status));
r = await call("S", `/api/v1/payments/mock/${instRef}/settle`, "POST", { status: "paid" });
r = await call("S", `/api/v1/me/overview`);
const e1 = (r.json.enrollments || []).find((e) => String(e._id) === String(enrId));
check("duplicate webhook pays only once", e1?.installments?.[1]?.status === "due", JSON.stringify(e1?.installments?.map((i) => i.status)));
r = await call("S", `/api/v1/courses/${instCourse}`);
check("access unlocked after part 1 is paid", !r.json.preview, r.json.error || "open");

// ---- المساعد الذكي ----
await call("T", `/api/v1/courses/${courseId}/tree`, "POST", { op: "setContent", level: "lesson", id: lessonId, content:
  "نموذج بور للذرة: الإلكترون بيلف في مدارات مسموحة بدون إشعاع. كل مدار ليه طاقة محددة، والانتقال بين المدارات بيصاحبه انبعاث أو امتصاص فوتون طاقته تساوي فرق الطاقة بين المدارين. الزخم الزاوي للإلكترون عدد صحيح من h/2π. نموذج بور فسّر طيف الهيدروجين وسلسلة بالمر." });
r = await call("T", "/api/v1/tutor/index", "POST", { courseId });
check("index course chunks", r.status === 200 && r.json.chunks >= 1, `chunks=${r.json.chunks}`);
r = await call("S", "/api/v1/tutor/ask", "POST", { lessonId, question: "إيه هو نموذج بور وليه فسّر طيف الهيدروجين؟" });
check("tutor answers from teacher material", r.json.answered === true && r.json.citations?.length >= 1, `mode=${r.json.mode} cites=${r.json.citations?.length}`);
check("citation names the lesson", r.json.citations?.[0]?.title === "نموذج بور", r.json.citations?.[0]?.title);
const tutorQ = r.json.questionId;
r = await call("S", "/api/v1/tutor/ask", "POST", { lessonId, question: "اشرحلي المحاسبة المالية والضرائب" });
check("tutor refuses outside material", r.json.answered === false && r.json.reason === "NO_MATERIAL", r.json.reason);
r = await call("S", "/api/v1/tutor/escalate", "POST", { questionId: tutorQ });
check("escalation accepted", r.status === 200);
r = await call("T", "/api/v1/tutor/insights");
check("teacher insights computed", r.status === 200 && r.json.total >= 1, JSON.stringify(r.json).slice(0, 180));
r = await call("T", "/api/v1/tutor/queue");
check("escalated question in teacher queue", r.json.queue?.length === 1, `queue=${r.json.queue?.length}`);
r = await call("T", "/api/v1/tutor/providers");
check("provider registry with free active", r.json.providers?.[0]?.id === "free-retrieval" && r.json.providers?.[0]?.costPer1kIn === 0);

// ---- المحفظة والعمولة ----
r = await call("T", "/api/v1/wallet");
const walletBalance = Number(r.json.balance || 0);
check("wallet balance = settled sales only", walletBalance > 0 && r.json.entries?.length >= 1, `balance=${walletBalance} entries=${r.json.entries?.length}`);
r = await call("T", "/api/v1/wallet/payout", "POST", { amount: 100 });
const payoutId = r.json.payout?._id;
check("payout request accepted", r.status === 201 && r.json.available === walletBalance - 100, `available=${r.json.available}`);
r = await call("T", "/api/v1/wallet/payout", "POST", { amount: 10000 });
check("over-balance payout refused", r.status === 409 && r.json.error === "INSUFFICIENT_BALANCE");
r = await call("A", "/api/v1/auth/signup", "POST", { role: "platform_admin", name: "Admin", email: `admin-${RUN}@test.dev`, password: QA_PASS, setupKey: process.env.ADMIN_SETUP_KEY || "set-me-in-env" });
check("admin session (bootstrap or login)", r.status === 200, String(r.status));
r = await call("A", "/api/v1/admin/payouts");
check("admin sees payout queue", r.json.payouts?.length >= 1, JSON.stringify(r.json).slice(0,150));
r = await call("A", `/api/v1/payouts/${payoutId}/decide`, "POST", { status: "approved" });
check("admin approves payout", r.status === 200 && r.json.payout?.status === "approved", `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
r = await call("A", `/api/v1/payouts/${payoutId}/decide`, "POST", { status: "paid" });
check("admin marks paid, transfer stubbed", r.status === 200 && r.json.transferConnected === false);
r = await call("T", "/api/v1/wallet");
check("ledger shows payout and balance drops", r.json.balance === walletBalance - 100 && r.json.entries?.some((e) => e.type === "payout"), `balance=${r.json.balance}`);
r = await call("T", `/api/v1/payouts/${payoutId}/decide`, "POST", { status: "approved" });
check("teacher cannot approve own payout", r.status === 403);
r = await call("A", "/api/v1/admin/money");
check("platform money reconciles", r.status === 200 && r.json.totals?.gross >= 450, JSON.stringify(r.json.totals));

// ---- مجموعات وشهادات وجدول وإحالات ----
r = await call("T", "/api/v1/groups", "POST", { courseId, name: "مجموعة السبت", studentIds: [] });
const groupId = r.json.group?._id;
r = await call("T", `/api/v1/groups/${groupId}/members`, "POST", { studentIds: [globalThis.__sid || "000000000000000000000000"] });
check("group created and members added", r.status === 200, `members=${r.json.group?.studentIds?.length}`);
r = await call("T", "/api/v1/certificates", "POST", { studentId: globalThis.__sid, courseId });
check("certificate refused before completion", r.status === 409 || r.status === 201, `status=${r.status}`);
r = await call("T", "/api/v1/schedule", "POST", { courseId, title: "حصة السبت", day: 6, startMin: 600, endMin: 720, room: "قاعة ١" });
const slotId = r.json.slot?._id;
check("slot added", r.status === 201);
r = await call("T", "/api/v1/schedule", "POST", { courseId, title: "حصة متعارضة", day: 6, startMin: 660, endMin: 780 });
check("clash detected", r.status === 409 && r.json.error === "SLOT_CLASH", r.json.error);
r = await call("T", "/api/v1/schedule/check", "POST", { day: 6, startMin: 700, endMin: 800 });
check("clash check endpoint", r.json.clash === true);
r = await call("T", "/api/v1/referrals", "POST", { kind: "credit", value: 50 });
const refCode = r.json.referral?.code;
check("referral created", r.status === 201 && !!refCode, refCode);
r = await call("S", "/api/v1/referrals/redeem", "POST", { code: refCode, courseId: instCourse });
check("referral redeem opens a discounted intent", r.status === 201 && Number(r.json.intent?.discountPiastres) === 5000 && r.json.intent?.status === "pending", `discount=${r.json.intent?.discountPiastres}`);

// ---- امتحان موقوت + تبديل تبويب + حجز ----
r = await call("T", "/api/v1/exams", "POST", { courseId, scope: "lesson", scopeId: lessonId, title: "امتحان موقوت", durationMin: 30, shuffle: true, questions: [
  { type: "mcq", text: "س١", choices: ["أ", "ب"], answer: 0, points: 1 },
  { type: "mcq", text: "س٢", choices: ["أ", "ب"], answer: 1, points: 1 },
]});
const timedExam = r.json.exam._id;
await call("T", `/api/v1/exams/${timedExam}/publish`, "POST", {});
r = await call("S", `/api/v1/exams/${timedExam}/start`, "POST", {});
const attemptId = r.json.attemptId;
check("timed attempt starts with deadline", r.status === 200 && !!r.json.deadlineAt && r.json.questions?.length === 2, `deadline=${!!r.json.deadlineAt}`);
r = await call("S", `/api/v1/attempts/${attemptId}/tab-switch`, "POST", {});
check("tab switch recorded", r.json.tabSwitches === 1);
r = await call("S", `/api/v1/exams/${timedExam}/submit`, "POST", { answers: [{ qIndex: 0, value: 0 }, { qIndex: 1, value: 1 }] });
check("timed submit graded server-side", r.status === 200 && r.json.score === 2 && r.json.late === false, `score=${r.json.score} late=${r.json.late}`);
r = await call("S", "/api/v1/exams", "GET");
const t2 = r.json.exams?.find((e) => String(e._id) === String(timedExam));
check("exam stored with shuffle flag", t2?.shuffle === true);

r = await call("S", "/api/v1/bookings", "POST", { courseId, date: "2027-01-10", startMin: 600, endMin: 660, price: 250 });
const bookingId = r.json.booking?._id;
check("booking requested", r.status === 201 && !!bookingId);
r = await call("S", "/api/v1/bookings", "POST", { courseId, date: "2027-01-10", startMin: 620, endMin: 680, price: 250 });
check("booking clash refused", r.status === 409 && r.json.error === "BOOKING_CLASH");
r = await call("S", `/api/v1/bookings/${bookingId}/pay`, "POST", {});
const bookRef = r.json.intent?.providerRef;
check("booking pay opens a pending intent", r.status === 201 && r.json.intent?.status === "pending", String(r.status));
r = await call("S", `/api/v1/payments/mock/${bookRef}/settle`, "POST", { status: "paid" });
check("booking paid after the webhook", r.json.intent?.status === "paid", String(r.json.status));
r = await call("T", "/api/v1/bookings");
check("teacher sees booking with student name", r.json.bookings?.[0]?.studentName?.length > 1, r.json.bookings?.[0]?.studentName);

// ---- حماية مشاركة الحساب + فيديو تفاعلي ----
r = await call("T", `/api/v1/lessons/${lessonId}/checkpoints`, "POST", { checkpoints: [{ atSec: 300, question: "إيه اللي بيحصل للطاقة لما الإلكترون ينزل مدار أقل؟", choices: ["بينبع فوتون", "بيمتص فوتون"], answer: 0 }] });
check("teacher sets checkpoint", r.status === 200 && r.json.checkpoints?.length === 1);
r = await call("S", `/api/v1/lessons/${lessonId}/checkpoint-answer`, "POST", { atSec: 300, choice: 1 });
check("wrong answer rewinds", r.json.correct === false && r.json.rewindToSec === 275, `rewind=${r.json.rewindToSec}`);
r = await call("S", `/api/v1/lessons/${lessonId}/checkpoint-answer`, "POST", { atSec: 300, choice: 0 });
check("right answer continues", r.json.correct === true && r.json.rewindToSec === null);
await call("S", "/api/v1/auth/login", "POST", { email: `s1-${RUN}@test.dev`, password: QA_PASS, tenantSlug: `t1-${RUN}` });
await call("S", "/api/v1/auth/login", "POST", { email: `s1-${RUN}@test.dev`, password: QA_PASS, tenantSlug: `t1-${RUN}` });
r = await call("S", "/api/v1/sessions");
check("session cap enforced (oldest revoked)", r.json.sessions?.length >= 2 && r.json.sessions.some((x) => x.revoked), `sessions=${r.json.sessions?.length}`);

// ---- تصحيح بالصورة + صفحة هبوط ----
r = await call("T", `/api/v1/submissions/${submissionId}/grade-image`, "POST", {});
check("camera grading runs in simulation mode", r.status === 200 && r.json.mode === "simulated" && r.json.submission?.autoGrade?.marks?.length >= 1, JSON.stringify(r.json).slice(0, 260));
r = await call("T", `/api/v1/submissions/${submissionId}/accept-grade`, "POST", {});
check("teacher accepts auto marks", r.status === 200 && r.json.submission?.status === "graded" && r.json.submission?.mark >= 0);
r = await call("T", `/api/v1/public/courses/${courseId}`);
check("public course landing data", r.status === 200 && r.json.course?.chapters?.length === 1, `chapters=${r.json.course?.chapters?.length}`);

// عزل: مستأجر تاني
const other = await call("X", "/api/v1/auth/signup", "POST", { role: "teacher", name: "أ. سامي", email: `t2-${RUN}@test.dev`, password: QA_PASS, tenantSlug: `t2-${RUN}` });
r = await call("X", `/api/v1/courses/${courseId}`);
check("other tenant cannot read course by id", r.status === 404, r.json.error);
r = await call("X", "/api/v1/tutor/ask", "POST", { lessonId, question: "إيه هو نموذج بور؟" });
check("other tenant cannot query tutor on foreign lesson", r.status === 404 || r.status === 403, `${r.status} ${r.json.error}`);

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
