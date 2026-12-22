import { M } from "./models";
import { inTenant, ok, err, needRole, isId, type Ctx } from "./api-core";
import { createIntent } from "./api-payments";

const studentOf = async (ctx: Ctx) => {
  const u = await M.User.findById(ctx.user!.userId).lean() as any;
  return u?.studentId;
};

/** بدء محاولة: يثبت البداية والموعد النهائي على السيرفر، ويرجّع الأسئلة بترتيب عشوائي لو مطلوب */
export async function startAttempt(ctx: Ctx, examId: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "student")) return err("FORBIDDEN", 403);
    const exam = await M.Exam.findById(examId).lean() as any;
    if (!exam || !exam.published) return err("EXAM_NOT_AVAILABLE", 404);
    const sid = await studentOf(ctx);
    const existing = await M.ExamAttempt.findOne({ examId, studentId: sid, submittedAt: null }).lean() as any;
    // أسئلة الطالب من غير الإجابة الصح: التصحيح على السيرفر بس
    const publicQuestions = (order?: number[]) => {
      const idx = order || (exam.questions as any[]).map((_: any, i: number) => i);
      return idx.map((i: number) => {
        const q: any = (exam.questions as any[])[i] || {};
        return { qIndex: i, type: q.type, text: q.text, choices: q.choices, points: q.points };
      });
    };
    if (existing) {
      const order = Array.isArray(existing.order) && existing.order.length ? existing.order : undefined;
      return ok({ attemptId: existing._id, deadlineAt: existing.deadlineAt, resumed: true, questions: publicQuestions(order), version: exam.version });
    }
    const now = new Date();
    const order = (exam.questions as any[]).map((_: any, i: number) => i);
    if (exam.shuffle) for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    const attempt = await M.ExamAttempt.create({
      examId, studentId: sid, examVersion: exam.version, answers: [], score: 0, maxScore: 0,
      startedAt: now, deadlineAt: new Date(now.getTime() + (exam.durationMin || 20) * 60000),
      status: "in_progress", tabSwitches: 0, order,
    });
    return ok({ attemptId: attempt._id, deadlineAt: attempt.deadlineAt, questions: publicQuestions(order), version: exam.version, shuffle: !!exam.shuffle });
  });
}

/** تسجيل خروج الطالب من التبويب — بيتحسب في المحاولة */
export async function tabSwitch(ctx: Ctx, attemptId: string) {
  return inTenant(ctx, async () => {
    const a = await M.ExamAttempt.findById(attemptId);
    if (!a) return err("NOT_FOUND", 404);
    a.tabSwitches = (a.tabSwitches ?? 0) + 1;
    await a.save();
    const exam = await M.Exam.findById(a.examId).lean() as any;
    return ok({ tabSwitches: a.tabSwitches, blocked: !!exam?.tabSwitchBlock && a.tabSwitches >= 3 });
  });
}

/** تسليم: يتحقق من الموعد النهائي على السيرفر، ويحسب الدرجة */
export async function submitTimed(ctx: Ctx, examId: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "student")) return err("FORBIDDEN", 403);
    const exam = await M.Exam.findById(examId);
    if (!exam || !exam.published) return err("EXAM_NOT_AVAILABLE", 404);
    const sid = await studentOf(ctx);
    const attempt = await M.ExamAttempt.findOne({ examId, studentId: sid, submittedAt: null });
    if (!attempt) return err("NO_ACTIVE_ATTEMPT", 409);
    const late = attempt.deadlineAt ? Date.now() > new Date(attempt.deadlineAt).getTime() : false;
    const answers: any[] = ctx.body.answers ?? [];
    let score = 0, maxScore = 0, essay = 0;
    exam.questions.forEach((q: any, i: number) => {
      maxScore += q.points ?? 1;
      if (q.type === "essay") { essay++; return; }
      const a = answers.find((x: any) => Number(x.qIndex) === i);
      if (a && Number(a.value) === Number(q.answer)) score += q.points ?? 1;
    });
    attempt.answers = answers;
    attempt.score = score;
    attempt.maxScore = maxScore;
    attempt.submittedAt = new Date();
    attempt.gradedAt = new Date();
    attempt.late = late;
    attempt.status = essay ? "pending_review" : "graded";
    await attempt.save();
    return ok({ attempt, score, maxScore, late, tabSwitches: attempt.tabSwitches, essayPending: essay });
  });
}

/* ------------------------------ حجز فردي -------------------------------- */
export async function bookings(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const list = await M.Booking.find({}).lean() as any[];
    const students = await M.Student.find({}).lean() as any[];
    const courses = await M.Course.find({}).lean() as any[];
    return ok({ bookings: list.map((b) => ({
      ...b,
      studentName: students.find((s) => String(s._id) === String(b.studentId))?.name ?? "—",
      courseTitle: courses.find((c) => String(c._id) === String(b.courseId))?.title ?? "—",
    })) });
  });
}

export async function createBooking(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "student")) return err("FORBIDDEN", 403);
    const { courseId, date, startMin, endMin } = ctx.body;
    if (!date || startMin == null || endMin == null || endMin <= startMin) return err("INVALID_SLOT");
    const clash = await M.Booking.findOne({ date, status: { $in: ["requested", "confirmed", "paid"] } }).lean() as any;
    const all = await M.Booking.find({ date, status: { $in: ["requested", "confirmed", "paid"] } }).lean() as any[];
    const overlapping = all.find((b) => startMin < b.endMin && b.startMin < endMin);
    if (overlapping) return err("BOOKING_CLASH", 409, { with: { id: overlapping._id, startMin: overlapping.startMin, endMin: overlapping.endMin } });
    const sid = await studentOf(ctx);
    const b = await M.Booking.create({ courseId, studentId: sid, date, startMin, endMin, price: Number(ctx.body.price) || 0, status: "requested" });
    return ok({ booking: b }, 201);
  });
}

export async function payBooking(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!isId(id)) return err("NOT_FOUND", 404);
    const b: any = await M.Booking.findById(id);
    if (!b) return err("NOT_FOUND", 404);
    const u = ctx.user!;
    const sid = await studentOf(ctx);
    const isOwner = u.role === "student" && String(b.studentId) === String(sid);
    // صاحب الحجز أو المدرس بس — مفيش دفع حجز حد تاني بالمعرّف
    if (!isOwner && !needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    if (b.status === "paid") return ok({ already: true });
    if (b.status === "cancelled") return err("BOOKING_CANCELLED", 409);
    const amount = Number(b.price || 0);
    if (!(amount > 0)) return err("AMOUNT_INVALID", 400, { hint: "الحجز من غير سعر — مفيش حاجة تتدفع." });

    // الحجز مايتعلّمش مدفوع هنا: نية دفع، والتفعيل من الـwebhook الموقّع
    const intentCtx: Ctx = {
      ...ctx,
      body: {
        kind: "booking",
        amount,
        refId: String(b._id),
        description: `حجز فردي ${b.date}`,
        idempotencyKey: String((ctx.body && ctx.body.idempotencyKey) || `book-${b._id}`),
        metadata: { bookingId: String(b._id) },
      },
    };
    const res = await createIntent(intentCtx);
    const payload: any = await res.clone().json().catch(() => ({}));
    if (!payload?.ok) return Response.json(payload, { status: res.status });
    return ok({ intent: payload.intent, checkoutUrl: payload.checkoutUrl || null, booking: { _id: String(b._id), price: amount } }, res.status === 201 ? 201 : 200);
  });
}
