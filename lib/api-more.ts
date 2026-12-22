import { M } from "./models";
import { inTenant, ok, err, needRole, isId, type Ctx } from "./api-core";
import { recordVersion } from "./memory";
import { recordSale } from "./money";

export async function listExams(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const u = ctx.user!;
    const courseId = ctx.query.get("courseId");
    const exams = await M.Exam.find(courseId ? { courseId } : {}).lean() as any[];
    const attempts = await M.ExamAttempt.find({}).lean();
    // الطالب وولي الأمر مبيشوفوش الإجابات الصح ولا الأسئلة نفسها — بس بيانات الامتحان
    if (u.role === "student" || u.role === "parent") {
      const safe = exams.map((e) => ({
        _id: e._id, courseId: e.courseId, scope: e.scope, scopeId: e.scopeId, title: e.title,
        durationMin: e.durationMin, published: e.published, version: e.version, shuffle: e.shuffle,
        questionCount: (e.questions || []).length,
      }));
      return ok({ exams: safe, attempts });
    }
    return ok({ exams, attempts });
  });
}

export async function createExam(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const { courseId, scope, scopeId, title, questions, durationMin } = ctx.body;
    if (!["lesson", "unit", "chapter"].includes(scope)) return err("INVALID_SCOPE");
    const cleanTitle = String(title || "").trim();
    if (!cleanTitle) return err("TITLE_REQUIRED", 400, { fields: { title: "اكتب عنوان الامتحان." }, hint: "عنوان الامتحان مطلوب." });
    if (cleanTitle.length > 150) return err("INVALID_INPUT", 400, { fields: { title: "العنوان أطول من ١٥٠ حرف." }, hint: "عنوان الامتحان طويل أوي." });
    const dur = durationMin === undefined || durationMin === null || durationMin === "" ? 20 : Number(durationMin);
    if (!Number.isFinite(dur) || dur < 1 || dur > 600) return err("INVALID_INPUT", 400, { fields: { durationMin: "المدة بين دقيقة و٦٠٠ دقيقة." }, hint: "مدة الامتحان مش منطقية." });
    const qsIn = Array.isArray(questions) ? questions : [];
    for (const q of qsIn) {
      const pts = Number(q?.points ?? 1);
      if (!Number.isFinite(pts) || pts < 0 || pts > 100) return err("INVALID_INPUT", 400, { fields: { questions: "درجة كل سؤال لازم تكون بين ٠ و١٠٠." }, hint: "فيه سؤال بدرجة غير صحيحة." });
      if (q?.type === "mcq" && (!Array.isArray(q?.choices) || q.choices.length < 2)) return err("INVALID_INPUT", 400, { fields: { questions: "سؤال الاختيار لازم يكون له اختيارين على الأقل." }, hint: "سؤال اختيار من متعدد ناقص اختيارات." });
      const ans = Number(q?.answer ?? 0);
      if (q?.type === "mcq" && (!Number.isInteger(ans) || ans < 0 || ans >= (q.choices || []).length)) return err("INVALID_INPUT", 400, { fields: { questions: "الإجابة الصحيحة لازم تكون واحدة من الاختيارات." }, hint: "الإجابة الصحيحة مش ضمن الاختيارات." });
    }
    const course = await M.Course.findById(courseId);
    if (!course) return err("COURSE_NOT_FOUND", 404);
    const valid =
      scope === "lesson" ? course.lessons.some((l: any) => String(l._id) === String(scopeId)) :
      scope === "unit" ? course.units.some((u: any) => String(u._id) === String(scopeId)) :
      course.chapters.some((ch: any) => String(ch._id) === String(scopeId));
    if (!valid) return err("SCOPE_NOT_IN_COURSE", 409);
    const dupE: any = await (M.Exam as any).findOne({
      courseId, scope, scopeId, title: String(title || "").trim(),
      createdAt: { $gte: new Date(Date.now() - 60000) },
    }).lean();
    if (dupE) return err("EXAM_DUPLICATE", 409, { hint: "الامتحان ده اتعمل بالفعل — استنى لحظة أو عدّل العنوان.", examId: String(dupE._id) });
    const exam = await M.Exam.create({ courseId, scope, scopeId, title: cleanTitle, questions: qsIn, durationMin: dur, shuffle: !!ctx.body.shuffle, tabSwitchBlock: ctx.body.tabSwitchBlock !== false });
    await recordVersion(ctx, {
      entityType: "exam", entityId: exam._id, courseId,
      before: null,
      after: { title: exam.title, questions: (exam.questions || []).map((q: any) => ({ type: q.type, text: q.text, choices: q.choices, answer: q.answer, points: q.points })), durationMin: exam.durationMin },
      summary: `إنشاء امتحان «${String(exam.title || "")}» بعدد ${(exam.questions || []).length} سؤال`,
      summaryEn: `Exam "${String(exam.title || "")}" created with ${(exam.questions || []).length} question(s)`,
      op: "create",
    });
    return ok({ exam }, 201);
  });
}

