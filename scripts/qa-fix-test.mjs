
// باسورد حسابات الاختبار من البيئة — مش في الريبو
const QA_PASS = process.env.QA_PASSWORD || "set-me-in-env";
const BASE = "http://localhost:4150";
const jars = { T: "", S: "", P: "" };
const RUN = Math.random().toString(36).slice(2, 7);
async function call(jar, path, method = "GET", body) {
  const res = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...(jars[jar] ? { cookie: jars[jar] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get("set-cookie"); if (sc) jars[jar] = sc.split(";")[0];
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
let pass = 0, fail = 0;
const check = (n, c, d = "") => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${d ? "  [" + d + "]" : ""}`); };

let r = await call("T", "/api/v1/auth/signup", "POST", { role: "teacher", name: "أ. QA", email: `qt-${RUN}@test.dev`, password: QA_PASS, tenantSlug: `qt-${RUN}`, academyName: "أكاديمية QA" });
check("teacher signup", r.status === 200);
const tenantId = r.json.tenantId;
// الأدمن بيشغّل الميزات عشان نختبر الهاندلر نفسه مش بوابة الميزة
r = await call("A", "/api/v1/auth/signup", "POST", { role: "platform_admin", name: "Admin", email: `qa-admin-${RUN}@test.dev`, password: QA_PASS, setupKey: process.env.ADMIN_SETUP_KEY || "set-me-in-env" });
check("admin signup", r.status === 200, String(r.status));
for (const f of ["coupons", "contests"]) {
  const fr = await call("A", "/api/v1/admin/features", "PATCH", { featureId: f, enabled: true, scope: "tenant", tenantId });
  console.log("  feature", f, "->", fr.status, JSON.stringify(fr.json).slice(0, 120));
}
r = await call("T", "/api/v1/coupons", "POST", { code: `Q${RUN}`, type: "percent", value: 10 });
check("teacher creates coupon", r.status === 201, String(r.status));

r = await call("S", "/api/v1/auth/signup", "POST", { role: "student", name: "طالب", email: `qs-${RUN}@test.dev`, password: QA_PASS, tenantSlug: `qt-${RUN}` });
check("student signup", r.status === 200);
r = await call("S", "/api/v1/coupons");
check("student cannot read coupons (403)", r.status === 403, String(r.status));
r = await call("T", "/api/v1/coupons");
check("teacher still reads coupons", r.status === 200 && (r.json.coupons || []).length >= 1, String(r.status));

// access codes
r = await call("T", "/api/v1/access-codes", "POST", { label: "", scope: "all" });
check("empty label rejected", r.status === 400, String(r.status));
r = await call("T", "/api/v1/access-codes", "POST", { code: "@@@###", label: "كود رموز", scope: "all" });
check("symbols in code rejected with a clear message", r.status === 400 && r.json.error === "INVALID_CODE", `${r.status} ${JSON.stringify(r.json.hint || "")}`);
r = await call("T", "/api/v1/access-codes", "POST", { code: "AB12CD", label: "كود سليم", scope: "all" });
check("clean code accepted", r.status === 201, String(r.status));

// contests: end before start
r = await call("A", "/api/v1/contests", "POST", { title: `مسابقة ${RUN}`, startsAt: "2027-03-10T10:00:00Z", endsAt: "2027-03-01T10:00:00Z", questions: [] });
check("end before start gives a time error", r.status === 400 && r.json.error === "INVALID_TIME_RANGE", `${r.status} ${r.json.error}`);
r = await call("A", "/api/v1/contests", "POST", { title: `مسابقة ${RUN}b`, startsAt: "2027-03-01T10:00:00Z", endsAt: "2027-03-10T10:00:00Z", questions: [] });
check("valid range but no questions gives QUESTIONS_REQUIRED", r.status === 400 && r.json.error === "QUESTIONS_REQUIRED", `${r.status} ${r.json.error}`);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
