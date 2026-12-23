import { M } from "./models";
import { inTenant, ok, err, needRole, myStudentIds, isId, type Ctx } from "./api-core";
import { runAs } from "./tenant";
import { connect } from "./db";

const studentOf = async (ctx: Ctx) => {
  const u = await M.User.findById(ctx.user!.userId).lean() as any;
  return u?.studentId;
};

const stripAnswers = (c: any) => ({
  id: String(c._id), title: c.title, description: c.description, prize: c.prize,
  startsAt: c.startsAt, endsAt: c.endsAt, durationMin: c.durationMin,
  questionsCount: (c.questions ?? []).length,
  totalPoints: (c.questions ?? []).reduce((n: number, q: any) => n + (q.points || 1), 0),
});

/** قائمة المسابقات: المدرس بيشوف مسابقاته، الطالب بيشوف المنشور، ولي الأمر بيشوف مسابقات أبنائه */
export async function listContests(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const u = ctx.user!;
    const items: any[] = await M.Contest.find({}).sort({ startsAt: -1 }).lean() as any[];
    const entries: any[] = await M.ContestEntry.find({}).lean() as any[];
    if (u.role === "teacher" || u.role === "platform_admin") {
      return ok({
        contests: items.map((c) => ({
          ...stripAnswers(c), published: c.published,
          entrants: entries.filter((e) => String(e.contestId) === String(c._id)).length,
        })),
      });
    }
    const sids = await myStudentIds(u);
    const mine = entries.filter((e) => sids.includes(String(e.studentId)));
    return ok({
      contests: items.filter((c) => c.published !== false).map((c) => {
        const e = mine.find((x) => String(x.contestId) === String(c._id));
        return {
          ...stripAnswers(c),
          entry: e ? { submitted: !!e.submittedAt, score: e.score, total: e.total, deadline: e.deadline } : null,
        };
      }),
    });
  });
}

/** توحيد شكل أسئلة المسابقة: بيقبل الشكل اللي الـUI بيبعته (`q`/`options`/`correct`)
 * وأي شكل صحيح تاني من ناحية العقد (`text`/`choices`/`answer`، أو خيارات بأوبجكت فيه `correct: true`).
 * النص نفسه بيانات — بيتاخد زي ما هو. */
function normalizeContestQuestions(input: any): { q: string; options: string[]; correct: number; points: number }[] {
  const list: any[] = Array.isArray(input) ? input : [];
  return list.map((q: any) => {
    if (typeof q === "string") return { q: q.trim(), options: [], correct: 0, points: 1 };
    const text = String(q?.q ?? q?.text ?? q?.question ?? "").trim();
    const rawOpts = q?.options ?? q?.choices ?? q?.answers ?? [];
    const opts: any[] = Array.isArray(rawOpts) ? rawOpts : [];
    const options = opts.map((o: any) =>
      typeof o === "string" ? o : String(o?.text ?? o?.label ?? o?.value ?? o?.option ?? "")
    );
    // لو مفيش فهرس صح صريح، نشوف خيار معلّم بـcorrect: true
    const flagged = opts.findIndex((o: any) => o && typeof o === "object" && (o.correct === true || o.isCorrect === true));
    const rawCorrect = q?.correct ?? q?.answer ?? q?.correctIndex ?? q?.correctAnswer;
    const correct = Number.isFinite(Number(rawCorrect)) && rawCorrect !== undefined && rawCorrect !== null
      ? Math.max(0, Math.min(options.length - 1, Number(rawCorrect)))
      : (flagged >= 0 ? flagged : 0);
    const points = Math.max(0, Math.min(100, Number(q?.points ?? q?.marks ?? 1) || 1));
    return { q: text, options, correct, points };
  }).filter((q) => q.q && q.options.length >= 2);
}

