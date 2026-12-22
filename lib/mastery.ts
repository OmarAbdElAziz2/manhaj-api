import { M } from "./models";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";

/**
 * خريطة إتقان المنهج — Student Mastery Map & Knowledge Tracking
 * المدرس بيصنّف المحتوى (موضوع/مهارة/مفهوم/هدف/وحدة) ويربط الدروس والأسئلة بيه،
 * والنظام بيحسب إتقان كل طالب لكل مهارة من كل محاولاته (مش من امتحان واحد)،
 * ويعرض الثقة في التقدير، وتطور الإتقان، وتوصيات مذاكرة، وتقرير للمدرس.
 */

const isId = (v: any) => /^[a-f\d]{24}$/i.test(String(v || ""));
const num = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const DAY = 864e5;

const KIND_LABEL: Record<string, string> = {
  topic: "موضوع",
  skill: "مهارة",
  concept: "مفهوم",
  objective: "هدف تعليمي",
  unit: "وحدة معرفية",
};

function levelOf(pct: number | null) {
  if (pct == null) return { key: "none", label: "مفيش بيانات" };
  if (pct >= 85) return { key: "excellent", label: "ممتاز" };
  if (pct >= 70) return { key: "good", label: "جيد" };
  if (pct >= 50) return { key: "review", label: "يحتاج مراجعة" };
  return { key: "weak", label: "ضعيف" };
}

function confidenceOf(answered: number, attempts: number) {
  if (answered === 0) return { key: "none", label: "مفيش محاولات" };
  if (answered < 3 || attempts < 2) return { key: "low", label: "ثقة قليلة — محاولات شوية", labelEn: "Low confidence — few attempts" };
  if (answered < 8) return { key: "medium", label: "ثقة متوسطة", labelEn: "Medium confidence" };
  return { key: "high", label: "ثقة عالية", labelEn: "High confidence" };
}

/** إتقان الطالب لكل مهارة من محاولاته (وزن بالنقاط + حداثة النتيجة) */
export function computeMastery(attempts: any[], examsById: Map<string, any>, tagsByExam: Map<string, any[]>, skills: any[]) {
  const skillAgg = new Map<string, { w: number; wh: number; answered: number; attempts: Set<string>; lastAt: number }>();
  const now = Date.now();

  for (const a of attempts) {
    const exam = examsById.get(String(a.examId));
    if (!exam) continue;
    const tags = tagsByExam.get(String(a.examId)) || [];
    if (!tags.length) continue;
    const tagByIndex = new Map<number, any>();
    for (const t of tags) tagByIndex.set(Number(t.qIndex), t);
    const when = new Date(a.submittedAt || a.gradedAt || a.startedAt || now).getTime();
    const ageDays = Math.max(0, (now - when) / DAY);
    const recency = Math.pow(0.5, ageDays / 90); // نصف القيمة كل ٣ شهور

    for (const ans of a.answers || []) {
      const q = (exam.questions || [])[Number(ans.qIndex)];
      if (!q) continue;
      const tag = tagByIndex.get(Number(ans.qIndex));
      if (!tag || !(tag.skillIds || []).length) continue;
      let correct = 0;
      if (q.type === "essay") {
        correct = 0.5; // مقالي: مفيش تصحيح تلقائي — بنحسبه نصف درجة ومش بنبني عليه حكم قاطع
      } else {
        correct = Number(ans.value) === Number(q.answer) ? 1 : 0;
      }
      const points = num(q.points) || 1;
      for (const sid of tag.skillIds) {
        const key = String(sid);
        const cur = skillAgg.get(key) || { w: 0, wh: 0, answered: 0, attempts: new Set<string>(), lastAt: 0 };
        cur.w += points * recency;
        cur.wh += points * recency * correct;
        cur.answered += 1;
        cur.attempts.add(String(a._id));
        cur.lastAt = Math.max(cur.lastAt, when);
        skillAgg.set(key, cur);
      }
    }
  }

  return skills.map((sk) => {
    const agg = skillAgg.get(String(sk._id));
    const pct = agg && agg.w > 0 ? Math.round((agg.wh / agg.w) * 100) : null;
    return {
      skillId: String(sk._id),
      name: sk.name,
      kind: sk.kind,
      kindLabel: KIND_LABEL[sk.kind] || sk.kind,
      mastery: pct,
      level: levelOf(pct),
      confidence: confidenceOf(agg?.answered || 0, agg?.attempts.size || 0),
      answered: agg?.answered || 0,
      attempts: agg?.attempts.size || 0,
      lastAt: agg?.lastAt ? new Date(agg.lastAt).toISOString() : null,
    };
  });
}