export async function publishExam(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const exam = await M.Exam.findById(id);
    if (!exam) return err("NOT_FOUND", 404);
    const bump = !!ctx.body.newVersion;
    if (exam.published && bump) {
      const beforeQ = (exam.questions || []).map((q: any) => ({ type: q.type, text: q.text, choices: q.choices, answer: q.answer, points: q.points }));
      exam.version += 1; exam.published = false; await exam.save();
      await recordVersion(ctx, {
        entityType: "exam", entityId: exam._id, courseId: exam.courseId,
        before: { title: exam.title, questions: beforeQ, version: exam.version - 1 },
        after: { title: exam.title, questions: beforeQ, version: exam.version },
        summary: `إصدار جديد للامتحان «${String(exam.title || "")}» — نسخة ${exam.version}`,
        summaryEn: `New version of exam "${String(exam.title || "")}" — version ${exam.version}`,
      });
      return ok({ exam, bumped: true });
    }
    exam.published = true; await exam.save();
    return ok({ exam });
  });
}

export async function submitAttempt(ctx: Ctx, examId: string) {
  return inTenant(ctx, async () => {
    const u = ctx.user!;
    if (u.role !== "student") return err("FORBIDDEN", 403);
    const exam = await M.Exam.findById(examId);
    if (!exam || !exam.published) return err("EXAM_NOT_AVAILABLE", 404);
    const student = await M.User.findById(u.userId).lean() as any;
    const answers: any[] = ctx.body.answers ?? [];
    let score = 0, maxScore = 0, essayPending = 0;
    exam.questions.forEach((q: any, i: number) => {
      maxScore += q.points ?? 1;
      if (q.type === "essay") { essayPending += 1; return; }
      const a = answers.find((x: any) => Number(x.qIndex) === i);
      if (a && Number(a.value) === Number(q.answer)) score += q.points ?? 1;
    });
    const attempt = await M.ExamAttempt.create({
      examId: exam._id, studentId: student.studentId, examVersion: exam.version,
      answers, score, maxScore, gradedAt: new Date(), status: essayPending ? "pending_review" : "graded",
    });
    return ok({ attempt, score, maxScore, essayPending });
  });
}

