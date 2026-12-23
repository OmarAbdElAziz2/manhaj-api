
// باسورد حسابات الاختبار من البيئة — مش في الريبو
const QA_PASS = process.env.QA_PASSWORD || "set-me-in-env";
// اختبارات النقد والتحقق — محليًا على mongodb في الذاكرة
const BASE = process.env.BASE || "http://localhost:4120";
const jars = { T: "", S: "", S2: "", X: "" };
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

// أكاديمية + مدرس + كورس
let r = await call("T", "/api/v1/auth/signup", "POST", { role: "teacher", name: "أ. سامي", email: `mt-${RUN}@test.dev`, password: QA_PASS, tenantSlug: `mt-${RUN}`, academyName: "أكاديمية الاختبار" });
check("signup teacher", r.status === 200, String(r.status));
r = await call("T", "/api/v1/courses", "POST", { title: "كورس الأقساط", price: 300, published: true });
const courseId = r.json.course?._id;
check("create course", !!courseId);

// طالب + طالب تاني
r = await call("S", "/api/v1/auth/signup", "POST", { role: "student", name: "طالب أول", email: `ms1-${RUN}@test.dev`, password: QA_PASS, tenantSlug: `mt-${RUN}` });
check("signup student 1", r.status === 200, String(r.status));
r = await call("S2", "/api/v1/auth/signup", "POST", { role: "student", name: "طالب تاني", email: `ms2-${RUN}@test.dev`, password: QA_PASS, tenantSlug: `mt-${RUN}` });
check("signup student 2", r.status === 200, String(r.status));

// ===== 1) الأقساط: مفيش تفعيل من غير دفع =====
r = await call("S", `/api/v1/courses/${courseId}/installments`, "POST", { parts: 3 });
const enrId = r.json.enrollment?._id;
check("create installments", !!enrId, String(r.status));
r = await call("S", `/api/v1/enrollments/${enrId}/pay-installment`, "POST", {});
const intentId = r.json.intent?._id;
const providerRef = r.json.intent?.providerRef;
check("pay-installment opens a pending intent", r.status === 201 && r.json.intent?.status === "pending", `${r.status} ${r.json.intent?.status}`);
check("pay-installment returns an intent to pay", !!intentId, String(intentId || ""));
r = await call("S", `/api/v1/me/overview`);
const enrBefore = (r.json.enrollments || []).find((e) => String(e._id) === String(enrId));
check("installment still due before payment", enrBefore && enrBefore.paid === false && (enrBefore.installments || []).every((i) => i.status === "due"), JSON.stringify(enrBefore?.installments?.map((i) => i.status)));
// نفس المفتاح مرتين مايعملش نيّتين
r = await call("S", `/api/v1/enrollments/${enrId}/pay-installment`, "POST", {});
check("second call reuses the same intent", r.json.intent?.idempotencyKey === `inst-${enrId}-1` || r.json.intent?._id === intentId, String(r.json.intent?._id));
// تسوية الـmock (وضع test) = مسار الـwebhook الموقّع
r = await call("S", `/api/v1/payments/mock/${providerRef}/settle`, "POST", { status: "paid" });
check("mock settle marks the intent paid", r.json.status === "paid" || r.json.intent?.status === "paid", JSON.stringify(r.json).slice(0, 120));
r = await call("S", `/api/v1/me/overview`);
const enrAfter = (r.json.enrollments || []).find((e) => String(e._id) === String(enrId));
check("installment 1 is paid after settlement", enrAfter && enrAfter.installments?.[0]?.status === "paid" && enrAfter.paid === false, JSON.stringify(enrAfter?.installments?.map((i) => i.status)));
// نفس الـwebhook مرتين مايدفعش مرتين
r = await call("S", `/api/v1/payments/mock/${providerRef}/settle`, "POST", { status: "paid" });
r = await call("S", `/api/v1/me/overview`);
const enrAfter2 = (r.json.enrollments || []).find((e) => String(e._id) === String(enrId));
check("duplicate webhook does not pay a second installment", enrAfter2?.installments?.[1]?.status === "due", JSON.stringify(enrAfter2?.installments?.map((i) => i.status)));
// طالب تاني مايقدرش يدفع قسط مش بتاعه
r = await call("S2", `/api/v1/enrollments/${enrId}/pay-installment`, "POST", {});
check("other student cannot pay this enrollment", r.status === 403, String(r.status));