async function loadContext() {
  const [skills, exams, tags, lessonSkills] = await Promise.all([
    M.Skill.find({}).sort({ sort: 1 }).lean() as any,
    M.Exam.find({}).select("courseId title questions").lean() as any,
    M.QuestionSkill.find({}).lean() as any,
    M.LessonSkill.find({}).lean() as any,
  ]);
  const examsById = new Map<string, any>();
  for (const e of exams) examsById.set(String(e._id), e);
  const tagsByExam = new Map<string, any[]>();
  for (const t of tags) {
    const k = String(t.examId);
    if (!tagsByExam.has(k)) tagsByExam.set(k, []);
    tagsByExam.get(k)!.push(t);
  }
  return { skills, exams, examsById, tagsByExam, lessonSkills };
}

/** تصنيف المحتوى: مهارات/موضوعات + ربط الدروس والأسئلة */
export async function skillsApi(ctx: Ctx, id?: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);

    if (ctx.method === "GET") {
      const [skills, lessonSkills, questionSkills] = await Promise.all([
        M.Skill.find({}).sort({ sort: 1 }).lean() as any,
        M.LessonSkill.find({}).lean() as any,
        M.QuestionSkill.find({}).lean() as any,
      ]);
      return ok({ skills, lessonSkills, questionSkills, kinds: KIND_LABEL });
    }

    // ربط درس/أسئلة بمهارات — بنقبله على POST وPUT (بعض البيئات مابتسمحش بـPUT)
    if ((ctx.method === "POST" || ctx.method === "PUT") && (ctx.body?.examId || ctx.body?.lessonId)) {
      const lb = ctx.body || {};
      const skillIds = Array.isArray(lb.skillIds) ? lb.skillIds.filter(isId) : [];
      if (lb.lessonId) {
        if (!isId(lb.lessonId)) return err("BAD_LESSON", 400);
        const found: any = await M.LessonSkill.findOne({ lessonId: lb.lessonId }).select("_id").lean();
        if (found) await M.LessonSkill.updateOne({ _id: found._id }, { $set: { skillIds, courseId: isId(lb.courseId) ? lb.courseId : undefined } });
        else await M.LessonSkill.create({ courseId: isId(lb.courseId) ? lb.courseId : null, lessonId: lb.lessonId, skillIds });
        return ok({ ok: true, lessonId: lb.lessonId, skillIds });
      }
      if (!isId(lb.examId)) return err("BAD_EXAM", 400);
      const indexes = Array.isArray(lb.indexes) ? lb.indexes.map(Number) : [Number(lb.qIndex)];
      for (const qi of indexes) {
        if (!Number.isFinite(qi) || qi < 0) continue;
        const diff = ["easy", "medium", "hard"].includes(String(lb.difficulty)) ? lb.difficulty : "medium";
        const found: any = await M.QuestionSkill.findOne({ examId: lb.examId, qIndex: qi }).select("_id").lean();
        if (found) await M.QuestionSkill.updateOne({ _id: found._id }, { $set: { skillIds, difficulty: diff } });
        else await M.QuestionSkill.create({ examId: lb.examId, qIndex: qi, skillIds, difficulty: diff });
      }
      return ok({ ok: true, examId: lb.examId, indexes });
    }

    if (ctx.method === "POST") {
      const b = ctx.body || {};
      const name = String(b.name || "").trim();
      if (!name) return err("NAME_REQUIRED", 400);
      const kind = Object.keys(KIND_LABEL).includes(String(b.kind)) ? String(b.kind) : "topic";
      const doc: any = await M.Skill.create({
        kind,
        name: name.slice(0, 160),
        parentId: isId(b.parentId) ? b.parentId : null,
        courseId: isId(b.courseId) ? b.courseId : null,
        note: String(b.note || "").slice(0, 400),
        sort: num(b.sort) || 100,
      });
      return ok({ skill: doc }, 201);
    }

    if (ctx.method === "PATCH" && isId(id)) {
      const b = ctx.body || {};
      const patch: any = {};
      if (b.name !== undefined) patch.name = String(b.name).trim().slice(0, 160);
      if (b.kind !== undefined && Object.keys(KIND_LABEL).includes(String(b.kind))) patch.kind = String(b.kind);
      if (b.note !== undefined) patch.note = String(b.note).slice(0, 400);
      if (b.sort !== undefined) patch.sort = num(b.sort);
      if (b.parentId !== undefined) patch.parentId = isId(b.parentId) ? b.parentId : null;
      const doc: any = await M.Skill.findByIdAndUpdate(id, { $set: patch }, { new: true });
      if (!doc) return err("NOT_FOUND", 404);
      return ok({ skill: doc });
    }

    if (ctx.method === "DELETE" && isId(id)) {
      await M.Skill.deleteOne({ _id: id });
      await M.LessonSkill.updateMany({}, { $pull: { skillIds: id } });
      await M.QuestionSkill.updateMany({}, { $pull: { skillIds: id } });
      return ok({ deleted: true });
    }

    // ربط درس أو سؤال بمهارات
    if (ctx.method === "PUT" || (ctx.method === "POST" && (ctx.body?.lessonId || ctx.body?.examId))) {
      const b = ctx.body || {};
      const skillIds = Array.isArray(b.skillIds) ? b.skillIds.filter(isId) : [];
      if (b.lessonId) {
        if (!isId(b.lessonId)) return err("BAD_LESSON", 400);
        const existing: any = await M.LessonSkill.findOne({ lessonId: b.lessonId }).select("_id").lean();
        if (existing) await M.LessonSkill.updateOne({ _id: existing._id }, { $set: { skillIds, courseId: isId(b.courseId) ? b.courseId : undefined } });
        else await M.LessonSkill.create({ courseId: isId(b.courseId) ? b.courseId : null, lessonId: b.lessonId, skillIds });
        return ok({ ok: true, lessonId: b.lessonId, skillIds });
      }
      if (b.examId) {
        if (!isId(b.examId)) return err("BAD_EXAM", 400);
        const indexes = Array.isArray(b.indexes) ? b.indexes.map(Number) : [Number(b.qIndex)];
        for (const qi of indexes) {
          if (!Number.isFinite(qi) || qi < 0) continue;
          const diff = ["easy", "medium", "hard"].includes(String(b.difficulty)) ? b.difficulty : "medium";
          const found: any = await M.QuestionSkill.findOne({ examId: b.examId, qIndex: qi }).select("_id").lean();
          if (found) await M.QuestionSkill.updateOne({ _id: found._id }, { $set: { skillIds, difficulty: diff } });
          else await M.QuestionSkill.create({ examId: b.examId, qIndex: qi, skillIds, difficulty: diff });
        }
        return ok({ ok: true, examId: b.examId, indexes });
      }
    }

    return err("NOT_FOUND", 404);
  });
}