export async function watch(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const u = ctx.user!;
    if (u.role !== "student") return err("FORBIDDEN", 403);
    const user = await M.User.findById(u.userId).lean() as any;
    const { lessonId, positionSec, watchedSec, completed } = ctx.body;
    // معرّف مش ObjectId صالح = طلب غلط (400) مش 500 ولا no-op صامت
    if (!isId(lessonId)) return err("INVALID_LESSON_ID", 400, { hint: "lessonId لازم يكون معرّف الدرس الكامل (٢٤ حرف)." });
    if (ctx.body?.courseId && !isId(ctx.body.courseId)) return err("INVALID_COURSE_ID", 400, { hint: "courseId لازم يكون معرّف الكورس الكامل (٢٤ حرف)." });
    // تسجيل المشاهدة idempotent: إعادة الطلب على نفس الدرس مش المفروض تكسر التقدم
    try {
      await M.WatchEvent.findOneAndUpdate(
        { studentId: user.studentId, lessonId },
        { $set: { positionSec, watchedSec, completed: !!completed } },
        { upsert: true, new: true }
      );
    } catch {
      try { await M.WatchEvent.create({ studentId: user.studentId, lessonId, positionSec, watchedSec, completed: !!completed }); } catch {}
    }
    if (completed) {
      // تعليم الدرس كمكتمل: أي درس مش لازم يكسر التقدم — درس من غير وحدة (unitId) أو
      // درس مش لاقي الكورس بيتخطى بهدوء بدل ما يرجّع 500
      try {
        const course: any = await M.Course.findOne({ "lessons._id": lessonId });
        const lesson: any = course ? (course.lessons as any).id(lessonId) : null;
        if (course && lesson) {
          const unit: any = lesson.unitId ? (course.units as any).id(lesson.unitId) : null;
          const enr: any = await M.Enrollment.findOne({ studentId: user.studentId, courseId: course._id }).lean();
          if (enr) {
            // $addToSet مباشرة على القاعدة: مفيش فاليديشن على المستند، ومفيش تكرار
            await M.Enrollment.updateOne(
              { _id: enr._id },
              { $addToSet: { completedLessons: lessonId } }
            );
            const fresh: any = await M.Enrollment.findById(enr._id).lean();
            const done: string[] = (fresh?.completedLessons || []).map((x: any) => String(x));
            const unitLessons = lesson.unitId
              ? (course.lessons as any).filter((l: any) => String(l.unitId) === String(lesson.unitId))
              : [lesson];
            const doneInUnit = unitLessons.filter((l: any) => done.some((x: any) => String(x) === String(l._id))).length;
            enr.completedLessons = done;
            enr.progressPct = Math.round((done.length / Math.max(1, (course.lessons || []).length)) * 100);
            await M.Enrollment.updateOne({ _id: enr._id }, { $set: { progressPct: enr.progressPct } });
            let issued = 0;
            let issueError: string | null = null;
            if (enr.progressPct >= 100) {
              const { autoIssueForCourse, lastAutoIssueError } = await import("./certificates");
              issued = await autoIssueForCourse(String(u.tenantId), String(user.studentId), String(course._id));
              issueError = lastAutoIssueError;
            }
            return ok({ progressPct: enr.progressPct, unitDone: doneInUnit, unitTotal: unitLessons.length, unit: unit?.title ?? null, certificatesIssued: issued, certIssueError: issueError });
          }
        }
      } catch (e) {
        // المشاهدة اتسجلت فوق؛ التقدم مايتكسرش عشان خطأ في الحساب
        return ok({ recorded: true, progressError: String((e as any)?.message || e).slice(0, 180) });
      }
    }
    return ok({ recorded: true });
  });
}

export async function analytics(ctx: Ctx, scope: string, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const course = await M.Course.findById(id).lean() as any;
    if (!course) return err("NOT_FOUND", 404);
    const events = await M.WatchEvent.find({}).lean() as any[];
    const byLesson = new Map<string, any[]>();
    events.forEach((e) => {
      const k = String(e.lessonId);
      byLesson.set(k, [...(byLesson.get(k) ?? []), e]);
    });
    const lessonStats = (course.lessons as any[]).map((l) => {
      const evs = byLesson.get(String(l._id)) ?? [];
      const dur = l.durationSec || 1;
      const unique = new Set(evs.map((e) => String(e.studentId))).size;
      const total = evs.reduce((n, e) => n + (e.watchedSec || 0), 0);
      const avg = evs.length ? Math.round((evs.reduce((n, e) => n + Math.min(1, (e.watchedSec || 0) / dur), 0) / evs.length) * 100) : 0;
      const buckets = Array.from({ length: 10 }, (_, i) => evs.filter((e) => (e.watchedSec || 0) / dur > i / 10).length);
      const pct = buckets.map((b) => (evs.length ? Math.round((b / evs.length) * 100) : 0));
      let dropAt = 0, dropVal = 0;
      for (let i = 1; i < pct.length; i++) if (pct[i - 1] - pct[i] > dropVal) { dropVal = pct[i - 1] - pct[i]; dropAt = i; }
      const secAt = Math.round((dropAt * dur) / 10);
      return {
        lessonId: String(l._id), title: l.title, unitId: String(l.unitId),
        views: evs.length, uniqueViewers: unique, totalWatchMin: Math.round(total / 60), avgCompletion: avg,
        dropAtLabel: `${Math.floor(secAt / 60)}:${String(secAt % 60).padStart(2, "0")}`, dropPercent: dropVal, curve: pct,
      };
    });
    const rollup = (course.chapters as any[]).map((ch) => {
      const units = (course.units as any[]).filter((u) => String(u.chapterId) === String(ch._id)).map((u) => {
        const ls = lessonStats.filter((s) => s.unitId === String(u._id));
        return { unitId: String(u._id), title: u.title, views: ls.reduce((n, s) => n + s.views, 0), avg: ls.length ? Math.round(ls.reduce((n, s) => n + s.avgCompletion, 0) / ls.length) : 0 };
      });
      return { chapterId: String(ch._id), title: ch.title, views: units.reduce((n, u) => n + u.views, 0), avg: units.length ? Math.round(units.reduce((n, u) => n + u.avg, 0) / units.length) : 0, units };
    });
    const attempts = await M.ExamAttempt.find({}).lean();
    const exams = await M.Exam.find({ courseId: id }).lean();
    const examStats = exams.map((e: any) => {
      const list = attempts.filter((a: any) => String(a.examId) === String(e._id));
      return { examId: String(e._id), title: e.title, scope: e.scope, attempts: list.length, avg: list.length ? Math.round(list.reduce((n: number, a: any) => n + (a.score / Math.max(1, a.maxScore)) * 100, 0) / list.length) : 0 };
    });
    const payments = await M.Payment.find({ status: "paid" }).lean() as any[];
    return ok({ lessonStats, rollup, examStats, revenue: payments.reduce((n, p) => n + (p.amount || 0), 0) });
  });
}

