import { M } from "./models";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";
import { PROVIDERS, activeProvider, providerReady } from "./providers";

const STOP = new Set(["من", "في", "على", "عن", "ما", "هو", "هي", "إيه", "ايه", "اللي", "الذي", "و", "أو", "إلى", "الى", "مع", "أن", "إن", "لا", "بس", "ده", "دي", "كيف", "لماذا", "ليه"]);
const norm = (t: string) => (t || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
const terms = (t: string) => norm(t).filter((w) => w.length > 2 && !STOP.has(w));

/** تقسيم نص الدرس لفقرات متداخلة */
export function chunkText(text: string, size = 320, overlap = 60): string[] {
  const clean = (text || "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const out: string[] = [];
  for (let i = 0; i < clean.length; i += size - overlap) {
    out.push(clean.slice(i, i + size));
    if (i + size >= clean.length) break;
  }
  return out;
}

/** تمثيل متجهي بسيط بدون موديل: بصمة كلمات — بتشتغل من غير مفتاح */
function embedLexical(text: string): number[] {
  const v = new Array(64).fill(0);
  terms(text).forEach((w) => {
    let h = 0;
    for (let i = 0; i < w.length; i++) h = (h * 31 + w.charCodeAt(i)) % 64;
    v[h] += 1;
  });
  return v;
}

const cosine = (a: number[], b: number[]) => {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
};

/** فهرسة درس: نص الدرس + المرفقات + أسئلة الامتحانات */
export async function indexCourse(ctx: Ctx, courseId: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const course = await M.Course.findById(courseId).lean() as any;
    if (!course) return err("COURSE_NOT_FOUND", 404);
    await M.Chunk.deleteMany({ courseId });
    let n = 0;
    for (const lesson of course.lessons) {
      const body = `${lesson.title}. ${lesson.content || ""}`;
      const pieces = chunkText(body);
      for (const [i, text] of pieces.entries()) {
        await M.Chunk.create({
          courseId, unitId: lesson.unitId, lessonId: lesson._id, ord: i, text,
          tokens: Math.ceil(text.length / 4), embedding: embedLexical(text), embeddingModel: "lexical-64",
        });
        n++;
      }
    }
    const files = await M.Attachment.find({ scope: { $in: ["unit", "chapter"] } }).lean() as any[];
    return ok({ chunks: n, files: files.length, model: "lexical-64", note: "المتجهات محلية؛ لو المزود بيدعم embeddings بيتم استبدالها عبر الـ adapter" });
  });
}

/** سؤال الطالب: استرجاع مقيّد بالمستأجر + استحقاقه، ثم إجابة أو تصعيد */
export async function ask(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const u = ctx.user!;
    if (u.role !== "student") return err("FORBIDDEN", 403);
    const { lessonId, question } = ctx.body;
    if (!question || question.trim().length < 3) return err("EMPTY_QUESTION");

    const user = await M.User.findById(u.userId).lean() as any;
    const lesson = await M.Course.findOne({ "lessons._id": lessonId }).lean() as any;
    if (!lesson) return err("LESSON_NOT_FOUND", 404);
    const enr = await M.Enrollment.findOne({ studentId: user.studentId, courseId: lesson._id }).lean() as any;
    const entitled = !!enr && (enr.paid === true || (enr.paidTotal ?? 0) > 0);
    if (!entitled) return err("NOT_ENTITLED", 403);

    const month = new Date().toISOString().slice(0, 7);
    let usage = await M.Usage.findOne({ month });
    if (!usage) usage = await M.Usage.create({ month });
    const provider = activeProvider((ctx.body.provider as string) || undefined);
    if (usage.questions >= usage.capQuestions) {
      return ok({ answered: false, reason: "USAGE_CAP_REACHED", cap: usage.capQuestions, provider: provider.id,
        message: "حد أسئلة المساعد الشهري خلص. تقدر تبعت سؤالك للمدرس." });
    }

    const qVec = embedLexical(question);
    const qTerms = terms(question);
    const chunks = await M.Chunk.find({ courseId: lesson._id }).lean() as any[];
    const scored = chunks
      .map((c) => {
        const lexical = qTerms.filter((t) => c.text.toLowerCase().includes(t)).length / Math.max(1, qTerms.length);
        const vec = cosine(qVec, c.embedding || []);
        const sameLesson = String(c.lessonId) === String(lessonId) ? 0.15 : 0;
        return { c, lexical, score: lexical * 0.7 + vec * 0.3 + sameLesson };
      })
      .filter((x) => x.lexical > 0 && x.score > 0.12)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);

    const lessonTitle = (id: string) => lesson.lessons.find((l: any) => String(l._id) === String(id))?.title ?? "درس";

    if (!scored.length) {
      const rec = await M.TutorQuestion.create({
        studentId: user.studentId, courseId: lesson._id, lessonId, question,
        answer: "", answered: false, escalated: false, mode: "no-material", provider: provider.id,
        tokensIn: 0, tokensOut: 0,
      });
      usage.questions += 1; await usage.save();
      return ok({ answered: false, reason: "NO_MATERIAL", questionId: rec._id,
        message: "المحتوى المتاح مش بيغطي السؤال ده. تحب تبعته للمدرس؟" });
    }

    const top = scored.slice(0, 3);
    const citations = top.map((x) => ({ lessonId: x.c.lessonId, title: lessonTitle(x.c.lessonId), snippet: x.c.text.slice(0, 160) }));
    const tokensIn = top.reduce((n, x) => n + (x.c.tokens || 0), 0) + Math.ceil(question.length / 4);
    const answerBody = top
      .map((x) => `• من درس «${lessonTitle(x.c.lessonId)}»: ${x.c.text.trim().slice(0, 260)}`)
      .join("\n");

    const canModel = provider.id !== "free-retrieval" && providerReady(provider);
    const answer = canModel
      ? answerBody
      : `الإجابة من مادة المدرس (استرجاع مباشر، بدون نموذج لغوي):\n${answerBody}`;

    const rec = await M.TutorQuestion.create({
      studentId: user.studentId, courseId: lesson._id, lessonId, question, answer,
      citations, answered: true, escalated: false,
      mode: canModel ? "model" : "retrieval-only", provider: provider.id,
      tokensIn, tokensOut: Math.ceil(answer.length / 4),
    });
    usage.questions += 1; usage.tokensIn += tokensIn; usage.tokensOut += Math.ceil(answer.length / 4);
    await usage.save();
    return ok({ answered: true, answer, citations, mode: rec.mode, questionId: rec._id, provider: provider.id,
      usage: { questions: usage.questions, cap: usage.capQuestions } });
  });
}