/** خريطة إتقان طالب + توصيات المذاكرة + تطور المستوى */
export async function studentMastery(ctx: Ctx, studentId: string) {
  return inTenant(ctx, async () => {
    if (!isId(studentId)) return err("NOT_FOUND", 404);
    const me = ctx.user as any;
    const isTeacher = ["teacher", "platform_admin", "assistant"].includes(String(me?.role));
    if (!isTeacher) {
      const u: any = await M.User.findById(me.userId).lean();
      if (!u?.studentId || String(u.studentId) !== String(studentId)) return err("FORBIDDEN", 403);
    }

    const student: any = await M.Student.findById(studentId).select("name grade").lean();
    if (!student) return err("NOT_FOUND", 404);

    const { skills, examsById, tagsByExam, lessonSkills } = await loadContext();
    const attempts: any[] = await M.ExamAttempt.find({ studentId }).sort({ submittedAt: 1 }).lean() as any[];
    const map = computeMastery(attempts, examsById, tagsByExam, skills);

    // توصيات: مهارات تحت ٧٠ + الدروس المرتبطة بيها + أسئلة تعيد حلها
    const weak = map.filter((m) => m.mastery != null && m.mastery < 70).sort((a, b) => num(a.mastery) - num(b.mastery));
    const courseIds = new Set<string>();
    const exams = [...examsById.values()];
    for (const e of exams) courseIds.add(String(e.courseId));
    const courses: any[] = await M.Course.find({ _id: { $in: [...courseIds].filter(isId) } }).select("title lessons").lean() as any[];
    const lessonTitle = new Map<string, { title: string; course: string }>();
    for (const c of courses) for (const l of c.lessons || []) lessonTitle.set(String(l._id), { title: String(l.title || ""), course: String(c.title || "") });

    const recommendations = weak.map((w) => {
      const lessons = lessonSkills
        .filter((ls: any) => (ls.skillIds || []).map(String).includes(w.skillId))
        .map((ls: any) => ({ lessonId: String(ls.lessonId), ...(lessonTitle.get(String(ls.lessonId)) || { title: "", course: "" }) }));
      const redo: any[] = [];
      for (const a of attempts) {
        const exam = examsById.get(String(a.examId));
        if (!exam) continue;
        const tags = tagsByExam.get(String(a.examId)) || [];
        for (const t of tags) {
          if (!(t.skillIds || []).map(String).includes(w.skillId)) continue;
          const q = (exam.questions || [])[Number(t.qIndex)];
          if (!q) continue;
          const ans = (a.answers || []).find((x: any) => Number(x.qIndex) === Number(t.qIndex));
          const wrong = q.type === "essay" ? false : !ans || Number(ans.value) !== Number(q.answer);
          if (wrong) redo.push({ examId: String(exam._id), examTitle: String(exam.title || ""), qIndex: Number(t.qIndex), text: String(q.text || "") });
        }
      }
      return {
        skillId: w.skillId,
        name: w.name,
        mastery: w.mastery,
        level: w.level,
        lessons: lessons.slice(0, 5),
        redoQuestions: redo.slice(0, 8),
        advice: w.mastery == null ? "" : w.mastery < 50 ? "ابدأ بمراجعة الدرس ده من الأول وحل الأسئلة تاني" : "مراجعة سريعة + إعادة حل الأسئلة الغلط",
        adviceEn: w.mastery == null ? "" : w.mastery < 50 ? "Start by revising this lesson from the beginning, then redo the questions." : "Quick revision + redo the questions you got wrong.",
      };
    });

    // تطور الإتقان: نهاية كل شهر
    const timeline: any[] = [];
    if (attempts.length) {
      const first = new Date(attempts[0].submittedAt || attempts[0].startedAt || Date.now());
      const cursor = new Date(first.getFullYear(), first.getMonth(), 1);
      const end = new Date();
      let guard = 0;
      while (cursor <= end && guard < 36) {
        const cutoff = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1).getTime();
        const upto = attempts.filter((a) => new Date(a.submittedAt || a.gradedAt || a.startedAt || 0).getTime() < cutoff);
        if (upto.length) {
          const m = computeMastery(upto, examsById, tagsByExam, skills).filter((x) => x.mastery != null);
          const avg = m.length ? Math.round(m.reduce((s, x) => s + num(x.mastery), 0) / m.length) : null;
          timeline.push({ month: `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`, avg, skills: m.length });
        }
        cursor.setMonth(cursor.getMonth() + 1);
        guard++;
      }
    }

    const overall = map.filter((m) => m.mastery != null);
    return ok({
      student: { id: String(student._id), name: student.name, grade: student.grade },
      overall: overall.length ? Math.round(overall.reduce((s, m) => s + num(m.mastery), 0) / overall.length) : null,
      skills: map,
      recommendations,
      timeline,
      attemptsCount: attempts.length,
    });
  });
}

