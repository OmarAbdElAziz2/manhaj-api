import { planLimitsFor, limitMessage } from "./features";
import { M } from "./models";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";
import { hashPassword } from "./auth";
import { resolveFeatures, featureOffResponse } from "./features";
import { badEmail, badPhone, needText, optText, firstIssue, invalid } from "./validate";

const oid = (s?: string) => (s && /^[a-f0-9]{24}$/i.test(s) ? s : null);
const today = () => new Date().toISOString().slice(0, 10);

function isTeacher(ctx: Ctx) {
  return needRole(ctx, "teacher");
}

/** كل الطلاب: بحث وفلاتر وترقيم — كله على السيرفر */
export async function studentsHub(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!isTeacher(ctx)) return err("FORBIDDEN", 403);
    const q = String(ctx.query.get("q") || "").trim();
    const status = String(ctx.query.get("status") || "");
    const cohort = oid(String(ctx.query.get("cohort") || ""));
    const courseId = oid(String(ctx.query.get("course") || ""));
    const sort = String(ctx.query.get("sort") || "recent");
    const page = Math.max(1, Number(ctx.query.get("page") || 1));
    const per = Math.min(100, Math.max(10, Number(ctx.query.get("per") || 25)));

    const [students, enrollments, payments, cohorts, links, parents, courses, users] = await Promise.all([
      M.Student.find({}).select("name phone email grade status cohortIds joinedAt lastSeenAt source").lean(),
      M.Enrollment.find({}).select("studentId courseId paid paidTotal").lean(),
      M.Payment.find({}).select("studentId amount status").lean(),
      M.Cohort.find({}).select("name color studentIds").lean(),
      M.ParentLink.find({}).select("studentId parentId").lean(),
      M.Parent.find({}).select("name phone").lean(),
      M.Course.find({ archived: { $ne: true } }).select("title").lean(),
      // عشان «أنهِ كل الجلسات» محتاج معرّف المستخدم مش معرّف الطالب
      M.User.find({ studentId: { $ne: null } }).select("studentId").lean(),
    ]) as any[];
    const userIdOf = new Map(users.map((u: any) => [String(u.studentId), String(u._id)]));
    const parentById = new Map(parents.map((p) => [String(p._id), p]));

    let rows = students.map((s) => {
      const enr = enrollments.filter((e) => String(e.studentId) === String(s._id));
      const pays = payments.filter((p) => String(p.studentId) === String(s._id));
      const paidSum = pays.filter((p) => p.status === "paid").reduce((n, p) => n + (p.amount || 0), 0);
      const dueSum = pays.filter((p) => p.status === "pending").reduce((n, p) => n + (p.amount || 0), 0);
      const pl = links.find((l) => String(l.studentId) === String(s._id));
      const par: any = pl ? parentById.get(String(pl.parentId)) : null;
      return {
        id: String(s._id), userId: userIdOf.get(String(s._id)) || null,
        name: s.name || "—", phone: s.phone || "", email: s.email || "",
        grade: s.grade || "", status: s.status || "active",
        cohortIds: (s.cohortIds || []).map(String),
        joinedAt: s.joinedAt || null, lastSeenAt: s.lastSeenAt || null,
        source: s.source || "signup",
        courses: enr.length, paidTotal: paidSum, dueTotal: dueSum,
        parent: par ? { id: String(par._id), name: par.name || "", phone: par.phone || "" } : null,
      };
    });

    if (q) {
      const t = q.toLowerCase();
      rows = rows.filter((r) => [r.name, r.phone, r.email, r.grade].some((v) => String(v).toLowerCase().includes(t)));
    }
    if (status) rows = rows.filter((r) => r.status === status);
    if (cohort) rows = rows.filter((r) => r.cohortIds.includes(cohort));
    if (courseId) {
      const ids = new Set(enrollments.filter((e) => String(e.courseId) === courseId).map((e) => String(e.studentId)));
      rows = rows.filter((r) => ids.has(r.id));
    }
    if (sort === "name") rows.sort((a, b) => String(a.name).localeCompare(String(b.name), "ar"));
    else if (sort === "dues") rows.sort((a, b) => b.dueTotal - a.dueTotal);
    else rows.sort((a, b) => new Date(b.joinedAt || 0).getTime() - new Date(a.joinedAt || 0).getTime());

    const total = rows.length;
    const pageRows = rows.slice((page - 1) * per, page * per);
    const counts = {
      all: students.length,
      active: rows.filter((r) => r.status === "active").length,
      paused: students.filter((s) => s.status === "paused").length,
      left: students.filter((s) => s.status === "left").length,
      withDues: rows.filter((r) => r.dueTotal > 0).length,
    };
    return ok({
      students: pageRows, total, page, per, pages: Math.max(1, Math.ceil(total / per)), counts,
      cohorts: cohorts.map((c) => ({ id: String(c._id), name: c.name, color: c.color || "", count: (c.studentIds || []).length })),
      courses: courses.map((c: any) => ({ id: String(c._id), title: c.title })),
    });
  });
}

