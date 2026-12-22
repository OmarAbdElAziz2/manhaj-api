import crypto from "node:crypto";
import { M } from "./models";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";

const isId = (v: any) => /^[a-f\d]{24}$/i.test(String(v || ""));
const code6 = () => "P" + crypto.randomBytes(3).toString("hex").toUpperCase();

async function myStudentId(ctx: Ctx): Promise<string | null> {
  const u: any = await M.User.findById(ctx.user!.userId).lean();
  return u?.studentId ? String(u.studentId) : null;
}

/** الطالب بيعمل كود يبعته لولي أمره — الكود هو اللي بيربط الحسابين */
export async function parentInvite(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "student")) return err("FORBIDDEN", 403);
    const sid = await myStudentId(ctx);
    if (!sid) return err("STUDENT_PROFILE_MISSING", 409);
    const links: any[] = await M.ParentLink.find({ studentId: sid }).lean() as any[];
    // الربط بيتحسب من الروابط الحقيقية — مش من علم مخزّن
    const linked = links.filter((l) => !!l.parentId);
    const pending = links.find((l) => !l.parentId);
    const tenant: any = await M.Tenant.findById(ctx.user!.tenantId).lean();
    // POST = كود جديد صريح (ولي أمر تاني، أم وأب مثلًا). الكود القديم مابيتكررش.
    if (ctx.method === "POST") {
      const fresh: any = await M.ParentLink.create({ studentId: sid, code: code6() });
      return ok({
        code: fresh.code,
        linked: linked.length > 0,
        linkedCount: linked.length,
        slug: tenant?.slug,
        link: `/s/?t=${tenant?.slug}&parent=${fresh.code}`,
      });
    }
    return ok({
      code: pending ? pending.code : null,
      linked: linked.length > 0,
      linkedCount: linked.length,
      pending: !!pending,
      slug: tenant?.slug,
      link: pending ? `/s/?t=${tenant?.slug}&parent=${pending.code}` : null,
    });
  });
}

async function childIds(ctx: Ctx): Promise<string[]> {
  const u: any = await M.User.findById(ctx.user!.userId).lean();
  if (!u?.parentId) return [];
  const links: any[] = await M.ParentLink.find({ parentId: u.parentId }).lean() as any[];
  return links.map((l) => String(l.studentId));
}