/** تقرير المدرس: أصعب الموضوعات + متوسط إتقان المجموعة + الطلاب اللي محتاجين دعم */
export async function classMastery(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const courseId = String(ctx.query?.get?.("courseId") || "");
    const { skills, examsById, tagsByExam } = await loadContext();

    const students: any[] = await M.Student.find({ status: { $ne: "left" } }).select("name").lean() as any;
    const attempts: any[] = await M.ExamAttempt.find({}).select("studentId examId answers submittedAt gradedAt startedAt").lean() as any;
    const byStudent = new Map<string, any[]>();
    for (const a of attempts) {
      const k = String(a.studentId);
      if (!byStudent.has(k)) byStudent.set(k, []);
      byStudent.get(k)!.push(a);
    }

    const perSkill = new Map<string, { sum: number; n: number; struggling: any[] }>();
    const studentRows: any[] = [];
    for (const st of students) {
      const mine = byStudent.get(String(st._id)) || [];
      const map = computeMastery(mine, examsById, tagsByExam, skills);
      const known = map.filter((m) => m.mastery != null);
      studentRows.push({
        studentId: String(st._id),
        name: st.name,
        overall: known.length ? Math.round(known.reduce((s, m) => s + num(m.mastery), 0) / known.length) : null,
        weakest: known.slice().sort((a, b) => num(a.mastery) - num(b.mastery)).slice(0, 3).map((m) => ({ skillId: m.skillId, name: m.name, mastery: m.mastery })),
      });
      for (const m of known) {
        const cur = perSkill.get(m.skillId) || { sum: 0, n: 0, struggling: [] };
        cur.sum += num(m.mastery);
        cur.n += 1;
        if (num(m.mastery) < 60) cur.struggling.push({ studentId: String(st._id), name: st.name, mastery: m.mastery });
        perSkill.set(m.skillId, cur);
      }
    }

    const topics = skills.map((sk) => {
      const agg = perSkill.get(String(sk._id));
      const avg = agg && agg.n ? Math.round(agg.sum / agg.n) : null;
      return {
        skillId: String(sk._id),
        name: sk.name,
        kind: sk.kind,
        kindLabel: KIND_LABEL[sk.kind] || sk.kind,
        avg,
        level: levelOf(avg),
        studentsCount: agg?.n || 0,
        struggling: (agg?.struggling || []).sort((a, b) => num(a.mastery) - num(b.mastery)).slice(0, 12),
      };
    }).sort((a, b) => (a.avg ?? 101) - (b.avg ?? 101));

    return ok({
      courseId: courseId || null,
      topics,
      hardest: topics.filter((t) => t.avg != null).slice(0, 5),
      needReteach: topics.filter((t) => t.avg != null && t.avg < 60).map((t) => t.name),
      students: studentRows.sort((a, b) => (a.overall ?? 101) - (b.overall ?? 101)),
      kinds: KIND_LABEL,
    });
  });
}