export async function paymentIntent(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const u = ctx.user!;
    const { courseId, method } = ctx.body;
    const course = await M.Course.findById(courseId);
    if (!course) return err("COURSE_NOT_FOUND", 404);
    const user = await M.User.findById(u.userId).lean() as any;
    const key = `${u.tenantId}:${user.studentId}:${courseId}:${Date.now()}`;
    const payment = await M.Payment.create({ studentId: user.studentId, courseId, amount: course.price, method, status: "pending", reference: `SIM-${Date.now()}`, idempotencyKey: key });
    return ok({ payment, note: "محاكاة: التحصيل الحقيقي بيتفعّل بمفاتيح التاجر عبر adapter" });
  });
}

/** طلبات الدفع في الأكاديمية: المدرس بيشوف المعلّق والمدفوع، الطالب بيشوف بتاعه */
export async function listPayments(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const u = ctx.user!;
    if (u.role === "teacher" || u.role === "platform_admin") {
      const list: any[] = await M.Payment.find({}).sort({ createdAt: -1 }).limit(200).lean() as any;
      const courseIds = Array.from(new Set(list.map((p) => String(p.courseId))));
      const studentIds = Array.from(new Set(list.map((p) => String(p.studentId))));
      const courses: any[] = courseIds.length ? await M.Course.find({ _id: { $in: courseIds } }).lean() as any : [];
      const students: any[] = studentIds.length ? await M.Student.find({ _id: { $in: studentIds } }).lean() as any : [];
      const cMap = new Map(courses.map((c) => [String(c._id), c.title]));
      const sMap = new Map(students.map((s) => [String(s._id), s.name]));
      return ok({
        payments: list.map((p) => ({
          id: String(p._id), status: p.status, amount: p.amount, method: p.method,
          reference: p.reference, createdAt: p.createdAt,
          courseId: String(p.courseId), courseTitle: cMap.get(String(p.courseId)) || "كورس",
          studentName: sMap.get(String(p.studentId)) || "طالب",
        })),
        pending: list.filter((p) => p.status === "pending").length,
      });
    }
    const user: any = await M.User.findById(u.userId).lean();
    const list: any[] = user?.studentId ? await M.Payment.find({ studentId: user.studentId }).sort({ createdAt: -1 }).lean() as any : [];
    return ok({ payments: list.map((p) => ({ id: String(p._id), status: p.status, amount: p.amount, courseId: String(p.courseId), createdAt: p.createdAt })), pending: list.filter((p) => p.status === "pending").length });
  });
}

export async function confirmPayment(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const p = await M.Payment.findById(ctx.body.paymentId);
    if (!p) return err("NOT_FOUND", 404);
    if (p.status === "paid") return ok({ already: true });
    p.status = "paid"; await p.save();
    await M.Invoice.create({ studentId: p.studentId, title: "اشتراك كورس", amount: p.amount, status: "paid" });
    await M.Enrollment.findOneAndUpdate(
      { studentId: p.studentId, courseId: p.courseId },
      { $set: { paid: true }, $setOnInsert: { progressPct: 0, completedLessons: [] } },
      { upsert: true });
    const money = await recordSale(ctx.user!.tenantId!, p._id, p.amount, "بيع كورس");
    return ok({ payment: p, wallet: { net: money.net / 100, commission: money.commission / 100 } });
  });
}