/** إضافة طالب بإيد المدرس (من غير ما يعمل حساب بنفسه) */
export async function createStudent(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!isTeacher(ctx)) return err("FORBIDDEN", 403);
    const b = ctx.body || {};
    const issue = firstIssue([
      needText(b.name, "name", "اسم الطالب", 2, 80),
      badEmail(b.email),
      badPhone(b.phone, "phone", "الموبايل"),
      optText(b.grade, "grade", "الصف", 40),
      optText(b.guardianName, "guardianName", "اسم ولي الأمر", 80),
      badPhone(b.guardianPhone, "guardianPhone", "موبايل ولي الأمر"),
    ]);
    if (issue) return err("INVALID_INPUT", 400, invalid(issue));
    const name = String(b.name || "").trim().slice(0, 80);
    if (!name) return err("NAME_REQUIRED", 400);
    const email = String(b.email || "").trim().toLowerCase().slice(0, 160);
    const password = String(b.password || "");
    if (password && password.length < 6) return err("INVALID_INPUT", 400, { fields: { password: "الباسورد ٦ حروف على الأقل." }, hint: "الباسورد قصير." });
    let userId: string | null = null;
    if (email) {
      const dupe: any = await M.User.findOne({ email }).lean();
      if (dupe) return err("EMAIL_TAKEN", 409, { hint: "الإيميل ده مستخدم بالفعل — استخدم إيميل تاني أو اربطه بولي أمر." });
    }
    const tenantRow: any = await M.Tenant.findById(ctx.user!.tenantId);
    const info = await planLimitsFor(tenantRow);
    // الطالب المسحوب/المؤرشف مش بياخد سعة من الباقة
    const used = await M.Student.countDocuments({ archived: { $ne: true }, status: { $ne: "left" } });
    if (info.students > 0 && used >= info.students) {
      return err("PLAN_LIMIT_STUDENTS", 402, { limit: info.students, used, plan: info.planSlug, hint: limitMessage("students", info) });
    }
    const student: any = await M.Student.create({
      name, phone: b.phone ? String(b.phone) : undefined, email: email || undefined,
      grade: b.grade ? String(b.grade) : undefined,
      guardianName: b.guardianName ? String(b.guardianName) : undefined,
      guardianPhone: b.guardianPhone ? String(b.guardianPhone) : undefined,
      status: "active", source: "manual", joinedAt: new Date(),
      cohortIds: Array.isArray(b.cohortIds) ? b.cohortIds.map(String).filter(oid) : [],
    });
    if (email) {
      const u: any = await M.User.create({
        tenantId: ctx.user!.tenantId, role: "student", name, email,
        phone: b.phone ? String(b.phone) : undefined,
        passwordHash: hashPassword(password || "student123"), studentId: student._id,
      });
      userId = String(u._id);
    }
    return ok({ student: { id: String(student._id), name: student.name }, userId }, 201);
  });
}