/* ------------------------- وضع الإنترنت الضعيف ------------------------- */

/** تفضيلات الطالب: وضع الإنترنت الضعيف وغيره */
export async function myPrefs(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const u: any = await M.User.findById(ctx.user!.userId).lean();
    if (!u) return err("NOT_FOUND", 404);
    if (ctx.method === "PATCH") {
      const b = ctx.body || {};
      const prefs = { ...(u.prefs || {}) };
      if (b.lowBandwidth !== undefined) prefs.lowBandwidth = !!b.lowBandwidth;
      if (b.videoQuality !== undefined && ["auto", "low", "medium", "high", "audio"].includes(String(b.videoQuality))) prefs.videoQuality = String(b.videoQuality);
      if (b.autoplay !== undefined) prefs.autoplay = !!b.autoplay;
      await M.User.updateOne({ _id: u._id }, { $set: { prefs } });
      return ok({ prefs });
    }
    return ok({ prefs: u.prefs || {} });
  });
}

/** حزمة تنزيل درس للاستخدام أوفلاين — بتحترم إذن المدرس في كل درس */
export async function lessonOfflinePackage(ctx: Ctx, lessonId: string) {
  return inTenant(ctx, async () => {
    if (!isId(lessonId)) return err("NOT_FOUND", 404);
    const courses: any[] = await M.Course.find({ "lessons._id": lessonId }).select("title lessons").lean() as any;
    const course = courses[0];
    if (!course) return err("NOT_FOUND", 404);
    const lesson: any = (course.lessons || []).find((l: any) => String(l._id) === String(lessonId));
    if (!lesson) return err("NOT_FOUND", 404);
    if (lesson.allowDownload !== true) {
      return err("DOWNLOAD_NOT_ALLOWED", 403, { hint: "المدرس مش مفعّل تنزيل الدرس ده." });
    }
    const attachments: any[] = await M.Attachment.find({ scope: "lesson", scopeId: lessonId }).select("title kind sizeMb").lean() as any;
    return ok({
      lesson: {
        id: String(lesson._id),
        title: lesson.title,
        content: lesson.content || "",
        summary: lesson.summary || "",
        durationSec: lesson.durationSec || 0,
        audioUrl: lesson.audioUrl || null,
        videoKey: lesson.videoKey || null,
      },
      course: { id: String(course._id), title: course.title },
      attachments,
      allowed: true,
      savedAt: new Date().toISOString(),
    });
  });
}