/** لوحة ولي الأمر: كل بيانات أبنائه الحقيقية */
export async function parentDashboard(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "parent", "platform_admin")) return err("FORBIDDEN", 403);
    const sids = await childIds(ctx);
    if (!sids.length) return ok({ children: [], alerts: [], week: null });
    const [students, courses, enrollments, attempts, exams, subs, assignments, meetings, invoices, payments, certs, reports] = await Promise.all([
      M.Student.find({ _id: { $in: sids } }).lean(),
      M.Course.find({}).lean(),
      M.Enrollment.find({ studentId: { $in: sids } }).lean(),
      M.ExamAttempt.find({ studentId: { $in: sids } }).lean(),
      M.Exam.find({}).lean(),
      M.Submission.find({ studentId: { $in: sids } }).lean(),
      M.Assignment.find({}).lean(),
      M.Meeting.find({}).lean(),
      M.Invoice.find({ studentId: { $in: sids } }).lean(),
      M.Payment.find({ studentId: { $in: sids } }).lean(),
      M.Certificate.find({ studentId: { $in: sids } }).lean(),
      M.Report.find({ studentId: { $in: sids } }).lean(),
    ]) as any[][];

    const since = Date.now() - 7 * 864e5;
    const children = (students as any[]).map((s) => {
      const sid = String(s._id);
      const mine = (enrollments as any[]).filter((e) => String(e.studentId) === sid);
      const myAttempts = (attempts as any[]).filter((a) => String(a.studentId) === sid);
      const mySubs = (subs as any[]).filter((x) => String(x.studentId) === sid);
      const myInvoices = (invoices as any[]).filter((i) => String(i.studentId) === sid);
      const myPayments = (payments as any[]).filter((p) => String(p.studentId) === sid && p.status === "paid");
      const myCerts = (certs as any[]).filter((c) => String(c.studentId) === sid);
      const myReports = (reports as any[]).filter((r) => String(r.studentId) === sid);

      // اشتراكات كورسات اتشالت من الأكاديمية مش بتتعرّض لولي الأمر ككورس من غير اسم
      const courseRows = mine.filter((e) => (courses as any[]).some((x) => String(x._id) === String(e.courseId))).map((e) => {
        const c: any = (courses as any[]).find((x) => String(x._id) === String(e.courseId));
        const total = (c?.lessons || []).length;
        const done = (e.completedLessons || []).length;
        return {
          courseId: String(e.courseId), title: c?.title ?? "كورس",
          progress: Math.round(e.progressPct || (total ? (done / total) * 100 : 0)),
          lessonsDone: done, lessonsTotal: total, paid: !!e.paid,
        };
      });

      const gradeRows = myAttempts.map((a) => {
        const ex: any = (exams as any[]).find((x) => String(x._id) === String(a.examId));
        const pct = a.maxScore ? Math.round((a.score / a.maxScore) * 100) : null;
        return { examId: String(a.examId), title: ex?.title ?? "امتحان", score: a.score, max: a.maxScore, pct, at: a.submittedAt || a.startedAt };
      }).filter((g) => g.pct !== null);

      const graded = gradeRows.filter((g) => +new Date(g.at) > since);
      const avg = gradeRows.length ? Math.round(gradeRows.reduce((n, g) => n + (g.pct || 0), 0) / gradeRows.length) : null;
      const avgWeek = graded.length ? Math.round(graded.reduce((n, g) => n + (g.pct || 0), 0) / graded.length) : null;

      const attended = (meetings as any[]).filter((m) => (m.attendance || []).some((a: any) => String(a.studentId) === sid));
      const attendedWeek = attended.filter((m) => +new Date(m.startsAt) > since);

      const homework = mySubs.map((x) => {
        const a: any = (assignments as any[]).find((y) => String(y._id) === String(x.assignmentId));
        return {
          title: a?.title ?? "واجب", status: x.status, mark: x.mark, max: a?.maxMark ?? 10,
          late: !!x.late, at: x.submittedAt, comment: x.comment || "",
        };
      });

      const overdue = myInvoices.filter((i) => i.status !== "paid");
      const paidTotal = myPayments.reduce((n, p) => n + (p.amount || 0), 0) / 100;

      return {
        _id: sid, name: s.name, grade: s.grade, xp: s.xp || 0, lastSeenAt: s.lastSeenAt,
        courses: courseRows,
        progressAvg: courseRows.length ? Math.round(courseRows.reduce((n, c) => n + c.progress, 0) / courseRows.length) : 0,
        grades: gradeRows.slice(-8).reverse(),
        avg, avgWeek,
        homework: homework.slice(-8).reverse(),
        homeworkPending: homework.filter((h) => h.status !== "graded").length,
        attendance: { total: attended.length, week: attendedWeek.length, last: attended.slice(-3).map((m: any) => ({ title: m.title, at: m.startsAt })) },
        money: { paidTotal, open: overdue.length, invoices: myInvoices.slice(-6).reverse().map((i: any) => ({ title: i.title, amount: i.amount, status: i.status, at: i.issuedAt })) },
        certificates: myCerts.map((c: any) => ({ title: c.title, serial: c.serial, at: c.issuedAt })),
        notes: myReports.slice(-5).reverse().map((r: any) => ({ body: r.body, at: r.sentAt })),
        watchMinutes: 0,
      };
    });

    // تنبيهات حقيقية من الأرقام
    const alerts: any[] = [];
    children.forEach((c) => {
      if (c.avg !== null && c.avgWeek !== null && c.avgWeek + 10 < c.avg) {
        alerts.push({
          kind: "grades", childId: c._id,
          text: `درجات ${c.name} نزلت من ${c.avg}٪ إلى ${c.avgWeek}٪ الأسبوع ده.`,
          textEn: `${c.name}'s marks fell from ${c.avg}% to ${c.avgWeek}% this week.`,
        });
      }
      if (c.homeworkPending > 0) {
        alerts.push({
          kind: "homework", childId: c._id,
          text: `${c.name} عنده ${c.homeworkPending} واجب مستني التصحيح.`,
          textEn: `${c.name} has ${c.homeworkPending} homework waiting to be marked.`,
        });
      }
      if (c.money.open > 0) {
        alerts.push({
          kind: "money", childId: c._id,
          text: `فيه ${c.money.open} فاتورة غير مدفوعة لـ ${c.name}.`,
          textEn: `${c.money.open} unpaid invoice${c.money.open === 1 ? "" : "s"} for ${c.name}.`,
        });
      }
      if (c.progressAvg > 0 && c.progressAvg < 25 && c.courses.length) {
        alerts.push({
          kind: "progress", childId: c._id,
          text: `${c.name} لسه مكملش ربع أي كورس (${c.progressAvg}٪).`,
          textEn: `${c.name} has not yet finished a quarter of any course (${c.progressAvg}%).`,
        });
      }
    });

    return ok({ children, alerts, week: weekSummary(children) });
  });
}

