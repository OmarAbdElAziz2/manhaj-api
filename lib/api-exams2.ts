import { M } from "./models";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";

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
    if (existing) {
      return ok({ attemptId: existing._id, deadlineAt: existing.deadlineAt, resumed: true, questions: exam.questions, version: exam.version });
    }
    const now = new Date();
    const attempt = await M.ExamAttempt.create({
      examId, studentId: sid, examVersion: exam.version, answers: [], score: 0, maxScore: 0,
      startedAt: now, deadlineAt: new Date(now.getTime() + (exam.durationMin || 20) * 60000),
      status: "in_progress", tabSwitches: 0,
    });
    const questions = exam.shuffle ? [...exam.questions].sort(() => Math.random() - 0.5) : exam.questions;
    return ok({ attemptId: attempt._id, deadlineAt: attempt.deadlineAt, questions, version: exam.version, shuffle: !!exam.shuffle });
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
    const b = await M.Booking.findById(id);
    if (!b) return err("NOT_FOUND", 404);
    if (b.status === "paid") return ok({ already: true });
    b.status = "paid"; await b.save();
    const payment = await M.Payment.create({ studentId: b.studentId, courseId: b.courseId, amount: b.price, method: "card", status: "paid", reference: `BOOK-${b._id}`, idempotencyKey: `book-${b._id}` });
    await M.Invoice.create({ studentId: b.studentId, title: `حجز فردي ${b.date}`, amount: b.price, status: "paid" });
    return ok({ booking: b, payment });
  });
}