/** بروفايل الطالب: اشتراكات، مدفوعات، حضور، درجات، ملاحظات، ولي الأمر */
export async function studentProfile(ctx: Ctx, id?: string) {
  return inTenant(ctx, async () => {
    if (!isTeacher(ctx)) return err("FORBIDDEN", 403);
    const sid = oid(id);
    const student: any = sid ? await M.Student.findById(sid).lean() : null;
    if (!student) return err("STUDENT_NOT_FOUND", 404);

    if (ctx.method === "PATCH") {
      const b = ctx.body || {};
      const issue = firstIssue([
        b.name !== undefined ? needText(b.name, "name", "اسم الطالب", 2, 80) : null,
        badEmail(b.email),
        badEmail(b.guardianEmail),
        badPhone(b.phone, "phone", "الموبايل"),
        badPhone(b.guardianPhone, "guardianPhone", "موبايل ولي الأمر"),
        optText(b.grade, "grade", "الصف", 40),
        optText(b.guardianName, "guardianName", "اسم ولي الأمر", 80),
        b.status !== undefined && !["active", "paused", "left"].includes(String(b.status))
          ? { field: "status", message: "الحالة لازم تكون active أو paused أو left.", hint: "حالة الطالب مش معروفة." } : null,
      ]);
      if (issue) return err("INVALID_INPUT", 400, invalid(issue));
      if (b.email !== undefined && String(b.email).trim()) {
        const email = String(b.email).trim().toLowerCase();
        const clash: any = await M.User.findOne({ email, studentId: { $ne: student._id } }).lean();
        if (clash) return err("EMAIL_TAKEN", 409, { fields: { email: "الإيميل ده مستخدم." }, hint: "الإيميل ده مربوط بحساب تاني — استخدم إيميل مختلف." });
      }
      const patch: any = {};
      for (const k of ["name", "phone", "email", "grade", "guardianName", "guardianPhone", "guardianEmail", "status"]) {
        if (b[k] !== undefined) patch[k] = String(b[k]).trim().slice(0, k === "email" || k === "guardianEmail" ? 160 : 80);
      }
      if (Array.isArray(b.cohortIds)) patch.cohortIds = b.cohortIds.map(String).filter(oid);
      if (Array.isArray(b.tags)) patch.tags = b.tags.map((t: any) => String(t).trim().slice(0, 30)).filter(Boolean).slice(0, 20);
      await M.Student.updateOne({ _id: sid }, { $set: patch });
      return ok({ updated: true });
    }
    if (ctx.method === "DELETE") {
      // مش بنمسح بيانات طالب: بنأرشفه
      await M.Student.updateOne({ _id: sid }, { $set: { status: "left", archived: true, archivedAt: new Date() } }, { strict: false });
      return ok({ archived: true });
    }

    const enrollments: any[] = await M.Enrollment.find({ studentId: sid }).lean() as any[];
    const payments: any[] = await M.Payment.find({ studentId: sid }).lean() as any[];
    const attendance: any[] = await M.Attendance.find({ studentId: sid }).lean() as any[];
    const grades: any[] = await M.Grade.find({ studentId: sid }).lean() as any[];
    const notes: any[] = await M.StudentNote.find({ studentId: sid }).sort({ createdAt: -1 }).lean() as any[];
    const links: any[] = await M.ParentLink.find({ studentId: sid }).lean() as any[];
    const courses: any[] = await M.Course.find({ archived: { $ne: true } }).select("title price currency").lean() as any[];
    const courseById = new Map(courses.map((c) => [String(c._id), c]));
    const parents: any[] = await M.Parent.find({}).lean() as any[];
    const parentById = new Map(parents.map((p) => [String(p._id), p]));

    const attendanceCounts = {
      present: attendance.filter((a) => a.status === "present").length,
      absent: attendance.filter((a) => a.status === "absent").length,
      late: attendance.filter((a) => a.status === "late").length,
      excused: attendance.filter((a) => a.status === "excused").length,
    };
    const totalMarks = grades.reduce((n, g) => n + (g.score || 0), 0);
    const totalMax = grades.reduce((n, g) => n + (g.max || 0), 0);

    return ok({
      student: {
        id: String(student._id), name: student.name, phone: student.phone || "", email: student.email || "",
        grade: student.grade || "", status: student.status || "active", source: student.source || "signup",
        joinedAt: student.joinedAt || null, lastSeenAt: student.lastSeenAt || null,
        guardianName: student.guardianName || "", guardianPhone: student.guardianPhone || "",
        cohortIds: (student.cohortIds || []).map(String), tags: student.tags || [],
      },
      enrollments: enrollments.map((e) => ({
        id: String(e._id), courseId: String(e.courseId), course: courseById.get(String(e.courseId))?.title || "—",
        paid: e.paid === true, progressPct: e.progressPct || 0, paidTotal: e.paidTotal || 0,
        totalPrice: e.totalPrice ?? courseById.get(String(e.courseId))?.price ?? 0,
        installments: (e.installments || []).map((i: any) => ({ n: i.n, amount: i.amount, status: i.status, dueAt: i.dueAt })),
      })),
      payments: payments.map((p) => ({
        id: String(p._id), amount: p.amount, status: p.status, method: p.method || "",
        reference: p.reference || "", course: courseById.get(String(p.courseId))?.title || "—",
      })),
      attendance: attendance.sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 40)
        .map((a) => ({ id: String(a._id), date: a.date, status: a.status, note: a.note || "", course: courseById.get(String(a.courseId))?.title || "" })),
      attendanceCounts,
      grades: grades.map((g) => ({
        id: String(g._id), title: g.title, score: g.score, max: g.max, date: g.date || "",
        course: courseById.get(String(g.courseId))?.title || "",
      })),
      average: totalMax ? Math.round((totalMarks / totalMax) * 100) : 0,
      notes: notes.map((n) => ({
        id: String(n._id), body: n.body, kind: n.kind || "note", author: n.authorName || "",
        at: n.createdAt || null,
      })),
      parents: links.map((l) => {
        const p: any = parentById.get(String(l.parentId));
        return { id: String(l.parentId), name: p?.name || "—", phone: p?.phone || "", email: p?.email || "", code: l.code || "" };
      }),
      cohorts: await M.Cohort.find({ studentIds: sid }).select("name color").lean() as any[],
    });
  });
}