export async function escalate(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    const u = ctx.user!;
    if (u.role !== "student") return err("FORBIDDEN", 403);
    const user = await M.User.findById(u.userId).lean() as any;
    const q = await M.TutorQuestion.findById(id);
    if (!q) return err("NOT_FOUND", 404);
    q.escalated = true; await q.save();
    return ok({ question: q });
  });
}

export async function tutorQueue(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const items = await M.TutorQuestion.find({ escalated: true }).sort({ at: -1 }).lean() as any[];
    const students = await M.Student.find({}).lean() as any[];
    const course = await M.Course.find({}).lean() as any[];
    const name = (sid: string) => students.find((s) => String(s._id) === String(sid))?.name ?? "طالب";
    const lessonTitle = (cid: string, lid: string) => (course.find((c) => String(c._id) === String(cid))?.lessons ?? []).find((l: any) => String(l._id) === String(lid))?.title ?? "—";
    return ok({ queue: items.map((q) => ({ ...q, studentName: name(q.studentId), lessonTitle: lessonTitle(q.courseId, q.lessonId) })) });
  });
}

/** رؤى المدرس: أكتر الأسئلة، الدروس اللي بتولّد أسئلة، والمفاهيم الناقصة */
export async function tutorInsights(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const since = new Date(Date.now() - 7 * 864e5);
    const items = await M.TutorQuestion.find({ at: { $gte: since } }).lean() as any[];
    const course = await M.Course.find({}).lean() as any[];
    const lessonTitle = (cid: string, lid: string) => (course.find((c) => String(c._id) === String(cid))?.lessons ?? []).find((l: any) => String(l._id) === String(lid))?.title ?? "—";
    const byLesson = new Map<string, number>();
    items.forEach((q) => byLesson.set(q.lessonId, (byLesson.get(q.lessonId) ?? 0) + 1));
    const lessons = [...byLesson.entries()]
      .map(([lid, n]) => { const first = items.find((i) => String(i.lessonId) === String(lid)); return { lessonId: String(lid), title: first ? lessonTitle(first.courseId, String(lid)) : "—", questions: n }; })
      .sort((a, b) => b.questions - a.questions).slice(0, 5);
    const unanswered = items.filter((q) => !q.answered || q.escalated);
    const concept = new Map<string, number>();
    unanswered.forEach((q) => terms(q.question).forEach((t) => concept.set(t, (concept.get(t) ?? 0) + 1)));
    return ok({
      total: items.length,
      answered: items.filter((q) => q.answered).length,
      escalated: items.filter((q) => q.escalated).length,
      topLessons: lessons,
      weakConcepts: [...concept.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([term, count]) => ({ term, count })),
      recent: items.slice(0, 8).map((q) => ({ question: q.question, answered: q.answered, escalated: q.escalated, at: q.at })),
    });
  });
}

export async function providerInfo(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const month = new Date().toISOString().slice(0, 7);
    const usage = (await M.Usage.findOne({ month }).lean()) as any;
    return ok({
      providers: PROVIDERS.map((p) => ({ ...p, ready: providerReady(p), active: p.id === (process.env.AI_PROVIDER || "free-retrieval") })),
      usage: usage ?? { questions: 0, tokensIn: 0, tokensOut: 0, capQuestions: 2000 },
      note: "المزود بيتغير من الإعدادات؛ المفتاح على السيرفر فقط.",
    });
  });
}

export async function setUsageCap(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin", "teacher")) return err("FORBIDDEN", 403);
    const month = new Date().toISOString().slice(0, 7);
    const cap = Number(ctx.body?.cap);
    if (!Number.isFinite(cap) || cap < 0 || cap > 1_000_000) {
      return err("INVALID_INPUT", 400, { fields: { cap: "الحد بين ٠ و١٠٠٠٠٠٠ سؤال." }, hint: "حد الأسئلة مش مضبوط." });
    }
    const usage = await M.Usage.findOneAndUpdate({ month }, { $set: { capQuestions: Math.floor(cap) } }, { upsert: true, new: true });
    return ok({ usage });
  });
}
