
// باسورد حسابات الاختبار من البيئة — مش في الريبو
const QA_PASS = process.env.QA_PASSWORD || "set-me-in-env";
const BASE = "http://localhost:4192";
const jars = { T: "", S: "", A: "" };
const RUN = Math.random().toString(36).slice(2, 7);
async function call(jar, path, method = "GET", body) {
  const res = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...(jars[jar] ? { cookie: jars[jar] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get("set-cookie"); if (sc) jars[jar] = sc.split(";")[0];
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
let pass = 0, fail = 0;
const check = (n, c, d = "") => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${d ? "  [" + d + "]" : ""}`); };
r = await call("A", "/api/v1/auth/signup", "POST", { role: "platform_admin", name: "Admin", email: `ct-admin-${RUN}@test.dev`, password: QA_PASS, setupKey: process.env.ADMIN_SETUP_KEY || "set-me-in-env" });
check("admin signup", r.status === 200, String(r.status));
const en = await call("A", "/api/v1/admin/features", "PATCH", { featureId: "coupons", enabled: true, scope: "global" });
check("coupons feature enabled for the tenant", en.status === 200, `${en.status} ${JSON.stringify(en.json).slice(0,80)}`);
let r = await call("T", "/api/v1/auth/signup", "POST", { role: "teacher", name: "أ. كوبون", email: `ct-${RUN}@test.dev`, password: QA_PASS, tenantSlug: `ct-${RUN}`, academyName: "أكاديمية الكوبونات" });
const tenantId = r.json.tenantId;
check("teacher signup", r.status === 200);const big = (await call("T", "/api/v1/courses", "POST", { title: "كورس غالي", price: 150, published: true })).json.course?._id;
const small = (await call("T", "/api/v1/courses", "POST", { title: "كورس رخيص", price: 5, published: true })).json.course?._id;
await call("S", "/api/v1/auth/signup", "POST", { role: "student", name: "طالب", email: `cs-${RUN}@test.dev`, password: QA_PASS, tenantSlug: `ct-${RUN}` });
r = await call("T", "/api/v1/coupons", "POST", { code: `P20${RUN.slice(0,3)}`, type: "percent", value: 20 });
check("percent coupon created", r.status === 201, String(r.status));
const code = `P20${RUN.slice(0,3)}`;
r = await call("S", "/api/v1/payments/intent", "POST", { kind: "course", courseId: big, couponCode: code, idempotencyKey: `c1-${RUN}` });
check("150 EGP course: 20% = 30 EGP off, pay 120", r.json.intent?.discountPiastres === 3000 && r.json.intent?.amountPiastres === 12000, `discount=${r.json.intent?.discountPiastres} amount=${r.json.intent?.amountPiastres}`);
r = await call("S", "/api/v1/payments/intent", "POST", { kind: "course", courseId: small, couponCode: code, idempotencyKey: `c2-${RUN}` });
check("5 EGP course: 20% = 1 EGP off, pay 4", r.json.intent?.discountPiastres === 100 && r.json.intent?.amountPiastres === 400, `discount=${r.json.intent?.discountPiastres} amount=${r.json.intent?.amountPiastres}`);
r = await call("T", "/api/v1/coupons", "POST", { code: `F25${RUN.slice(0,3)}`, type: "fixed", value: 25 });
r = await call("S", "/api/v1/payments/intent", "POST", { kind: "course", courseId: big, couponCode: `F25${RUN.slice(0,3)}`, idempotencyKey: `c3-${RUN}` });
check("fixed 25 EGP coupon takes 25", r.json.intent?.discountPiastres === 2500 && r.json.intent?.amountPiastres === 12500, `discount=${r.json.intent?.discountPiastres} amount=${r.json.intent?.amountPiastres}`);
r = await call("T", "/api/v1/coupons", "POST", { code: `F500${RUN.slice(0,2)}`, type: "fixed", value: 500 });
r = await call("S", "/api/v1/payments/intent", "POST", { kind: "course", courseId: small, couponCode: `F500${RUN.slice(0,2)}`, idempotencyKey: `c4-${RUN}` });
check("discount never exceeds the price", r.json.intent?.amountPiastres === 0 && r.json.intent?.discountPiastres === 500, `discount=${r.json.intent?.discountPiastres} amount=${r.json.intent?.amountPiastres}`);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