/** إنشاء مسابقة (مدرس) */
export async function createContest(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const b = ctx.body || {};
    if (!b.title || !String(b.title).trim()) return err("TITLE_REQUIRED", 400, { fields: { title: "اكتب عنوان المسابقة." }, hint: "عنوان المسابقة مطلوب." });
    // الوقت قبل الأسئلة: لو النهاية قبل البداية الرسالة لازم تقول كده
    if (b.startsAt || b.endsAt) {
      const st = b.startsAt ? new Date(b.startsAt) : new Date();
      const en = b.endsAt ? new Date(b.endsAt) : new Date(st.getTime() + 7 * 864e5);
      if (Number.isNaN(st.getTime()) || Number.isNaN(en.getTime())) {
        return err("INVALID_INPUT", 400, { fields: { startsAt: "وقت المسابقة مش تاريخ صحيح." }, hint: "وقت البداية أو النهاية مش تاريخ صحيح." });
      }
      if (en.getTime() <= st.getTime()) {
        return err("INVALID_TIME_RANGE", 400, { fields: { endsAt: "النهاية لازم تكون بعد البداية." }, hint: "وقت نهاية المسابقة قبل بدايتها." });
      }
    }
    const qs = normalizeContestQuestions(b.questions);
    if (!qs.length) return err("QUESTIONS_REQUIRED", 400);
    const dupC: any = await (M.Contest as any).findOne({
      title: String(b.title).trim(), createdAt: { $gte: new Date(Date.now() - 60000) },
    }).lean();
    if (dupC) return err("CONTEST_DUPLICATE", 409, { hint: "المسابقة دي اتعملت بالفعل — استنى لحظة أو عدّل العنوان.", contestId: String(dupC._id) });
    const c = await M.Contest.create({
      title: String(b.title).trim(),
      description: b.description ?? "",
      prize: b.prize ?? "",
      startsAt: b.startsAt ? new Date(b.startsAt) : new Date(),
      endsAt: b.endsAt ? new Date(b.endsAt) : new Date(Date.now() + 7 * 864e5),
      durationMin: Math.min(180, Math.max(1, Number(b.durationMin) || 30)),
      published: b.published !== false,
      questions: qs,
    });
    return ok({ contest: { ...stripAnswers(c), published: (c as any).published } }, 201);
  });
}

/** تفاصيل مسابقة: المدرس بيشوف الإجابات، الطالب بيشوف الأسئلة من غير الإجابات */
export async function getContest(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!isId(id)) return err("CONTEST_NOT_FOUND", 404);
    const c = await M.Contest.findById(id).lean() as any;
    if (!c) return err("CONTEST_NOT_FOUND", 404);
    const u = ctx.user!;
    if (u.role === "teacher" || u.role === "platform_admin") {
      const entries: any[] = await M.ContestEntry.find({ contestId: id }).sort({ score: -1, submittedAt: 1 }).lean() as any[];
      return ok({
        contest: { ...c, id: String(c._id) },
        leaderboard: entries.filter((e) => e.submittedAt).map((e, i) => ({
          rank: i + 1, name: e.studentName, score: e.score, total: e.total, submittedAt: e.submittedAt,
        })),
        entrants: entries.length,
      });
    }
    const sids = await myStudentIds(u);
    const e: any = sids.length ? await M.ContestEntry.findOne({ contestId: id, studentId: { $in: sids } }).lean() : null;
    const questions = (c.questions ?? []).map((q: any) => ({ q: q.q, options: q.options, points: q.points || 1 }));
    return ok({
      contest: { ...stripAnswers(c), questions },
      entry: e ? { id: String(e._id), submitted: !!e.submittedAt, score: e.score, total: e.total, deadline: e.deadline, answers: e.submittedAt ? e.answers : null } : null,
    });
  });
}

