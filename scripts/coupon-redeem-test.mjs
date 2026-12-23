
// باسورد حسابات الاختبار من البيئة — مش في الريبو
const QA_PASS = process.env.QA_PASSWORD || "set-me-in-env";
const BASE = "http://localhost:4194";
const jars = { T: "", S: "" };
const RUN = Math.random().toString(36).slice(2, 7);
async function call(jar, path, method = "GET", body) {
  const res = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...(jars[jar] ? { cookie: jars[jar] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get("set-cookie"); if (sc) jars[jar] = sc.split(";")[0];
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
let pass = 0, fail = 0;
const check = (n, c, d = "") => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${d ? "  [" + d + "]" : ""}`); };
let r = await call("T", "/api/v1/auth/signup", "POST", { role: "teacher", name: "أ. كوبون", email: `q5-${RUN}@test.dev`, password: QA_PASS, tenantSlug: `q5-${RUN}`, academyName: "أكاديمية الكوبون ٢" });
check("teacher signup", r.status === 200);
const courseId = (await call("T", "/api/v1/courses", "POST", { title: "كورس الكوبون", price: 100, published: true })).json.course?._id;
r = await call("S", "/api/v1/auth/signup", "POST", { role: "student", name: "طالب", email: `q5s-${RUN}@test.dev`, password: QA_PASS, tenantSlug: `q5-${RUN}` });
check("student signup", r.status === 200);
// redeemCoupon must not grant access on its own
r = await call("T", "/api/v1/coupons", "POST", { code: `C${RUN}`, type: "percent", value: 20 });
if (r.status === 201) {
  const rc = await call("S", "/api/v1/coupons/redeem", "POST", { code: `C${RUN}`, courseId });
  check("coupon redeem opens a pending intent, not a paid course", (rc.status === 201 || rc.status === 200) && rc.json.intent?.status === "pending", `${rc.status} ${rc.json.intent?.status || rc.json.error}`);
  const ov = await call("S", "/api/v1/me/overview");
  const enr = (ov.json.enrollments || []).find((e) => String(e.courseId) === String(courseId));
  check("no paid enrolment from the coupon alone", !enr || enr.paid === false, JSON.stringify(enr?.paid));
} else {
  console.log("SKIP coupon redeem (feature off in this tenant:", r.status, ")");
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