/** ملاحظة على الطالب */
export async function studentNotes(ctx: Ctx, id?: string) {
  return inTenant(ctx, async () => {
    if (!isTeacher(ctx)) return err("FORBIDDEN", 403);
    const sid = oid(id);
    if (!sid) return err("STUDENT_NOT_FOUND", 404);
    const student: any = await M.Student.findById(sid).lean();
    if (!student) return err("STUDENT_NOT_FOUND", 404);
    if (ctx.method !== "POST") return err("METHOD_NOT_ALLOWED", 405);
    const body = String(ctx.body?.body || "").trim();
    if (!body) return err("EMPTY_NOTE", 400);
    const me: any = await M.User.findById(ctx.user!.userId).lean();
    const note: any = await M.StudentNote.create({
      studentId: sid, body, kind: ctx.body?.kind || "note",
      authorId: ctx.user!.userId, authorName: me?.name || "المدرس",
    });
    await M.Student.updateOne({ _id: sid }, { $inc: { notesCount: 1 } });
    return ok({ note: { id: String(note._id), body: note.body, kind: note.kind, author: note.authorName, at: note.createdAt } }, 201);
  });
}

/** ربط ولي أمر بالطالب: كود دعوة لولي أمر جديد، أو ربط ولي أمر موجود */
export async function studentParent(ctx: Ctx, id?: string) {
  return inTenant(ctx, async () => {
    if (!isTeacher(ctx)) return err("FORBIDDEN", 403);
    const sid = oid(id);
    const student: any = sid ? await M.Student.findById(sid).lean() : null;
    if (!student) return err("STUDENT_NOT_FOUND", 404);
    const b = ctx.body || {};
    if (ctx.method !== "POST") return err("METHOD_NOT_ALLOWED", 405);

    // ربط ولي أمر موجود بالكود أو الإيميل
    if (b.parentId || b.parentEmail) {
      let parent: any = b.parentId && oid(String(b.parentId)) ? await M.Parent.findById(oid(String(b.parentId))).lean() : null;
      if (!parent && b.parentEmail) {
        parent = await M.Parent.findOne({ email: String(b.parentEmail).toLowerCase() }).lean();
      }
      if (!parent) return err("PARENT_NOT_FOUND", 404);
      const exists: any = await M.ParentLink.findOne({ parentId: parent._id, studentId: sid }).lean();
      if (exists) return ok({ linked: true, code: exists.code, parent: { id: String(parent._id), name: parent.name } });
      const code = await uniqueCode();
      await M.ParentLink.create({ parentId: parent._id, studentId: sid, code });
      return ok({ linked: true, code, parent: { id: String(parent._id), name: parent.name } });
    }

    // دعوة ولي أمر جديد: بنعمل سجل ولي أمر + كود، والولي بيكمّل من باب الأكاديمية
    const name = String(b.name || student.guardianName || "").trim();
    const email = String(b.email || student.guardianEmail || "").trim().toLowerCase();
    const phone = String(b.phone || student.guardianPhone || "").trim();
    if (!name) return err("NAME_REQUIRED", 400);
    const parent: any = await M.Parent.create({ name, email: email || undefined, phone: phone || undefined });
    const code = await uniqueCode();
    await M.ParentLink.create({ parentId: parent._id, studentId: sid, code });
    await M.Student.updateOne({ _id: sid }, { $set: { guardianName: name, guardianPhone: phone || undefined, guardianEmail: email || undefined } });
    return ok({
      invited: true, code,
      parent: { id: String(parent._id), name, email, phone },
      hint: "ادّي الكود ده لولي الأمر — يدخل بيه من باب الأكاديمية ويشوف ابنه بس.",
    }, 201);
  });
}