export async function redeemVoucher(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const u = ctx.user!;
    const user = await M.User.findById(u.userId).lean() as any;
    const v = await M.Voucher.findOneAndUpdate({ code: ctx.body.code, used: false }, { $set: { used: true, usedBy: user.studentId } }, { new: true });
    if (!v) return err("VOUCHER_INVALID_OR_USED", 409);
    await M.Invoice.create({ studentId: user.studentId, title: `كوبون ${v.code}`, amount: v.value, status: "paid" });
    await M.Enrollment.findOneAndUpdate({ studentId: user.studentId, courseId: v.courseId },
      { $set: { paid: true }, $setOnInsert: { progressPct: 0, completedLessons: [] } }, { upsert: true });
    return ok({ voucher: v, courseId: v.courseId });
  });
}

export async function parentsAction(action: string, ctx: Ctx) {
  return inTenant(ctx, async () => {
    const u = ctx.user!;
    if (action === "code") {
      if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
      const code = `PRT-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const link = await M.ParentLink.create({ studentId: ctx.body.studentId, code });
      return ok({ code: link.code });
    }
    if (action === "children") {
      if (u.role !== "parent") return err("FORBIDDEN", 403);
      const user = await M.User.findById(u.userId).lean() as any;
      const links = await M.ParentLink.find({ parentId: user.parentId }).lean() as any[];
      const ids = links.map((l) => l.studentId);
      const children = await M.Student.find({ _id: { $in: ids } }).lean();
      const enrollments = await M.Enrollment.find({ studentId: { $in: ids } }).lean();
      const attempts = await M.ExamAttempt.find({ studentId: { $in: ids } }).lean();
      const invoices = await M.Invoice.find({ studentId: { $in: ids } }).lean();
      return ok({ children, enrollments, attempts, invoices });
    }
    if (action === "report") {
      if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
      const { studentId, body, channel } = ctx.body;
      const link = await M.ParentLink.findOne({ studentId }).lean() as any;
      if (!link) return err("NO_PARENT_LINKED", 409);
      await M.Parent.updateOne({ _id: link.parentId }, { $push: { messages: { from: "teacher", text: body, at: new Date(), read: false } } });
      const rep = await M.Report.create({ studentId, parentId: link.parentId, channel: channel ?? "inapp", body, sentAt: new Date() });
      return ok({ report: rep });
    }
    return err("UNKNOWN_PARENT_ACTION", 404);
  });
}

export async function adminOverview(ctx: Ctx) {
  await inTenant(ctx, async () => null);
  if (!ctx.user || ctx.user.role !== "platform_admin") return err("FORBIDDEN", 403);
  return inTenant(ctx, async () => {
    // تجميع على مستوى القاعدة مرة واحدة بدل ٣ استعلامات لكل أكاديمية (كان N+1)
    const [tenants, studentAgg, courseAgg, payAgg] = await Promise.all([
      M.Tenant.find({}).lean() as any,
      (M.Student as any).aggregate([{ $group: { _id: "$tenantId", n: { $sum: 1 } } }]) as any,
      (M.Course as any).aggregate([{ $group: { _id: "$tenantId", n: { $sum: 1 } } }]) as any,
      (M.Payment as any).aggregate([
        { $match: { status: "paid" } },
        { $group: { _id: "$tenantId", total: { $sum: "$amount" } } },
      ]) as any,
    ]) as [any[], any[], any[], any[]];
    const toMap = (rows: any[]) => {
      const m: Record<string, number> = {};
      for (const r of rows) if (r?._id) m[String(r._id)] = Number(r.n ?? r.total ?? 0);
      return m;
    };
    const studentMap = toMap(studentAgg);
    const courseMap = toMap(courseAgg);
    const payMap = toMap(payAgg);
    const out = tenants.map((t: any) => ({
      tenant: t,
      students: studentMap[String(t._id)] || 0,
      courses: courseMap[String(t._id)] || 0,
      revenue: payMap[String(t._id)] || 0,
    }));
    return ok({ tenants: out });
  });
}
