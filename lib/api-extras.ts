import { M } from "./models";
import { inTenant, ok, err, needRole, isId, type Ctx } from "./api-core";
import { recordVersion } from "./memory";
import { recordSale } from "./money";
import { createIntent } from "./api-payments";

const studentOf = async (ctx: Ctx) => {
  const u = await M.User.findById(ctx.user!.userId).lean() as any;
  return u?.studentId;
};

/* ----------------------------- الواجبات ----------------------------- */
export async function assignments(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const u = ctx.user!;
    if (u.role === "teacher") {
      const list = await M.Assignment.find({}).lean();
      const subs = await M.Submission.find({}).lean();
      const students = await M.Student.find({}).lean();
      return ok({ assignments: list, submissions: subs, students });
    }
    const sid = await studentOf(ctx);
    const list = await M.Assignment.find({}).lean();
    const subs = await M.Submission.find({ studentId: sid }).lean();
    return ok({ assignments: list, submissions: subs });
  });
}

export async function createAssignment(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const { courseId, scope, scopeId, title, instructions, dueAt, maxMark } = ctx.body;
    const cleanTitle = String(title || "").trim();
    if (!cleanTitle) return err("TITLE_REQUIRED", 400, { fields: { title: "اكتب عنوان الواجب." }, hint: "عنوان الواجب مطلوب." });
    if (cleanTitle.length > 150) return err("INVALID_INPUT", 400, { fields: { title: "العنوان أطول من ١٥٠ حرف." }, hint: "عنوان الواجب طويل أوي." });
    let mark: any = maxMark ?? 10;
    mark = Number(mark);
    if (!Number.isFinite(mark) || mark < 0 || mark > 1000) return err("INVALID_INPUT", 400, { fields: { maxMark: "الدرجة لازم تكون رقم بين ٠ و١٠٠٠." }, hint: "درجة الواجب مش رقم صحيح." });
    let due: any = null;
    if (dueAt) {
      const d = new Date(dueAt);
      if (Number.isNaN(d.getTime())) return err("INVALID_INPUT", 400, { fields: { dueAt: "التاريخ مش صحيح." }, hint: "موعد التسليم مش تاريخ صحيح." });
      due = d;
    }
    const course = await M.Course.findById(courseId);
    if (!course) return err("COURSE_NOT_FOUND", 404);
    const valid = scope === "lesson"
      ? course.lessons.some((l: any) => String(l._id) === String(scopeId))
      : course.units.some((x: any) => String(x._id) === String(scopeId));
    if (!valid) return err("SCOPE_NOT_IN_COURSE", 409);
    const dupA: any = await (M.Assignment as any).findOne({
      courseId, scope, scopeId, title: String(title || "").trim(),
      createdAt: { $gte: new Date(Date.now() - 60000) },
    }).lean();
    if (dupA) return err("ASSIGNMENT_DUPLICATE", 409, { hint: "الواجب ده اتضاف بالفعل — استنى لحظة أو عدّل العنوان.", assignmentId: String(dupA._id) });
    const a = await M.Assignment.create({ courseId, scope, scopeId, title: cleanTitle, instructions: String(instructions || "").slice(0, 4000), dueAt: due, maxMark: mark });
    await recordVersion(ctx, {
      entityType: "assignment", entityId: a._id, courseId,
      before: null,
      after: { title: a.title, instructions: a.instructions, dueAt: a.dueAt, maxMark: a.maxMark },
      summary: `إنشاء واجب «${String(a.title || "")}»`,
      summaryEn: `Assignment "${String(a.title || "")}" created`,
      op: "create",
    });
    return ok({ assignment: a }, 201);
  });
}

/** الطالب يرفع صور ورقته — التأخير بيتحسب من الموعد */
export async function submitAssignment(ctx: Ctx, id: string) {
  // GET = المدرس صاحب الواجب بيشوف تسليمات الواجب ده، POST = الطالب بيرفع ورقته، أي ميثود تانية 405
  if (ctx.method === "GET") return assignmentSubmissions(ctx, id);
  if (ctx.method !== "POST") return err("METHOD_NOT_ALLOWED", 405);
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "student")) return err("FORBIDDEN", 403);
    const a = await M.Assignment.findById(id);
    if (!a) return err("NOT_FOUND", 404);
    const sid = await studentOf(ctx);
    const late = !!(a.dueAt && Date.now() > new Date(a.dueAt).getTime());
    const sub = await M.Submission.findOneAndUpdate(
      { assignmentId: id, studentId: sid },
      { $set: { images: ctx.body.images ?? [], submittedAt: new Date(), late, status: "pending" }, $setOnInsert: { assignmentId: id, studentId: sid } },
      { upsert: true, new: true });
    return ok({ submission: sub });
  });
}