function weekSummary(children: any[]) {
  const lessons = children.reduce((n, c) => n + c.courses.reduce((m: number, x: any) => m + x.lessonsDone, 0), 0);
  const grades = children.flatMap((c) => c.grades);
  return {
    weekStart: new Date(Date.now() - 7 * 864e5).toISOString(),
    lessonsTouched: lessons,
    gradesCount: grades.length,
    avg: grades.length ? Math.round(grades.reduce((n: number, g: any) => n + (g.pct || 0), 0) / grades.length) : null,
    homeworkDone: children.reduce((n, c) => n + c.homework.length, 0),
    attendance: children.reduce((n, c) => n + c.attendance.week, 0),
  };
}

/** تقرير أسبوعي جاهز للقراءة (بيتبني من نفس الأرقام) */
export async function parentWeekly(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "parent")) return err("FORBIDDEN", 403);
    const sids = await childIds(ctx);
    const students: any[] = sids.length ? await M.Student.find({ _id: { $in: sids } }).lean() as any[] : [];
    const subs: any[] = sids.length ? await M.Submission.find({ studentId: { $in: sids } }).lean() as any[] : [];
    const attempts: any[] = sids.length ? await M.ExamAttempt.find({ studentId: { $in: sids } }).lean() as any[] : [];
    const meetings: any[] = await M.Meeting.find({}).lean() as any[];
    const since = Date.now() - 7 * 864e5;
    const lines = students.map((s) => {
      const sid = String(s._id);
      const hw = subs.filter((x) => String(x.studentId) === sid && +new Date(x.submittedAt || 0) > since);
      const ex = attempts.filter((a) => String(a.studentId) === sid && +new Date(a.submittedAt || 0) > since);
      const att = meetings.filter((m) => +new Date(m.startsAt) > since && (m.attendance || []).some((a: any) => String(a.studentId) === sid));
      const avg = ex.length ? Math.round(ex.reduce((n, a) => n + (a.maxScore ? (a.score / a.maxScore) * 100 : 0), 0) / ex.length) : null;
      return {
        studentId: sid, name: s.name,
        text: [
          hw.length ? `سلّم ${hw.length} واجب` : "مسلّمش واجبات الأسبوع ده",
          ex.length ? `عمل ${ex.length} امتحان بمتوسط ${avg}٪` : "مفيش امتحانات الأسبوع ده",
          att.length ? `حضر ${att.length} حصة مباشرة` : "محضرش حصص مباشرة",
        ].join("، ") + ".",
      };
    });
    return ok({ week: weekSummary(students.map((s) => ({ courses: [], grades: [], homework: [], attendance: { week: 0 } }))), lines, from: new Date(since).toISOString(), to: new Date().toISOString() });
  });
}

/** المدرس بيبعت ملاحظة لولي الأمر */
export async function parentNote(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const { studentId, body } = ctx.body;
    if (!isId(studentId) || !body) return err("INVALID_INPUT", 400);
    const link: any = await M.ParentLink.findOne({ studentId }).lean();
    const rep = await M.Report.create({ studentId, parentId: link?.parentId || null, channel: "inapp", body: String(body), sentAt: new Date() });
    return ok({ report: rep }, 201);
  });
}
