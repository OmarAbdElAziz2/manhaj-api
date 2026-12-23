
// باسورد حسابات الاختبار من البيئة — مش في الريبو
const QA_PASS = process.env.QA_PASSWORD || "set-me-in-env";
const BASE = "http://localhost:4193";
const jars = { T: "", S: "" };
const RUN = Math.random().toString(36).slice(2, 7);
async function call(jar, path, method = "GET", body) {
  const res = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...(jars[jar] ? { cookie: jars[jar] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get("set-cookie"); if (sc) jars[jar] = sc.split(";")[0];
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
let pass = 0, fail = 0;
const check = (n, c, d = "") => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${d ? "  [" + d + "]" : ""}`); };
let r = await call("T", "/api/v1/auth/signup", "POST", { role: "teacher", name: "أ. مسح", email: `sw-${RUN}@test.dev`, password: QA_PASS, tenantSlug: `sw-${RUN}`, academyName: "أكاديمية المسح" });
check("teacher signup", r.status === 200);
r = await call("T", "/api/v1/courses", "POST", { title: "كورس المسح", price: 100, published: true });
const courseId = r.json.course?._id;
const lessonId = r.json.course?.lessons?.[0]?._id;
r = await call("S", "/api/v1/auth/signup", "POST", { role: "student", name: "طالب", email: `sws-${RUN}@test.dev`, password: QA_PASS, tenantSlug: `sw-${RUN}` });
const studentId = r.json.studentId;

const cases = [
  ["T", `/api/v1/lessons/${lessonId || "aaaaaaaaaaaaaaaaaaaaaaaa"}`, "PATCH", { title: "اسم جديد" }],
  ["T", `/api/v1/lessons/${lessonId || "aaaaaaaaaaaaaaaaaaaaaaaa"}`, "PUT", { title: "اسم جديد" }],
  ["T", `/api/v1/lessons/${lessonId || "aaaaaaaaaaaaaaaaaaaaaaaa"}`, "DELETE", {}],
  ["T", "/api/v1/invoices", "POST", {}],
  ["T", "/api/v1/profile", "POST", {}],
  ["T", "/api/v1/enrollments", "GET", undefined],
  ["T", "/api/v1/admin/fix-paidtotal", "GET", undefined],
  ["T", "/api/v1/admin/cleanup", "GET", undefined],
  ["T", "/api/v1/access/redeem", "GET", undefined],
  ["T", "/api/v1/students/aaaaaaaaaaaaaaaaaaaaaaaa/revoke", "POST", {}],
  ["T", "/api/v1/courses/aaaaaaaaaaaaaaaaaaaaaaaa/unknown-op", "POST", {}],
  ["T", "/api/v1/whatever/else", "GET", undefined],
];
for (const [jar, path, method, body] of cases) {
  const rr = await call(jar, path, method, body);
  const okNoData = rr.status === 404 || rr.status === 405;
  check(`${method} ${path} → 404/405 (got ${rr.status})`, okNoData, JSON.stringify(rr.json).slice(0, 60));
}
// a real mutation must still work
const upd = await call("T", `/api/v1/courses/${courseId}`, "PATCH", { price: 120 });
check("real PATCH still works", upd.status === 200 && Number(upd.json.course?.price) === 120, String(upd.status));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