/** تسليمات واجب واحد للمدرس صاحبه — GET /assignments/:id/submissions */
export async function assignmentSubmissions(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    if (!isId(id)) return err("NOT_FOUND", 404);
    const a: any = await M.Assignment.findById(id).lean();
    if (!a) return err("NOT_FOUND", 404);
    const subs: any[] = await M.Submission.find({ assignmentId: id }).lean() as any[];
    const students: any[] = await M.Student.find({ _id: { $in: subs.map((s) => s.studentId).filter(Boolean) } })
      .select("name grade").lean() as any[];
    return ok({
      assignment: { id: String(a._id), title: a.title, dueAt: a.dueAt ?? null, maxMark: a.maxMark ?? 10 },
      submissions: subs.map((s) => ({
        id: String(s._id), assignmentId: String(s.assignmentId), studentId: String(s.studentId),
        images: s.images ?? [], submittedAt: s.submittedAt ?? null, late: !!s.late,
        status: s.status ?? "pending", mark: s.mark ?? null, comment: s.comment ?? "", gradedAt: s.gradedAt ?? null,
      })),
      students: students.map((s) => ({ id: String(s._id), name: s.name, grade: s.grade ?? "" })),
    });
  });
}

export async function gradeSubmission(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const s = await M.Submission.findById(id);
    if (!s) return err("NOT_FOUND", 404);
    s.mark = ctx.body.mark; s.comment = ctx.body.comment ?? ""; s.gradedAt = new Date(); s.status = "graded";
    await s.save();
    return ok({ submission: s });
  });
}

/* ----------------------------- بنك الأسئلة ---------------------------- */
export async function questions(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const q: any = {};
    if (ctx.query.get("subject")) q.subject = ctx.query.get("subject");
    if (ctx.query.get("grade")) q.grade = ctx.query.get("grade");
    if (ctx.query.get("lessonId")) q.lessonId = ctx.query.get("lessonId");
    if (ctx.query.get("difficulty")) q.difficulty = ctx.query.get("difficulty");
    const items = await M.Question.find(q).lean();
    return ok({ questions: items });
  });
}

export async function addQuestion(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const b = ctx.body || {};
    const text = String(b.text || "").trim();
    if (text.length < 3) return err("INVALID_INPUT", 400, { fields: { text: "اكتب نص السؤال." }, hint: "نص السؤال مطلوب." });
    if (text.length > 2000) return err("INVALID_INPUT", 400, { fields: { text: "نص السؤال أطول من ٢٠٠٠ حرف." }, hint: "قصّر نص السؤال." });
    const type = ["mcq", "tf", "essay"].includes(String(b.type)) ? String(b.type) : "mcq";
    const choices = type === "mcq" ? (Array.isArray(b.choices) ? b.choices.map((c: any) => String(c).trim().slice(0, 300)).filter(Boolean).slice(0, 8) : []) : [];
    if (type === "mcq" && choices.length < 2) return err("INVALID_INPUT", 400, { fields: { choices: "السؤال محتاج اختيارين على الأقل." }, hint: "زوّد اختيارات السؤال." });
    const answer = Number(b.answer);
    if (type === "mcq" && (!Number.isInteger(answer) || answer < 0 || answer >= choices.length)) {
      return err("INVALID_INPUT", 400, { fields: { answer: "حدد الاختيار الصح." }, hint: "الإجابة الصح لازم تكون من الاختيارات." });
    }
    const points = b.points === undefined || b.points === "" ? 1 : Number(b.points);
    if (!Number.isFinite(points) || points <= 0 || points > 100) return err("INVALID_INPUT", 400, { fields: { points: "الدرجة بين ١ و١٠٠." }, hint: "درجة السؤال مش مضبوطة." });
    const q = await M.Question.create({
      text: text.slice(0, 2000), type, choices, answer: Number.isFinite(answer) ? answer : 0, points,
      courseId: isId(b.courseId) ? b.courseId : undefined,
      lessonId: isId(b.lessonId) ? b.lessonId : undefined,
      unitId: isId(b.unitId) ? b.unitId : undefined,
      subject: b.subject !== undefined ? String(b.subject).trim().slice(0, 60) : undefined,
      grade: b.grade !== undefined ? String(b.grade).trim().slice(0, 60) : undefined,
      difficulty: b.difficulty !== undefined ? String(b.difficulty).slice(0, 20) : undefined,
      tags: Array.isArray(b.tags) ? b.tags.map((x: any) => String(x).trim().slice(0, 30)).filter(Boolean).slice(0, 10) : [],
      source: b.source !== undefined ? String(b.source).slice(0, 40) : "manual",
    });
    return ok({ question: q }, 201);
  });
}

