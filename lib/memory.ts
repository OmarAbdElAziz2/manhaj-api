import { M } from "./models";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";

/**
 * ذاكرة الأكاديمية — Academy Memory & Content Versioning
 * كل تعديل مهم على المحتوى بيعمل إصدار جديد (قبل/بعد + مين عملها + الوصف)،
 * مع مقارنة إصدارين، واستعادة آمنة بتسجل إصدار جديد بدل ما تمحو التاريخ،
 * ومعرفة الطلاب المتأثرين، وسجل نشاط قابل للبحث والتصفية.
 */

const isId = (v: any) => /^[a-f\d]{24}$/i.test(String(v || ""));
const ENTITY_LABEL: Record<string, string> = {
  course: "كورس",
  lesson: "درس",
  exam: "امتحان",
  question: "سؤال",
  assignment: "واجب",
  note: "ملاحظة تعليمية",
  attachment: "مادة مرتبطة",
};
const OP_LABEL: Record<string, string> = {
  create: "إنشاء",
  update: "تعديل",
  delete: "حذف",
  restore: "استعادة إصدار",
  publish: "نشر",
};

/** تسجيل إصدار جديد — بيتنادى من أي مكان بيعدّل محتوى */
export async function recordVersion(
  ctx: { user?: any },
  data: {
    entityType: string;
    entityId: any;
    courseId?: any;
    before: any;
    after: any;
    summary?: string;
    summaryEn?: string;
    op?: string;
  },
) {
  try {
    const last: any = await M.ContentVersion.findOne({ entityType: data.entityType, entityId: data.entityId })
      .sort({ version: -1 })
      .lean();
    const version = Number(last?.version || 0) + 1;
    await M.ContentVersion.create({
      entityType: data.entityType,
      entityId: data.entityId,
      courseId: isId(data.courseId) ? data.courseId : null,
      version,
      op: data.op || "update",
      summary: String(data.summary || "").slice(0, 400),
      summaryEn: String(data.summaryEn || "").slice(0, 400),
      before: data.before ?? null,
      after: data.after ?? null,
      userId: ctx?.user?.userId || null,
      userName: String(ctx?.user?.name || ctx?.user?.email || "مستخدم"),
      userNameEn: String(ctx?.user?.name || ctx?.user?.email || "User"),
    });
    return version;
  } catch {
    return null;
  }
}

/** فرق نصي بسيط: السطور اللي اتضافت واتشالت */
function lineDiff(before: string, after: string) {
  const a = String(before || "").split("\n");
  const b = String(after || "").split("\n");
  const setA = new Map<string, number>();
  for (const l of a) setA.set(l, (setA.get(l) || 0) + 1);
  const setB = new Map<string, number>();
  for (const l of b) setB.set(l, (setB.get(l) || 0) + 1);
  const added: string[] = [];
  const removed: string[] = [];
  for (const [line, n] of setB) {
    const old = setA.get(line) || 0;
    if (n > old && line.trim()) added.push(line);
  }
  for (const [line, n] of setA) {
    if (n > (setB.get(line) || 0) && line.trim()) removed.push(line);
  }
  return { added: added.slice(0, 200), removed: removed.slice(0, 200) };
}

/** مقارنة كائنين: بيطلع الحقول اللي اتغيرت */
function fieldDiff(before: any, after: any) {
  const changes: any[] = [];
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  for (const k of keys) {
    if (["_id", "__v", "updatedAt", "createdAt", "tenantId"].includes(k)) continue;
    const bv = before?.[k];
    const av = after?.[k];
    const bs = typeof bv === "object" ? JSON.stringify(bv) : String(bv ?? "");
    const as = typeof av === "object" ? JSON.stringify(av) : String(av ?? "");
    if (bs === as) continue;
    if (k === "content" || k === "instructions" || k === "description") {
      changes.push({ field: k, kind: "text", ...lineDiff(String(bv ?? ""), String(av ?? "")) });
    } else if (Array.isArray(bv) || Array.isArray(av)) {
      changes.push({
        field: k,
        kind: "list",
        before: Array.isArray(bv) ? bv.length : 0,
        after: Array.isArray(av) ? av.length : 0,
      });
    } else {
      changes.push({ field: k, kind: "value", before: bs.slice(0, 500), after: as.slice(0, 500) });
    }
  }
  return changes;
}