async function uniqueCode() {
  for (let i = 0; i < 8; i++) {
    const c = Math.random().toString(36).slice(2, 8).toUpperCase();
    const dupe: any = await M.ParentLink.findOne({ code: c }).lean();
    if (!dupe) return c;
  }
  return Math.random().toString(36).slice(2, 10).toUpperCase();
}

/** إجراءات جماعية على مجموعة طلاب */
export async function bulkStudents(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!isTeacher(ctx)) return err("FORBIDDEN", 403);
    const tenant: any = await M.Tenant.findById(ctx.user!.tenantId).lean();
    const f = await resolveFeatures(tenant);
    if (!f.enabled.bulk) return featureOffResponse("bulk");
    if (ctx.method !== "POST") return err("METHOD_NOT_ALLOWED", 405);
    const ids = (Array.isArray(ctx.body?.ids) ? ctx.body.ids : []).map(String).filter(oid);
    if (!ids.length) return err("NO_STUDENTS", 400, { hint: "اختار طالب واحد على الأقل." });
    const action = String(ctx.body?.action || "");
    const value = ctx.body?.value !== undefined ? String(ctx.body.value) : "";

    if (action === "cohort_add" || action === "cohort_remove") {
      const cid = oid(value);
      const cohort: any = cid ? await M.Cohort.findById(cid) : null;
      if (!cohort) return err("COHORT_NOT_FOUND", 404);
      if (action === "cohort_add") {
        await M.Cohort.updateOne({ _id: cid }, { $addToSet: { studentIds: { $each: ids } } });
        for (const s of ids) await M.Student.updateOne({ _id: s }, { $addToSet: { cohortIds: cid } });
      } else {
        await M.Cohort.updateOne({ _id: cid }, { $pull: { studentIds: { $in: ids } } });
        for (const s of ids) await M.Student.updateOne({ _id: s }, { $pull: { cohortIds: cid } });
      }
      return ok({ affected: ids.length });
    }
    if (["active", "paused", "left"].includes(action)) {
      await M.Student.updateMany({ _id: { $in: ids } }, { $set: { status: action } });
      return ok({ affected: ids.length });
    }
    if (action === "message") {
      if (!value.trim()) return err("EMPTY_MESSAGE", 400);
      if (value.length > 2000) return err("INVALID_INPUT", 400, { fields: { value: "الرسالة أطول من ٢٠٠٠ حرف." }, hint: "قصّر الرسالة شوية." });
      for (const s of ids) {
        const note: any = await M.StudentNote.create({
          studentId: s, body: value, kind: "note", authorId: ctx.user!.userId, authorName: "رسالة جماعية",
        });
        void note;
      }
      return ok({ affected: ids.length });
    }
    return err("UNKNOWN_ACTION", 400);
  });
}