/** بناء امتحان من البنك */
export async function examFromBank(ctx: Ctx, examId: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const exam = await M.Exam.findById(examId);
    if (!exam) return err("NOT_FOUND", 404);
    if (exam.published) return err("EXAM_LOCKED_BUMP_VERSION", 409);
    const picked = await M.Question.find({ _id: { $in: ctx.body.questionIds ?? [] } }).lean() as any[];
    if (!picked.length) return err("NO_QUESTIONS", 400);
    const beforeQ = (exam.questions || []).map((q: any) => ({ type: q.type, text: q.text, choices: q.choices, answer: q.answer, points: q.points }));
    exam.questions.push(...picked.map((q) => ({ type: q.type, text: q.text, choices: q.choices, answer: q.answer, points: q.points })) as any);
    await exam.save();
    await recordVersion(ctx, {
      entityType: "exam", entityId: exam._id, courseId: exam.courseId,
      before: { title: exam.title, questions: beforeQ, durationMin: exam.durationMin },
      after: { title: exam.title, questions: (exam.questions || []).map((q: any) => ({ type: q.type, text: q.text, choices: q.choices, answer: q.answer, points: q.points })), durationMin: exam.durationMin },
      summary: `إضافة ${picked.length} سؤال للامتحان «${String(exam.title || "")}»`,
      summaryEn: `${picked.length} question(s) added to exam "${String(exam.title || "")}"`,
    });
    return ok({ exam, added: picked.length });
  });
}

/* ------------------------------- الكوبونات ---------------------------- */
export async function coupons(ctx: Ctx) {
  return inTenant(ctx, async () => {
    // أكواد الخصم مش بيانات طالب: القراءة للمدرس/الأدمن بس
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const list: any[] = await M.Coupon.find({}).lean() as any[];
    const now = Date.now();
    // الحالة بتتحسب من التاريخ والحد، مش من علم مخزّن ممكن يقدم
    return ok({
      coupons: list.map((c) => {
        const expired = !!(c.expiresAt && new Date(c.expiresAt).getTime() < now);
        const exhausted = Number(c.usageLimit || 0) > 0 && Number(c.usedCount || 0) >= Number(c.usageLimit);
        return {
          ...c,
          expired,
          exhausted,
          usable: c.active !== false && !expired && !exhausted,
          statusLabel: c.active === false ? "متوقف" : expired ? "منتهي" : exhausted ? "خلص حدّه" : "مفعّل",
        };
      }),
    });
  });
}

/** تعديل كوبون: إيقاف/تشغيل، تغيير القيمة أو الحد أو التاريخ */
export async function updateCoupon(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    if (!isId(id)) return err("COUPON_NOT_FOUND", 404);
    const c: any = await M.Coupon.findById(id);
    if (!c) return err("COUPON_NOT_FOUND", 404);
    const b = ctx.body || {};
    if (b.active !== undefined) c.active = !!b.active;
    if (b.value !== undefined) {
      const v = Number(b.value);
      if (!Number.isFinite(v) || v <= 0) return err("COUPON_VALUE_INVALID", 400, { fields: { value: "القيمة لازم تكون أكبر من صفر." }, hint: "قيمة الخصم مش صحيحة." });
      if ((c as any).type === "percent" && v > 100) return err("COUPON_PERCENT_TOO_HIGH", 400, { fields: { value: "النسبة مابتعديش ١٠٠٪." }, hint: "نسبة الخصم أكبر من ١٠٠." });
      c.value = v;
    }
    if (b.usageLimit !== undefined) {
      const lim = Number(b.usageLimit);
      if (!Number.isFinite(lim) || lim < 1 || lim > 100000) return err("INVALID_INPUT", 400, { fields: { usageLimit: "الحد بين ١ و١٠٠٠٠٠." }, hint: "حد الاستخدام مش صحيح." });
      c.usageLimit = Math.floor(lim);
    }
    if (b.expiresAt !== undefined) {
      if (b.expiresAt === null || b.expiresAt === "") c.expiresAt = undefined;
      else {
        const d = new Date(b.expiresAt);
        if (isNaN(d.getTime())) return err("INVALID_INPUT", 400, { fields: { expiresAt: "تاريخ غير صحيح." }, hint: "تاريخ الانتهاء مش صالح." });
        c.expiresAt = d;
      }
    }
    if (b.cap !== undefined) c.cap = Number(b.cap) >= 0 ? Number(b.cap) : 0;
    await c.save();
    return ok({ coupon: c });
  });
}