/** قائمة الإصدارات + التفاصيل + المقارنة */
export async function versionsApi(ctx: Ctx, id?: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);

    if (ctx.method === "GET" && id && isId(id)) {
      const doc: any = await M.ContentVersion.findById(id).lean();
      if (!doc) return err("NOT_FOUND", 404);
      return ok({ version: doc, changes: fieldDiff(doc.before, doc.after) });
    }

    if (ctx.method === "GET") {
      const q = ctx.query;
      const filter: any = {};
      const entityType = String(q?.get?.("entityType") || "");
      const entityId = String(q?.get?.("entityId") || "");
      const userId = String(q?.get?.("userId") || "");
      const courseId = String(q?.get?.("courseId") || "");
      const from = String(q?.get?.("from") || "");
      const to = String(q?.get?.("to") || "");
      if (ENTITY_LABEL[entityType]) filter.entityType = entityType;
      if (isId(entityId)) filter.entityId = entityId;
      if (isId(userId)) filter.userId = userId;
      if (isId(courseId)) filter.courseId = courseId;
      if (from || to) {
        filter.at = {};
        if (from) filter.at.$gte = new Date(from);
        if (to) filter.at.$lte = new Date(to);
      }
      const rows: any[] = await M.ContentVersion.find(filter).sort({ at: -1 }).limit(200).lean() as any;
      return ok({ versions: rows, entityLabels: ENTITY_LABEL, opLabels: OP_LABEL });
    }

    // مقارنة إصدارين
    if (ctx.method === "POST" && (ctx.body?.compareWith || ctx.body?.versionA)) {
      const aId = String(ctx.body?.versionA || id || "");
      const bId = String(ctx.body?.versionB || ctx.body?.compareWith || "");
      if (!isId(aId) || !isId(bId)) return err("TWO_VERSIONS_REQUIRED", 400);
      const [a, b] = await Promise.all([
        M.ContentVersion.findById(aId).lean() as any,
        M.ContentVersion.findById(bId).lean() as any,
      ]);
      if (!a || !b) return err("NOT_FOUND", 404);
      if (String(a.entityId) !== String(b.entityId)) return err("DIFFERENT_CONTENT", 400);
      return ok({
        a: { id: String(a._id), version: a.version, at: a.at, userName: a.userName, summary: a.summary },
        b: { id: String(b._id), version: b.version, at: b.at, userName: b.userName, summary: b.summary },
        changes: fieldDiff(a.after ?? a.before, b.after ?? b.before),
      });
    }

    return err("NOT_FOUND", 404);
  });
}

/** استعادة إصدار: بترجّع المحتوى القديم وبتسجّل إصدار جديد (مفيش محو للتاريخ) */
export async function restoreVersion(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    if (!isId(id)) return err("NOT_FOUND", 404);
    const v: any = await M.ContentVersion.findById(id).lean();
    if (!v) return err("NOT_FOUND", 404);
    const target = v.after ?? v.before;
    if (!target) return err("NOTHING_TO_RESTORE", 400);

    let before: any = null;
    if (v.entityType === "course") {
      const c: any = await M.Course.findById(v.entityId).lean();
      if (!c) return err("NOT_FOUND", 404);
      before = { title: c.title, subtitle: c.subtitle, description: c.description, price: c.price, outcomes: c.outcomes, faq: c.faq };
      const patch: any = {};
      for (const k of Object.keys(before)) if (target[k] !== undefined) patch[k] = target[k];
      await M.Course.updateOne({ _id: v.entityId }, { $set: patch });
    } else if (v.entityType === "lesson") {
      const c: any = await M.Course.findById(v.courseId);
      if (!c) return err("NOT_FOUND", 404);
      const l: any = (c.lessons as any).id(v.entityId);
      if (!l) return err("NOT_FOUND", 404);
      before = l.toObject ? l.toObject() : { ...l };
      Object.assign(l, target);
      await c.save();
    } else if (v.entityType === "exam") {
      const e: any = await M.Exam.findById(v.entityId);
      if (!e) return err("NOT_FOUND", 404);
      before = { title: e.title, questions: e.questions, durationMin: e.durationMin };
      Object.assign(e, target);
      await e.save();
    } else if (v.entityType === "assignment") {
      const a: any = await M.Assignment.findById(v.entityId);
      if (!a) return err("NOT_FOUND", 404);
      before = { title: a.title, instructions: a.instructions, dueAt: a.dueAt, maxMark: a.maxMark };
      Object.assign(a, target);
      await a.save();
    } else {
      return err("RESTORE_UNSUPPORTED", 400, { hint: "النوع ده بيتسجل في التاريخ بس مش بيترجع تلقائي." });
    }

    await recordVersion(ctx, {
      entityType: v.entityType,
      entityId: v.entityId,
      courseId: v.courseId,
      before,
      after: target,
      summary: `استعادة الإصدار رقم ${v.version}`,
      op: "restore",
    });

    return ok({ restored: true, fromVersion: v.version, entityType: v.entityType, entityId: String(v.entityId) });
  });
}