/** المجموعات (cohorts) */
export async function cohortsApi(ctx: Ctx, id?: string) {
  return inTenant(ctx, async () => {
    if (!isTeacher(ctx)) return err("FORBIDDEN", 403);
    if (!id && ctx.method === "GET") {
      const list: any[] = await M.Cohort.find({}).lean() as any[];
      return ok({
        cohorts: list.map((c) => ({
          id: String(c._id), name: c.name, note: c.note || "", color: c.color || "",
          count: (c.studentIds || []).length, studentIds: (c.studentIds || []).map(String),
        })),
      });
    }
    if (!id && ctx.method === "POST") {
      const name = String(ctx.body?.name || "").trim();
      if (!name) return err("NAME_REQUIRED", 400);
      const c: any = await M.Cohort.create({ name, note: ctx.body?.note || "", color: ctx.body?.color || "" });
      return ok({ cohort: { id: String(c._id), name: c.name, count: 0 } }, 201);
    }
    const cid = oid(id);
    const cohort: any = cid ? await M.Cohort.findById(cid) : null;
    if (!cohort) return err("COHORT_NOT_FOUND", 404);
    if (ctx.method === "PATCH") {
      const patch: any = {};
      if (ctx.body?.name !== undefined) patch.name = String(ctx.body.name);
      if (ctx.body?.note !== undefined) patch.note = String(ctx.body.note);
      if (ctx.body?.color !== undefined) patch.color = String(ctx.body.color);
      await M.Cohort.updateOne({ _id: cid }, { $set: patch });
      return ok({ updated: true });
    }
    if (ctx.method === "DELETE") {
      for (const s of cohort.studentIds || []) await M.Student.updateOne({ _id: s }, { $pull: { cohortIds: cid } });
      await M.Cohort.deleteOne({ _id: cid });
      return ok({ deleted: true });
    }
    return err("METHOD_NOT_ALLOWED", 405);
  });
}

/** الحضور: تسجيل دفعة واحدة لكورس/تاريخ، وقراءة السجل */
export async function attendanceApi(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!isTeacher(ctx)) return err("FORBIDDEN", 403);
    if (ctx.method === "POST") {
      const date = String(ctx.body?.date || today());
      const courseId = oid(String(ctx.body?.courseId || "")) || undefined;
      const entries: any[] = Array.isArray(ctx.body?.entries) ? ctx.body.entries : [];
      if (!entries.length) return err("NO_ENTRIES", 400);
      let n = 0;
      for (const e of entries) {
        const sid = oid(String(e.studentId || ""));
        if (!sid) continue;
        const status = ["present", "absent", "late", "excused"].includes(e.status) ? e.status : "present";
        const existing: any = await M.Attendance.findOne({ studentId: sid, courseId: courseId || null, date }).lean();
        if (existing) await M.Attendance.updateOne({ _id: existing._id }, { $set: { status, note: e.note || "", markedBy: ctx.user!.userId } });
        else await M.Attendance.create({ studentId: sid, courseId: courseId || null, date, status, note: e.note || "", markedBy: ctx.user!.userId });
        n++;
      }
      return ok({ marked: n, date });
    }
    const courseId = oid(String(ctx.query.get("course") || ""));
    const date = String(ctx.query.get("date") || "");
    const filter: any = {};
    if (courseId) filter.courseId = courseId;
    if (date) filter.date = date;
    const rows: any[] = await M.Attendance.find(filter).lean() as any[];
    const students: any[] = await M.Student.find({}).select("name").lean() as any[];
    const nameById = new Map(students.map((s) => [String(s._id), s.name]));
    return ok({
      date: date || null,
      rows: rows.map((r) => ({
        id: String(r._id), studentId: String(r.studentId), student: nameById.get(String(r.studentId)) || "—",
        status: r.status, date: r.date, note: r.note || "",
      })),
    });
  });
}