/** حذف كوبون (مش بيانات محتوى) — بيوقف العمل بيه فورًا */
export async function deleteCoupon(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    if (!isId(id)) return err("COUPON_NOT_FOUND", 404);
    const c = await M.Coupon.findByIdAndDelete(id);
    if (!c) return err("COUPON_NOT_FOUND", 404);
    return ok({ deleted: true });
  });
}

export async function createCoupon(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const b = ctx.body || {};
    const type = b.type === "fixed" ? "fixed" : "percent";
    const rawValue = b.value ?? b.percent ?? b.amount ?? b.discount;
    const value = Number(rawValue);
    if (rawValue === undefined || rawValue === null || rawValue === "" || !Number.isFinite(value)) {
      return err("COUPON_VALUE_REQUIRED", 400, { hint: "لازم تحدد قيمة الخصم — نسبة أو مبلغ." });
    }
    if (value <= 0) return err("COUPON_VALUE_INVALID", 400, { hint: "قيمة الخصم لازم تكون أكبر من صفر." });
    if (type === "percent" && value > 100) return err("COUPON_PERCENT_TOO_HIGH", 400, { hint: "النسبة مابتعديش ١٠٠٪." });
    if (type === "fixed" && b.cap !== undefined && b.cap !== null && Number(b.cap) < 0) {
      return err("COUPON_CAP_INVALID", 400, { hint: "حد الخصم ميكونش بالسالب." });
    }
    const code = String(b.code || "").trim().toUpperCase();
    if (!code) return err("COUPON_CODE_REQUIRED", 400, { hint: "اكتب كود الكوبون." });
    const exists = await M.Coupon.findOne({ code }).lean();
    if (exists) return err("COUPON_CODE_TAKEN", 409, { hint: "الكود ده مستخدم قبل كده — اختار كود تاني." });
    try {
      const c = await M.Coupon.create({
        code,
        type,
        value,
        cap: b.cap !== undefined && b.cap !== null && b.cap !== "" ? Math.max(0, Number(b.cap)) : undefined,
        expiresAt: b.expiresAt ? new Date(b.expiresAt) : undefined,
        usageLimit: b.usageLimit !== undefined && b.usageLimit !== "" ? Math.max(1, Number(b.usageLimit)) : 100,
        scope: b.scope === "course" ? "course" : "all",
        courseId: b.scope === "course" && b.courseId ? b.courseId : undefined,
        active: b.active !== false,
        usedCount: 0,
      });
      return ok({ coupon: c }, 201);
    } catch (e: any) {
      const msg = String(e?.message || "");
      if (msg.includes("قيمة الخصم")) return err("COUPON_VALUE_INVALID", 400, { hint: "قيمة الخصم لازم تكون أكبر من صفر، والنسبة مابتعديش ١٠٠٪." });
      return err("COUPON_CREATE_FAILED", 400, { hint: msg.slice(0, 200) });
    }
  });
}