/** دخول المسابقة: بيسجّل ميعاد البداية والنهائي على السيرفر ويرجّع الأسئلة */
export async function enterContest(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!isId(id)) return err("CONTEST_NOT_FOUND", 404);
    if (!needRole(ctx, "student")) return err("FORBIDDEN", 403);
    const c = await M.Contest.findById(id).lean() as any;
    if (!c || c.published === false) return err("CONTEST_NOT_FOUND", 404);
    const now = new Date();
    if (c.startsAt && now < new Date(c.startsAt)) return err("CONTEST_NOT_STARTED", 409, { startsAt: c.startsAt });
    if (c.endsAt && now > new Date(c.endsAt)) return err("CONTEST_ENDED", 409);
    const sid = await studentOf(ctx);
    if (!sid) return err("STUDENT_PROFILE_MISSING", 409);
    const user: any = await M.User.findById(ctx.user!.userId).lean();
    let e: any = await M.ContestEntry.findOne({ contestId: id, studentId: sid });
    if (e && e.submittedAt) return err("ALREADY_SUBMITTED", 409);
    if (!e) {
      e = await M.ContestEntry.create({
        contestId: id, studentId: sid, studentName: user?.name ?? "",
        startedAt: now, deadline: new Date(now.getTime() + (c.durationMin || 30) * 60000),
        answers: [], score: 0, total: 0,
      });
    }
    const questions = (c.questions ?? []).map((q: any) => ({ q: q.q, options: q.options, points: q.points || 1 }));
    return ok({ entry: { id: String(e._id), deadline: e.deadline }, contest: stripAnswers(c), questions });
  });
}

/** تسليم المسابقة: التصحيح على السيرفر والترتيب */
export async function submitContest(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!isId(id)) return err("CONTEST_NOT_FOUND", 404);
    if (!needRole(ctx, "student")) return err("FORBIDDEN", 403);
    const c = await M.Contest.findById(id).lean() as any;
    if (!c) return err("CONTEST_NOT_FOUND", 404);
    const sid = await studentOf(ctx);
    const e: any = await M.ContestEntry.findOne({ contestId: id, studentId: sid });
    if (!e) return err("NOT_ENTERED", 409);
    if (e.submittedAt) return err("ALREADY_SUBMITTED", 409);
    if (e.deadline && new Date() > new Date(e.deadline)) return err("TIME_UP", 409);
    const answers: number[] = Array.isArray(ctx.body.answers) ? ctx.body.answers.map((n: any) => Number(n)) : [];
    let score = 0; let total = 0;
    (c.questions ?? []).forEach((q: any, i: number) => {
      const pts = q.points || 1; total += pts;
      if (answers[i] === q.correct) score += pts;
    });
    e.answers = answers; e.score = score; e.total = total; e.submittedAt = new Date();
    await e.save();
    const better = await M.ContestEntry.countDocuments({ contestId: id, submittedAt: { $ne: null }, score: { $gt: score } });
    return ok({ score, total, rank: better + 1 });
  });
}

/** لوحة نتائج المسابقة (مدرس) */
export async function contestResults(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!isId(id)) return err("CONTEST_NOT_FOUND", 404);
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const c = await M.Contest.findById(id).lean();
    if (!c) return err("CONTEST_NOT_FOUND", 404);
    const entries: any[] = await M.ContestEntry.find({ contestId: id }).sort({ score: -1, submittedAt: 1 }).lean() as any[];
    return ok({
      results: entries.map((e, i) => ({
        rank: e.submittedAt ? i + 1 : null, name: e.studentName, score: e.score, total: e.total,
        submittedAt: e.submittedAt, startedAt: e.startedAt,
      })),
    });
  });
}

