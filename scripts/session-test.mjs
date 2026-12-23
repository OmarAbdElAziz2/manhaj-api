
// باسورد حسابات الاختبار من البيئة — مش في الريبو
const QA_PASS = process.env.QA_PASSWORD || "set-me-in-env";
const BASE = "http://localhost:4140";
const jars = { T: "", S: "", A: "" };
const RUN = Math.random().toString(36).slice(2, 7);
async function call(jar, path, method = "GET", body) {
  const res = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...(jars[jar] ? { cookie: jars[jar] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get("set-cookie"); if (sc) jars[jar] = sc.split(";")[0];
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
let pass = 0, fail = 0;
const check = (n, c, d = "") => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"}  ${n}${d ? "  [" + d + "]" : ""}`); };

let r = await call("T", "/api/v1/auth/signup", "POST", { role: "teacher", name: "أ. س", email: `st-${RUN}@test.dev`, password: QA_PASS, tenantSlug: `st-${RUN}`, academyName: "أكاديمية الجلسات" });
const teacherTok = r.json.token;
check("teacher signup", r.status === 200);
r = await call("S", "/api/v1/auth/signup", "POST", { role: "student", name: "طالب", email: `ss-${RUN}@test.dev`, password: QA_PASS, tenantSlug: `st-${RUN}` });
check("student signup", r.status === 200);
const studentUid = r.json.userId;
const studentTok = r.json.token;

// token works
let ok1 = await fetch(BASE + "/api/v1/tenant", { headers: { authorization: "Bearer " + studentTok } });
check("student token works before logout", ok1.status === 200, String(ok1.status));
// logout revokes the current session
let lo = await fetch(BASE + "/api/v1/auth/logout", { method: "POST", headers: { authorization: "Bearer " + studentTok } });
check("logout 200", lo.status === 200, String(lo.status));
let after = await fetch(BASE + "/api/v1/tenant", { headers: { authorization: "Bearer " + studentTok } });
check("token rejected right after logout", after.status === 401, String(after.status));

// second device, then teacher revokes ALL sessions for that user
r = await call("S", "/api/v1/auth/login", "POST", { email: `ss-${RUN}@test.dev`, password: QA_PASS });
const dev2 = r.json.token;
check("second device logged in", r.status === 200);
let ok2 = await fetch(BASE + "/api/v1/tenant", { headers: { authorization: "Bearer " + dev2 } });
check("second device works", ok2.status === 200, String(ok2.status));
r = await call("T", "/api/v1/sessions/revoke-all", "POST", { userId: studentUid });
check("teacher revokes all sessions of a student", r.status === 200 && r.json.revoked >= 1, `${r.status} revoked=${r.json.revoked}`);
let ok3 = await fetch(BASE + "/api/v1/tenant", { headers: { authorization: "Bearer " + dev2 } });
check("second device token rejected after revoke-all", ok3.status === 401, String(ok3.status));
// student cannot revoke sessions at all
r = await call("S", "/api/v1/auth/login", "POST", { email: `ss-${RUN}@test.dev`, password: QA_PASS });
const dev3 = r.json.token;
const rr = await fetch(BASE + "/api/v1/sessions/revoke-all", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + dev3 }, body: JSON.stringify({ userId: studentUid }) });
check("student cannot call revoke-all", rr.status === 403, String(rr.status));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