/** الحساب على السيرفر: نسبة مع سقف، أو مبلغ ثابت، مع تحقق الانتهاء والحد */
export async function redeemCoupon(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "student")) return err("FORBIDDEN", 403);
    const { code, courseId } = ctx.body || {};
    if (!isId(courseId)) return err("COURSE_REQUIRED", 400, { fields: { courseId: "اختار الكورس." }, hint: "الكوبون بيتطبق على كورس." });
    const c: any = await M.Coupon.findOne({ code: String(code || "").trim().toUpperCase(), active: true }).lean();
    if (!c) return err("COUPON_INVALID", 404, { hint: "الكوبون مش موجود أو متوقف." });
    if (!Number.isFinite(Number(c.value)) || Number(c.value) <= 0) return err("COUPON_INVALID", 409, { hint: "الكوبون ده مش محدد له قيمة خصم — كلّم الأكاديمية." });
    if (c.type === "percent" && Number(c.value) > 100) return err("COUPON_INVALID", 409);
    if (c.expiresAt && Date.now() > new Date(c.expiresAt).getTime()) return err("COUPON_EXPIRED", 409, { hint: "الكوبون ده انتهت مدته." });
    if (c.usageLimit && Number(c.usedCount || 0) >= Number(c.usageLimit)) return err("COUPON_LIMIT_REACHED", 409);
    if (c.scope === "course" && String(c.courseId) !== String(courseId)) return err("COUPON_WRONG_COURSE", 409);

    // الكوبون بيدّي خصم على نيّة دفع — مش بيفتح الكورس من غير فلوس
    const intentCtx: Ctx = {
      ...ctx,
      body: {
        kind: "course",
        courseId,
        couponCode: String(code).trim().toUpperCase(),
        description: `اشتراك بكوبون ${String(code).trim().toUpperCase()}`,
        idempotencyKey: String((ctx.body && ctx.body.idempotencyKey) || `cpn-${String(code).toUpperCase()}-${courseId}`),
      },
    };
    const res = await createIntent(intentCtx);
    const payload: any = await res.clone().json().catch(() => ({}));
    if (!payload?.ok) return Response.json(payload, { status: res.status });
    return ok({ intent: payload.intent, checkoutUrl: payload.checkoutUrl || null }, res.status === 201 ? 201 : 200);
  });
}

/* ------------------------------- التقسيط ----------------------------- */
export async function createInstallments(ctx: Ctx, courseId: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "student")) return err("FORBIDDEN", 403);
    const course = await M.Course.findById(courseId);
    if (!course) return err("COURSE_NOT_FOUND", 404);
    const parts = Math.min(3, Math.max(1, Number(ctx.body.parts) || 3));
    const sid = await studentOf(ctx);
    const base = Math.floor((course.price / parts) * 100) / 100;
    const installments = Array.from({ length: parts }, (_, i) => ({
      n: i + 1,
      amount: i === parts - 1 ? Math.round((course.price - base * (parts - 1)) * 100) / 100 : base,
      dueAt: new Date(Date.now() + i * 30 * 864e5),
      status: "due" as const,
    }));
    const enr = await M.Enrollment.findOneAndUpdate(
      { studentId: sid, courseId },
      { $set: { installments, totalPrice: course.price, paid: false }, $setOnInsert: { progressPct: 0, completedLessons: [], paidTotal: 0 } },
      { upsert: true, new: true });
    return ok({ enrollment: enr, installments });
  });
}

export async function payInstallment(ctx: Ctx, enrollmentId: string) {
  return inTenant(ctx, async () => {
    if (!isId(enrollmentId)) return err("NOT_FOUND", 404);
    const u = ctx.user!;
    const enr: any = await M.Enrollment.findById(enrollmentId);
    if (!enr) return err("NOT_FOUND", 404);
    const sid = await studentOf(ctx);
    const isOwner = u.role === "student" && String(enr.studentId) === String(sid);
    if (!isOwner && !needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const parts: any[] = enr.installments || [];
    const next = parts.find((i: any) => i.status === "due");
    if (!next) return err("ALL_PAID", 409);
    const amount = Number(next.amount || 0);
    if (!(amount > 0)) return err("AMOUNT_INVALID", 400, { hint: "قيمة القسط مش مضبوطة — كلّم الأكاديمية." });

    // القسط مايتعلّمش مدفوع هنا: بنفتح نية دفع، والتفعيل بيحصل من الـwebhook الموقّع بس
    const intentCtx: Ctx = {
      ...ctx,
      body: {
        kind: "installment",
        amount,
        refId: String(enr._id),
        description: `قسط ${next.n} من ${parts.length}`,
        idempotencyKey: String((ctx.body && ctx.body.idempotencyKey) || `inst-${enr._id}-${next.n}`),
        metadata: { installmentN: Number(next.n), enrollmentId: String(enr._id) },
      },
    };
    const res = await createIntent(intentCtx);
    const payload: any = await res.clone().json().catch(() => ({}));
    if (!payload?.ok) return Response.json(payload, { status: res.status });
    return ok({
      intent: payload.intent,
      checkoutUrl: payload.checkoutUrl || null,
      installment: { n: next.n, amount },
      remaining: parts.filter((i: any) => i.status === "due").length - 1,
    }, res.status === 201 ? 201 : 200);
  });
}
