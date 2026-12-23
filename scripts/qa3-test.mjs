
// باسورد حسابات الاختبار من البيئة — مش في الريبو
const QA_PASS = process.env.QA_PASSWORD || "set-me-in-env";
const BASE = "http://localhost:4160";
const jars = { T: "", S: "" };
const RUN = Math.random().toString(36).slice(2, 7);
async function call(jar, path, method = "GET", body) {
  const res = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...(jars[jar] ? { cookie: jars[jar] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get("set-cookie"); if (sc) jars[jar] = sc.split(";")[0];
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
let pass = 0, fail = 0;
const check = (n, c, d = "") => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${d ? "  [" + d + "]" : ""}`); };

let r = await call("T", "/api/v1/auth/signup", "POST", { role: "teacher", name: "أ. ث", email: `q3-${RUN}@test.dev`, password: QA_PASS, tenantSlug: `q3-${RUN}`, academyName: "أكاديمية ٣" });
check("teacher signup", r.status === 200);
r = await call("T", "/api/v1/courses", "POST", { title: "كورس كود", price: 10, published: true });
const courseId = r.json.course?._id;
r = await call("T", "/api/v1/students", "POST", { name: "طالب ث", email: `q3s-${RUN}@test.dev` });
const studentId = r.json.student?.id;
check("student created", !!studentId, String(r.status));

// unknown subpath under /students must be 404, not student data
for (const sub of ["revoke", "whatever", "delete-all"]) {
  const rr = await call("T", `/api/v1/students/${studentId}/${sub}`, "POST", {});
  check(`POST /students/:id/${sub} → 404`, rr.status === 404 && !rr.json.student, `${rr.status} ${rr.json.error || ""}`);
}
const rg = await call("T", `/api/v1/students/${studentId}/revoke`, "GET");
check("GET /students/:id/revoke → 404", rg.status === 404, String(rg.status));
const rp = await call("T", `/api/v1/students/${studentId}`, "GET");
check("plain student read still works", rp.status === 200 && !!rp.json.student, String(rp.status));

// code with symbols AND a bad label: the message must be about the code
r = await call("T", "/api/v1/access-codes", "POST", { code: "@@@###", label: "", scope: "all" });
check("symbols reported even with a bad label", r.status === 400 && r.json.error === "INVALID_CODE", `${r.status} ${r.json.error}`);

// consumed code: full
r = await call("T", "/api/v1/access-codes", "POST", { code: `FULL${RUN.slice(0,4)}`, label: "كود حد واحد", scope: "all", usageCap: 1 });
check("code with cap 1 created", r.status === 201, String(r.status));
const code = r.json.code?.code;
r = await call("S", "/api/v1/access/redeem", "POST", { code, name: "طالب أول" });
check("first redeem succeeds", r.status === 200, String(r.status));
const r2 = await call("S", "/api/v1/access/redeem", "POST", { code, name: "طالب تاني" });
check("second redeem returns CODE_FULL 409", r2.status === 409 && r2.json.error === "CODE_FULL", `${r2.status} ${r2.json.error}`);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