// ===== 2) الحجز: صاحب الحجز بس + بعد الدفع =====
r = await call("S", `/api/v1/bookings`, "POST", { courseId, date: "2027-01-05", startMin: 600, endMin: 660, price: 200 });
const bookingId = r.json.booking?._id;
check("create booking", !!bookingId, String(r.status));
r = await call("S2", `/api/v1/bookings/${bookingId}/pay`, "POST", {});
check("other student cannot pay this booking", r.status === 403, String(r.status));
r = await call("S", `/api/v1/bookings/${bookingId}/pay`, "POST", {});
check("booking pay opens a pending intent", r.status === 201 && r.json.intent?.status === "pending", `${r.status} ${r.json.intent?.status}`);
r = await call("S", `/api/v1/bookings/${bookingId}/pay`, "POST", {});
check("booking pay twice reuses the intent", r.json.intent?._id && r.status === 200, String(r.status));
const bookingRef = r.json.intent?.providerRef;
r = await call("S", `/api/v1/payments/mock/${bookingRef}/settle`, "POST", { status: "paid" });
check("booking settled via webhook", r.json.intent?.status === "paid", JSON.stringify(r.json).slice(0, 100));

// ===== 3) الإحالة: خصم مش كورس مجاني =====
r = await call("T", "/api/v1/referrals", "POST", { kind: "credit", value: 50 });
const refCode = r.json.referral?.code;
check("create referral", !!refCode, String(r.status));
r = await call("T", "/api/v1/referrals", "POST", { kind: "percent", value: 500 });
check("referral percent > 100 rejected", r.status === 400, String(r.status));
r = await call("S2", `/api/v1/courses/${courseId}/installments`, "POST", { parts: 1 });
r = await call("S2", "/api/v1/referrals/redeem", "POST", { code: refCode, courseId });
check("referral redeem opens a pending intent", r.status === 201 && r.json.intent?.status === "pending", `${r.status} ${r.json.intent?.status}`);
check("referral discount applied", Number(r.json.intent?.discountPiastres || 0) === 5000, String(r.json.intent?.discountPiastres));
r = await call("S2", "/api/v1/me/overview");
const refEnr = (r.json.enrollments || []).find((e) => String(e.courseId) === String(courseId));
check("referral does not grant paid access", !refEnr || refEnr.paid === false, JSON.stringify(refEnr?.paid));

// ===== 4) أكواد الدخول =====
r = await call("T", "/api/v1/access-codes", "POST", { label: "تاريخ غلط", scope: "all", expiresAt: "not-a-date" });
check("bad expiresAt is a 400 not a crash", r.status === 400, String(r.status));
r = await call("T", "/api/v1/access-codes", "POST", { label: "x".repeat(300), scope: "all" });
check("300-char label rejected", r.status === 400, String(r.status));
r = await call("T", "/api/v1/access-codes", "POST", { label: "كورس مش موجود", scope: "courses", courseIds: ["aaaaaaaaaaaaaaaaaaaaaaaa"] });
check("foreign course id rejected", r.status === 400, String(r.status));
r = await call("T", "/api/v1/access-codes", "POST", { label: "كود سليم", scope: "all" });
const goodCode = r.json.code?.code;
check("valid code created", r.status === 201 && !!goodCode, String(r.status));
r = await call("T", "/api/v1/access-codes", "POST", { label: "كود سليم", scope: "all" });
check("double submit blocked", r.status === 409, String(r.status));
// إيميل مدرس موجود مايفتحش جلسة
const teacherEmail = `mt-${RUN}@test.dev`;
r = await call("X", "/api/v1/access/redeem", "POST", { code: goodCode, name: "متطفل", email: teacherEmail });
check("redeem with an existing account email refused", r.status === 409, String(r.status));
r = await call("X", "/api/v1/access/redeem", "POST", { code: goodCode, name: "طالب جديد", email: `new-${RUN}@test.dev` });
check("redeem with a fresh email works", r.status === 200, `${r.status} ${r.json.error || ""}`);

// ===== 5) الطلاب والبنك =====
r = await call("T", "/api/v1/students", "POST", { name: "طالب إيميله غلط", email: "notanemail" });
check("invalid student email rejected", r.status === 400, String(r.status));
r = await call("T", "/api/v1/students", "POST", { name: "y".repeat(300) });
check("300-char student name rejected", r.status === 400, String(r.status));
r = await call("T", "/api/v1/questions", "POST", { text: "سؤال سليم؟", type: "mcq", choices: ["أ", "ب"], answer: 1, points: 2, _id: "aaaaaaaaaaaaaaaaaaaaaaaa", tenantId: null });
check("question created with whitelist only", r.status === 201 && String(r.json.question?._id) !== "aaaaaaaaaaaaaaaaaaaaaaaa", String(r.status));
r = await call("T", "/api/v1/questions", "POST", { text: "س", type: "mcq", choices: ["أ"], answer: 5 });
check("bad question rejected", r.status === 400, String(r.status));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