/** الدرجات */
export async function gradesApi(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!isTeacher(ctx)) return err("FORBIDDEN", 403);
    if (ctx.method === "POST") {
      const sid = oid(String(ctx.body?.studentId || ""));
      if (!sid) return err("STUDENT_NOT_FOUND", 404);
      const title = String(ctx.body?.title || "").trim();
      if (!title) return err("TITLE_REQUIRED", 400);
      const g: any = await M.Grade.create({
        studentId: sid, courseId: oid(String(ctx.body?.courseId || "")) || null,
        title, score: Number(ctx.body?.score || 0), max: Number(ctx.body?.max || 100),
        date: String(ctx.body?.date || today()), note: ctx.body?.note || "",
      });
      return ok({ grade: { id: String(g._id), title: g.title, score: g.score, max: g.max, date: g.date } }, 201);
    }
    const sid = oid(String(ctx.query.get("student") || ""));
    const rows: any[] = await M.Grade.find(sid ? { studentId: sid } : {}).lean() as any[];
    return ok({ grades: rows.map((g) => ({ id: String(g._id), studentId: String(g.studentId), title: g.title, score: g.score, max: g.max, date: g.date || "" })) });
  });
}

/** أولياء الأمور: سجل بكل ولي أمر وأولاده */
export async function parentsHub(ctx: Ctx, id?: string) {
  return inTenant(ctx, async () => {
    if (!isTeacher(ctx)) return err("FORBIDDEN", 403);
    if (!id && ctx.method === "GET") {
      const parents: any[] = await M.Parent.find({}).lean() as any[];
      const links: any[] = await M.ParentLink.find({}).lean() as any[];
      const students: any[] = await M.Student.find({}).select("name status grade").lean() as any[];
      const sById = new Map(students.map((s) => [String(s._id), s]));
      const q = String(ctx.query.get("q") || "").toLowerCase();
      let rows = parents.map((p) => {
        const kids = links.filter((l) => String(l.parentId) === String(p._id));
        return {
          id: String(p._id), name: p.name || "—", phone: p.phone || "", email: p.email || "",
          digestEnabled: p.digestEnabled !== false,
          children: kids.map((k) => {
            const s: any = sById.get(String(k.studentId));
            return { id: String(k.studentId), name: s?.name || "—", grade: s?.grade || "", status: s?.status || "active", code: k.code || "" };
          }),
        };
      });
      if (q) rows = rows.filter((r) => [r.name, r.phone, r.email].some((v) => String(v).toLowerCase().includes(q)));
      return ok({ parents: rows, counts: { all: parents.length, linked: rows.filter((r) => r.children.length > 0).length } });
    }
    if (id && ctx.method === "PATCH") {
      const pid = oid(id);
      const p: any = pid ? await M.Parent.findById(pid) : null;
      if (!p) return err("PARENT_NOT_FOUND", 404);
      const patch: any = {};
      for (const k of ["name", "phone", "email"]) if (ctx.body?.[k] !== undefined) patch[k] = String(ctx.body[k]);
      if (ctx.body?.digestEnabled !== undefined) patch.digestEnabled = !!ctx.body.digestEnabled;
      await M.Parent.updateOne({ _id: pid }, { $set: patch });
      return ok({ updated: true });
    }
    if (id && ctx.method === "POST") {
      // ربط طالب بولي أمر موجود
      const pid = oid(id);
      const p: any = pid ? await M.Parent.findById(pid) : null;
      if (!p) return err("PARENT_NOT_FOUND", 404);
      const sid = oid(String(ctx.body?.studentId || ""));
      const s: any = sid ? await M.Student.findById(sid).lean() : null;
      if (!s) return err("STUDENT_NOT_FOUND", 404);
      const exists: any = await M.ParentLink.findOne({ parentId: pid, studentId: sid }).lean();
      if (exists) return ok({ linked: true, code: exists.code });
      const code = await uniqueCode();
      await M.ParentLink.create({ parentId: pid, studentId: sid, code });
      return ok({ linked: true, code }, 201);
    }
    if (id && ctx.method === "DELETE") {
      const pid = oid(id);
      await M.ParentLink.deleteMany({ parentId: pid });
      await M.Parent.deleteOne({ _id: pid });
      return ok({ deleted: true });
    }
    return err("METHOD_NOT_ALLOWED", 405);
  });
}
