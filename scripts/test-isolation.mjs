import { createRequire } from "node:module";
import { MongoMemoryServer } from "mongodb-memory-server";
const require = createRequire(import.meta.url);

const mem = await MongoMemoryServer.create();
process.env.MONGODB_URI = mem.getUri();

const { connect, disconnect } = require("../dist/db.js");
const { M } = require("../dist/models.js");
const { runAs } = require("../dist/tenant.js");

await connect();

const admin = { tenantId: null, userId: "test", role: "platform_admin" };
const results = [];
const check = (name, pass, detail) => { results.push({ name, pass, detail }); };

const a = await runAs(admin, () => M.Tenant.create({ name: "A", slug: "a" }));
const b = await runAs(admin, () => M.Tenant.create({ name: "B", slug: "b" }));
const ctxA = { tenantId: String(a._id), userId: "u-a", role: "teacher" };
const ctxB = { tenantId: String(b._id), userId: "u-b", role: "teacher" };

const courseA = await runAs(ctxA, () => M.Course.create({ title: "كورس أ", price: 100, published: true, chapters: [], units: [], lessons: [] }));
const courseB = await runAs(ctxB, () => M.Course.create({ title: "كورس ب", price: 200, published: true, chapters: [], units: [], lessons: [] }));
const studentB = await runAs(ctxB, () => M.Student.create({ name: "طالب ب" }));
const invB = await runAs(ctxB, () => M.Invoice.create({ studentId: studentB._id, title: "فاتورة ب", amount: 200, status: "paid" }));
const examB = await runAs(ctxB, () => M.Exam.create({ courseId: courseB._id, scope: "lesson", title: "امتحان ب", questions: [] }));

check("A لا يقرأ كورس B بالـ id المباشر", (await runAs(ctxA, () => M.Course.findById(courseB._id))) === null);
check("A لا يقرأ فاتورة B", (await runAs(ctxA, () => M.Invoice.findById(invB._id))) === null);
check("A لا يقرأ طالب B", (await runAs(ctxA, () => M.Student.findById(studentB._id))) === null);
check("A لا يقرأ امتحان B", (await runAs(ctxA, () => M.Exam.findById(examB._id))) === null);
check("عدّ الكورسات عند A = ١", (await runAs(ctxA, () => M.Course.countDocuments({}))) === 1);
check("بحث A لا يرجّع كورس B", (await runAs(ctxA, () => M.Course.find({ title: /ب/ }))).length === 0);

let mismatch = "";
try { await runAs(ctxA, () => M.Course.create({ tenantId: b._id, title: "تسريب", chapters: [], units: [], lessons: [] })); }
catch (e) { mismatch = e.message.split(":")[0]; }
check("A لا ينشئ مستند باسم B", mismatch === "TENANT_MISMATCH", mismatch);

let noCtx = "";
try { await M.Course.find({}); } catch (e) { noCtx = e.message; }
check("استعلام بدون سياق مرفوض", noCtx === "TENANT_CONTEXT_MISSING", noCtx);

check("الأدمن العام يرى المستأجرين", (await runAs(admin, () => M.Course.countDocuments({}))) >= 2);

await runAs(ctxA, () => M.Course.updateOne({ _id: courseB._id }, { $set: { title: "مُعدّل" } }));
const after = await runAs(ctxB, () => M.Course.findById(courseB._id).lean());
check("A لا يعدّل كورس B", after?.title === "كورس ب", after?.title);

await runAs(ctxA, () => M.Course.deleteOne({ _id: courseB._id }));
check("A لا يحذف كورس B", (await runAs(ctxB, () => M.Course.findById(courseB._id))) !== null);

const agg = await runAs(ctxA, () => M.Course.aggregate([{ $group: { _id: "$tenantId", n: { $sum: 1 } } }]));
check("التجميع محصور بمستأجر واحد", agg.length === 1 && String(agg[0]._id) === String(a._id), JSON.stringify(agg));

const failed = results.filter((r) => !r.pass);
console.log("\n=== عزل المستأجرين ===");
results.forEach((r) => console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}${r.detail ? "  [" + r.detail + "]" : ""}`));
console.log(`\n${results.length - failed.length}/${results.length} passed`);
await disconnect(); await mem.stop();
process.exit(failed.length ? 1 : 0);
