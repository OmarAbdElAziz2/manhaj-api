import { M } from "./models";
import { runAs } from "./tenant";
import { connect } from "./db";

export async function runIsolationTest() {
  let step = 'start';
  const results: { name: string; pass: boolean; detail?: string }[] = [];
  try {
  await connect();
  const admin = { tenantId: null, userId: "test", role: "platform_admin" as const };

  step = 'create-tenant-a';
  const a = await runAs(admin, () => M.Tenant.create({ name: "Tenant A", slug: `a-${Date.now()}`, plan: "pro" }));
  const b = await runAs(admin, () => M.Tenant.create({ name: "Tenant B", slug: `b-${Date.now()}`, plan: "pro" }));
  const ctxA = { tenantId: String(a._id), userId: "u-a", role: "teacher" as const };
  const ctxB = { tenantId: String(b._id), userId: "u-b", role: "teacher" as const };

  step = 'create-course-a';
  const courseA = await runAs(ctxA, () => M.Course.create({ title: "كورس أ", price: 100, published: true, chapters: [], units: [], lessons: [] }));
  const courseB = await runAs(ctxB, () => M.Course.create({ title: "كورس ب", price: 200, published: true, chapters: [], units: [], lessons: [] }));
  const studentA = await runAs(ctxA, () => M.Student.create({ name: "طالب أ" }));
  const studentB = await runAs(ctxB, () => M.Student.create({ name: "طالب ب" }));
  step = 'create-invoice-b';
  const invB = await runAs(ctxB, () => M.Invoice.create({ studentId: studentB._id, title: "فاتورة ب", amount: 200, status: "paid" }));
  const examB = await runAs(ctxB, () => M.Exam.create({ courseId: courseB._id, scope: "lesson", title: "امتحان ب", questions: [] }));

  const readCourseB = await runAs(ctxA, () => M.Course.findById(courseB._id));
  results.push({ name: "A لا يقرأ كورس B بالـ id", pass: readCourseB === null });

  const readInvB = await runAs(ctxA, () => M.Invoice.findById(invB._id));
  results.push({ name: "A لا يقرأ فاتورة B", pass: readInvB === null });

  const readStudentB = await runAs(ctxA, () => M.Student.findById(studentB._id));
  results.push({ name: "A لا يقرأ طالب B", pass: readStudentB === null });

  const readExamB = await runAs(ctxA, () => M.Exam.findById(examB._id));
  results.push({ name: "A لا يقرأ امتحان B", pass: readExamB === null });

  const countA = await runAs(ctxA, () => M.Course.countDocuments({}));
  results.push({ name: "عدّ الكورسات عند A = ١ فقط", pass: countA === 1, detail: `count=${countA}` });

  const searchB = await runAs(ctxA, () => M.Course.find({ title: /ب/ }));
  results.push({ name: "بحث A لا يرجّع كورس B", pass: (searchB as any[]).length === 0, detail: `n=${(searchB as any[]).length}` });

  let mismatch = "";
  try {
    await runAs(ctxA, () => M.Course.create({ tenantId: b._id, title: "تسريب", price: 0, chapters: [], units: [], lessons: [] }));
  } catch (e: any) { mismatch = String(e.message).split(":")[0]; }
  results.push({ name: "A لا ينشئ مستند باسم B", pass: mismatch === "TENANT_MISMATCH", detail: mismatch });

  let noCtx = "";
  try { await M.Course.find({}); } catch (e: any) { noCtx = e.message; }
  results.push({ name: "استعلام بدون سياق مرفوض", pass: noCtx === "TENANT_CONTEXT_MISSING", detail: noCtx });

  const all = await runAs(admin, () => M.Course.countDocuments({}));
  results.push({ name: "الأدمن العام يرى المستأجرين", pass: all >= 2, detail: `count=${all}` });

  await runAs(ctxA, () => M.Course.updateOne({ _id: courseB._id }, { $set: { title: "مُعدّل" } }));
  const checkB = await runAs(ctxB, () => M.Course.findById(courseB._id).lean());
  results.push({ name: "A لا يعدّل كورس B", pass: (checkB as any)?.title === "كورس ب" });

  await runAs(ctxA, () => M.Course.deleteOne({ _id: courseB._id }));
  const stillThere = await runAs(ctxB, () => M.Course.findById(courseB._id));
  results.push({ name: "A لا يحذف كورس B", pass: stillThere !== null });

  const agg = await runAs(ctxA, () => M.Course.aggregate([{ $group: { _id: "$tenantId", n: { $sum: 1 } } }])) as any[];
  results.push({ name: "التجميع محصور بمستأجر واحد", pass: agg.length === 1 && String(agg[0]._id) === String(a._id), detail: JSON.stringify(agg) });

  await runAs(admin, () => M.Course.deleteMany({ _id: { $in: [courseA._id, courseB._id] } }));
  await runAs(admin, () => M.Student.deleteMany({ _id: { $in: [studentA._id, studentB._id] } }));
  await runAs(admin, () => M.Invoice.deleteMany({ _id: invB._id }));
  await runAs(admin, () => M.Exam.deleteMany({ _id: examB._id }));
  await runAs(admin, () => M.Tenant.deleteMany({ _id: { $in: [a._id, b._id] } }));

  } catch (e: any) {
    return Response.json({ ok: false, step, error: String(e?.message || e) }, { status: 500 });
  }
  const failed = results.filter((r) => !r.pass);
  return Response.json({ ok: failed.length === 0, passed: results.length - failed.length, failed: failed.length, results }, { status: failed.length ? 500 : 200 });
}