/** الطلاب المتأثرين بتعديل معيّن */
export async function impactedStudents(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const entityType = String(ctx.query?.get?.("entityType") || "");
    const entityId = String(ctx.query?.get?.("entityId") || "");
    if (!ENTITY_LABEL[entityType] || !isId(entityId)) return err("BAD_TARGET", 400);

    if (entityType === "lesson") {
      const courseId = String(ctx.query?.get?.("courseId") || "");
      const enrollFilter: any = courseId && isId(courseId) ? { courseId } : {};
      const enrolls: any[] = await M.Enrollment.find(enrollFilter).select("studentId courseId completedLessons").lean() as any;
      const studied = enrolls.filter((e) => (e.completedLessons || []).map(String).includes(entityId)).map((e) => String(e.studentId));
      const watched: any[] = await M.WatchEvent.find({ lessonId: entityId }).select("studentId completed").lean() as any;
      const watchedIds = [...new Set(watched.map((w) => String(w.studentId)))];
      const allIds = [...new Set([...studied, ...watchedIds, ...enrolls.map((e) => String(e.studentId))])];
      const students: any[] = await M.Student.find({ _id: { $in: allIds } }).select("name").lean() as any;
      const nameOf = new Map(students.map((s: any) => [String(s._id), s.name]));
      return ok({
        oldVersion: [...new Set([...studied, ...watchedIds])].map((sid) => ({ studentId: sid, name: nameOf.get(sid) || "" })),
        // طالب واحد لكل صف: التسجيلات ممكن تتكرر لنفس الطالب
        newVersion: [...new Set(enrolls.map((e) => String(e.studentId)))]
          .filter((sid) => !studied.includes(sid) && !watchedIds.includes(sid))
          .map((sid) => ({ studentId: sid, name: nameOf.get(sid) || "" })),
        total: allIds.length,
      });
    }

    if (entityType === "exam" || entityType === "question") {
      const examId = entityType === "exam" ? entityId : String(ctx.query?.get?.("examId") || "");
      if (!isId(examId)) return err("EXAM_REQUIRED", 400);
      const attempts: any[] = await M.ExamAttempt.find({ examId }).select("studentId score maxScore submittedAt").lean() as any;
      const ids = [...new Set(attempts.map((a) => String(a.studentId)))];
      const students: any[] = await M.Student.find({ _id: { $in: ids } }).select("name").lean() as any;
      const nameOf = new Map(students.map((s: any) => [String(s._id), s.name]));
      const byStudent = new Map<string, any>();
      for (const a of attempts) {
        const cur = byStudent.get(String(a.studentId)) || { studentId: String(a.studentId), name: nameOf.get(String(a.studentId)) || "", attempts: 0, best: null };
        cur.attempts += 1;
        const pct = Number(a.maxScore) > 0 ? Math.round((Number(a.score) / Number(a.maxScore)) * 100) : null;
        if (pct != null && (cur.best == null || pct > cur.best)) cur.best = pct;
        byStudent.set(String(a.studentId), cur);
      }
      return ok({ affected: [...byStudent.values()], total: ids.length });
    }

    return ok({ affected: [], total: 0 });
  });
}

/** سجل نشاط الأكاديمية: إصدارات المحتوى + سجل العمليات، بفلترة وبحث */
export async function activityFeed(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const q = ctx.query;
    const search = String(q?.get?.("q") || "").trim();
    const entityType = String(q?.get?.("entityType") || "");
    const userId = String(q?.get?.("userId") || "");
    const courseId = String(q?.get?.("courseId") || "");
    const from = String(q?.get?.("from") || "");
    const to = String(q?.get?.("to") || "");
    const op = String(q?.get?.("op") || "");

    const vFilter: any = {};
    if (ENTITY_LABEL[entityType]) vFilter.entityType = entityType;
    if (isId(userId)) vFilter.userId = userId;
    if (isId(courseId)) vFilter.courseId = courseId;
    if (op) vFilter.op = op;
    if (search) vFilter.summary = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
    if (from || to) {
      vFilter.at = {};
      if (from) vFilter.at.$gte = new Date(from);
      if (to) vFilter.at.$lte = new Date(to);
    }

    const aFilter: any = {};
    if (search) aFilter.action = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
    if (isId(userId)) aFilter.actorUserId = userId;
    if (from || to) {
      aFilter.at = {};
      if (from) aFilter.at.$gte = new Date(from);
      if (to) aFilter.at.$lte = new Date(to);
    }

    const [versions, actions] = await Promise.all([
      M.ContentVersion.find(vFilter).sort({ at: -1 }).limit(100).lean() as any,
      M.ActivityLog.find(aFilter).sort({ at: -1 }).limit(100).lean() as any,
    ]);

    const merged = [
      ...versions.map((v: any) => ({
        kind: "version",
        at: v.at,
        id: String(v._id),
        entityType: v.entityType,
        entityLabel: ENTITY_LABEL[v.entityType] || v.entityType,
        entityId: String(v.entityId),
        op: v.op,
        opLabel: OP_LABEL[v.op] || v.op,
        userName: v.userName,
        summary: v.summary,
        summaryEn: v.summaryEn || "",
        version: v.version,
      })),
      ...actions.map((a: any) => ({
        kind: "action",
        at: a.at,
        id: String(a._id),
        entityType: a.entity,
        entityLabel: ENTITY_LABEL[a.entity] || a.entity || "",
        entityId: a.entityId ? String(a.entityId) : "",
        op: "action",
        opLabel: a.action || "",
        userName: "",
        summary: a.action || "",
        version: null,
      })),
    ].sort((x, y) => new Date(y.at).getTime() - new Date(x.at).getTime()).slice(0, 150);

    return ok({ entries: merged, entityLabels: ENTITY_LABEL, opLabels: OP_LABEL });
  });
}