/** مسابقات الأكاديمية للصفحة الرئيسية العامة */
export async function publicContests(ctx: Ctx) {
  await connect();
  const slug = ctx.query.get("tenant") || "";
  if (!slug) return err("TENANT_REQUIRED", 400);
  const admin = { tenantId: null, userId: "public", role: "platform_admin" as const };
  const t: any = await runAs(admin, () => (M.Tenant as any).findOne({ slug }).lean());
  if (!t) return err("TENANT_NOT_FOUND", 404);
  const tenantId = String(t._id);
  return runAs({ tenantId, userId: "public", role: "student" }, async () => {
    const items: any[] = await M.Contest.find({ published: { $ne: false } }).sort({ startsAt: -1 }).limit(6).lean() as any[];
    return ok({ tenant: { slug: t.slug, name: t.name }, contests: items.map(stripAnswers) });
  });
}

/** تعديل مسابقة: بيانات، أسئلة، نشر/إخفاء */
export async function updateContest(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    if (!isId(id)) return err("CONTEST_NOT_FOUND", 404);
    const c: any = await M.Contest.findById(id);
    if (!c) return err("CONTEST_NOT_FOUND", 404);
    const b = ctx.body || {};
    if (b.title !== undefined) {
      if (!String(b.title).trim()) return err("TITLE_REQUIRED", 400);
      c.title = String(b.title).trim();
    }
    if (b.description !== undefined) c.description = String(b.description);
    if (b.prize !== undefined) c.prize = String(b.prize);
    if (b.startsAt !== undefined) c.startsAt = new Date(b.startsAt);
    if (b.endsAt !== undefined) c.endsAt = new Date(b.endsAt);
    if (b.durationMin !== undefined) c.durationMin = Math.min(180, Math.max(1, Number(b.durationMin) || 30));
    if (b.published !== undefined) c.published = !!b.published;
    if (Array.isArray(b.questions)) {
      const qs = normalizeContestQuestions(b.questions);
      if (!qs.length) return err("QUESTIONS_REQUIRED", 400);
      c.questions = qs;
    }
    await c.save();
    return ok({ contest: { ...stripAnswers(c), published: c.published } });
  });
}

/** حذف مسابقة وكل محاولاتها */
export async function deleteContest(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    if (!isId(id)) return err("CONTEST_NOT_FOUND", 404);
    const c: any = await M.Contest.findById(id).lean();
    if (!c) return err("CONTEST_NOT_FOUND", 404);
    await M.ContestEntry.deleteMany({ contestId: id });
    await M.Contest.deleteOne({ _id: id });
    return ok({ deleted: true });
  });
}

/** لوحة الصدارة العامة: أعلى الطلاب في مسابقة أكاديمية معيّنة */
export async function publicLeaderboard(ctx: Ctx) {
  await connect();
  const slug = ctx.query.get("tenant") || "";
  const contestId = ctx.query.get("contest") || "";
  if (!slug) return err("TENANT_REQUIRED", 400);
  const admin = { tenantId: null, userId: "public", role: "platform_admin" as const };
  const t: any = await runAs(admin, () => (M.Tenant as any).findOne({ slug }).lean());
  if (!t) return err("TENANT_NOT_FOUND", 404);
  const tenantId = String(t._id);
  return runAs({ tenantId, userId: "public", role: "student" }, async () => {
    let contest: any = null;
    if (isId(contestId)) contest = await M.Contest.findById(contestId).lean() as any;
    if (!contest) contest = await M.Contest.findOne({ published: { $ne: false } }).sort({ startsAt: -1 }).lean() as any;
    if (!contest) return ok({ tenant: { slug: t.slug, name: t.name }, contest: null, rows: [] });
    const entries: any[] = await M.ContestEntry.find({ contestId: String(contest._id), submittedAt: { $ne: null } })
      .sort({ score: -1, submittedAt: 1 }).limit(50).lean() as any[];
    return ok({
      tenant: { slug: t.slug, name: t.name },
      contest: { id: String(contest._id), title: contest.title, prize: contest.prize || "", questions: (contest.questions || []).length },
      rows: entries.map((e, i) => ({ rank: i + 1, name: e.studentName, score: e.score, total: e.total, submittedAt: e.submittedAt })),
    });
  });
}
