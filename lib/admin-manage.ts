import { M } from "./models";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";
import { runAs } from "./tenant";
import { hashPassword } from "./auth";
import { moneySnapshot } from "./money";

const oid = (s?: string) => (s && /^[a-f0-9]{24}$/i.test(s) ? s : null);
const ADMIN = { tenantId: null, userId: "system", role: "platform_admin" as const };
const asAdmin = <T>(fn: () => Promise<T>) => runAs(ADMIN, fn);
const day = 864e5;
/** وقت إنشاء المستند من الـObjectId لو مفيش createdAt */
const tsOf = (id: any) => {
  try { return new Date(parseInt(String(id).slice(0, 8), 16) * 1000); } catch { return null; }
};
const dayOf = (v: any, id?: any) => {
  const d = v ? new Date(v) : tsOf(id);
  return d && !isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : "";
};

/** إحصائيات المنصة: أرقام كلية + نشاط آخر ٣٠ يوم */
export async function adminStats(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    const since = new Date(Date.now() - 30 * day);
    const [tenants, users, courses, students, enrollments, payments, contests, meetings] = await Promise.all([
      asAdmin(() => (M.Tenant as any).find({}).lean()),
      asAdmin(() => (M.User as any).find({}).lean()),
      asAdmin(() => (M.Course as any).find({}).lean()),
      asAdmin(() => (M.Student as any).find({}).lean()),
      asAdmin(() => (M.Enrollment as any).find({}).lean()),
      asAdmin(() => (M.Payment as any).find({}).lean()),
      asAdmin(() => (M.Contest as any).find({}).lean()),
      asAdmin(() => (M.Meeting as any).find({}).lean()),
    ]) as any[][];

    const paid = payments.filter((p) => p.status === "paid");
    const snap = await moneySnapshot();
    const revenue = snap.gross;
    const pending = snap.pendingAmount;

    // نشاط يومي آخر ٣٠ يوم: تسجيلات وطلاب وإيراد
    const days: { date: string; signups: number; students: number; revenue: number }[] = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date(Date.now() - i * day).toISOString().slice(0, 10);
      days.push({
        date: d,
        signups: users.filter((u) => dayOf(u.createdAt, u._id) === d).length,
        students: students.filter((s) => dayOf(s.joinedAt, s._id) === d).length,
        revenue: paid.filter((p) => dayOf(p.paidAt) === d).reduce((n, p) => n + (p.amount || 0), 0),
      });
    }

    const perTenant = tenants.map((t) => {
      const tid = String(t._id);
      const ts = students.filter((s) => String(s.tenantId) === tid);
      const tc = courses.filter((c) => String(c.tenantId) === tid);
      const tp = paid.filter((p) => String(p.tenantId) === tid);
      return {
        id: tid, name: t.name, slug: t.slug, plan: t.plan || "free", status: t.status || "active",
        students: ts.length, courses: tc.length,
        revenue: snap.tenants.find((r) => r.id === tid)?.gross ?? tp.reduce((n, p) => n + (p.amount || 0), 0),
      };
    }).sort((a, b) => b.revenue - a.revenue);

    return ok({
      totals: {
        teachers: users.filter((u) => u.role === "teacher").length,
        teamMembers: users.filter((u) => u.role === "team").length,
        parents: users.filter((u) => u.role === "parent").length,
        students: students.length,
        courses: courses.length,
        publishedCourses: courses.filter((c) => c.published).length,
        enrollments: enrollments.length,
        contests: contests.length,
        meetings: meetings.length,
        academies: tenants.length,
        revenue, pending,
        last30Signups: users.filter((u) => u.createdAt && new Date(u.createdAt) >= since).length,
        last30Students: students.filter((s) => s.joinedAt && new Date(s.joinedAt) >= since).length,
      },
      days,
      tenants: perTenant,
    });
  });
}

/** كل المدرسين ببياناتهم وعدّاداتهم */
export async function adminTeachers(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    const q = String(ctx.query.get("q") || "").toLowerCase();
    const tenants: any[] = await asAdmin(() => (M.Tenant as any).find({}).lean()) as any[];
    const users: any[] = await asAdmin(() => (M.User as any).find({}).lean()) as any[];
    const students: any[] = await asAdmin(() => (M.Student as any).find({}).lean()) as any[];
    const courses: any[] = await asAdmin(() => (M.Course as any).find({}).lean()) as any[];
    const payments: any[] = await asAdmin(() => (M.Payment as any).find({}).lean()) as any[];
    const snap = await moneySnapshot();

    let rows = tenants.map((t) => {
      const tid = String(t._id);
      const teacher = users.find((u) => String(u.tenantId) === tid && u.role === "teacher");
      const ts = students.filter((s) => String(s.tenantId) === tid);
      const tc = courses.filter((c) => String(c.tenantId) === tid);
      const tp = payments.filter((p) => String(p.tenantId) === tid && p.status === "paid");
      return {
        tenantId: tid, slug: t.slug, academyName: t.name,
        plan: t.plan || "free", status: t.status || "active",
        endsAt: t.subscriptionEndsAt || null, createdAt: t.createdAt || null,
        teacher: teacher ? { id: String(teacher._id), name: teacher.name || "", email: teacher.email || "", phone: teacher.phone || "", active: teacher.active !== false } : null,
        students: ts.length, courses: tc.length,
        publishedCourses: tc.filter((c) => c.published).length,
        revenue: snap.tenants.find((r) => r.id === tid)?.gross ?? tp.reduce((n, p) => n + (p.amount || 0), 0),
      };
    });
    if (q) rows = rows.filter((r) => [r.academyName, r.slug, r.teacher?.name, r.teacher?.email].some((v) => String(v || "").toLowerCase().includes(q)));
    rows.sort((a, b) => b.students - a.students);
    return ok({
      teachers: rows, count: rows.length,
      tenants: rows.map((r) => ({ _id: r.tenantId, id: r.tenantId, name: r.academyName, slug: r.slug, students: r.students, courses: r.courses, revenue: r.revenue })),
    });
  });
}

/** تفاصيل مدرس: بياناته وطلابه وكورساته */
export async function adminTeacherDetail(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    const tid = oid(id);
    const tenant: any = tid ? await asAdmin(() => (M.Tenant as any).findById(tid).lean()) : null;
    if (!tenant) return err("TENANT_NOT_FOUND", 404);
    const users: any[] = await asAdmin(() => (M.User as any).find({ tenantId: tid }).lean()) as any[];
    const students: any[] = await asAdmin(() => (M.Student as any).find({ tenantId: tid }).lean()) as any[];
    const courses: any[] = await asAdmin(() => (M.Course as any).find({ tenantId: tid }).lean()) as any[];
    const enrollments: any[] = await asAdmin(() => (M.Enrollment as any).find({ tenantId: tid }).lean()) as any[];
    const payments: any[] = await asAdmin(() => (M.Payment as any).find({ tenantId: tid }).lean()) as any[];
    const teacher = users.find((u) => u.role === "teacher");
    const userById = new Map(users.map((u) => [String(u.studentId || ""), u]));
    return ok({
      tenant: {
        id: String(tenant._id), name: tenant.name, slug: tenant.slug, plan: tenant.plan, status: tenant.status,
        createdAt: tenant.createdAt || null, endsAt: tenant.subscriptionEndsAt || null,
        sitePublished: !!tenant.site?.published, providerType: tenant.providerType || "teacher",
      },
      teacher: teacher ? { id: String(teacher._id), name: teacher.name || "", email: teacher.email || "", phone: teacher.phone || "", active: teacher.active !== false, lastLoginAt: teacher.lastLoginAt || null } : null,
      team: users.filter((u) => u.role === "team").map((u) => ({ id: String(u._id), name: u.name, email: u.email, active: u.active !== false })),
      students: students.map((s) => {
        const u: any = userById.get(String(s._id));
        return {
          id: String(s._id), name: s.name, phone: s.phone || "", email: s.email || "", grade: s.grade || "",
          status: s.status || "active", joinedAt: s.joinedAt || null,
          userId: u ? String(u._id) : null, hasLogin: !!u,
          courses: enrollments.filter((e) => String(e.studentId) === String(s._id)).length,
          paid: payments.filter((p) => String(p.studentId) === String(s._id) && p.status === "paid").reduce((n, p) => n + (p.amount || 0), 0),
        };
      }),
      courses: courses.map((c) => ({ id: String(c._id), title: c.title, published: !!c.published, price: c.price || 0 })),
      money: {
        paid: payments.filter((p) => p.status === "paid").reduce((n, p) => n + (p.amount || 0), 0),
        pending: payments.filter((p) => p.status === "pending").reduce((n, p) => n + (p.amount || 0), 0),
      },
    });
  });
}

/** كل طلاب المنصة في جدول واحد */
export async function adminAllStudents(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    const q = String(ctx.query.get("q") || "").toLowerCase();
    const tenantFilter = oid(String(ctx.query.get("tenant") || ""));
    const tenants: any[] = await asAdmin(() => (M.Tenant as any).find({}).lean()) as any[];
    const students: any[] = await asAdmin(() => (M.Student as any).find({}).lean()) as any[];
    const users: any[] = await asAdmin(() => (M.User as any).find({}).lean()) as any[];
    const enrollments: any[] = await asAdmin(() => (M.Enrollment as any).find({}).lean()) as any[];
    const payments: any[] = await asAdmin(() => (M.Payment as any).find({}).lean()) as any[];
    const tById = new Map(tenants.map((t) => [String(t._id), t]));
    const loginByStudent = new Map(users.filter((u) => u.studentId).map((u) => [String(u.studentId), u]));

    let rows = students.map((s) => {
      const t: any = tById.get(String(s.tenantId));
      const u: any = loginByStudent.get(String(s._id));
      return {
        id: String(s._id), name: s.name, phone: s.phone || "", email: s.email || (u?.email ?? ""), grade: s.grade || "",
        status: s.status || "active", joinedAt: s.joinedAt || null,
        tenantId: String(s.tenantId), academy: t?.name || "—", academySlug: t?.slug || "",
        userId: u ? String(u._id) : null, hasLogin: !!u, active: u ? u.active !== false : true,
        courses: enrollments.filter((e) => String(e.studentId) === String(s._id)).length,
        paid: payments.filter((p) => String(p.studentId) === String(s._id) && p.status === "paid").reduce((n, p) => n + (p.amount || 0), 0),
      };
    });
    if (tenantFilter) rows = rows.filter((r) => r.tenantId === tenantFilter);
    if (q) rows = rows.filter((r) => [r.name, r.phone, r.email, r.grade, r.academy].some((v) => String(v || "").toLowerCase().includes(q)));
    rows.sort((a, b) => new Date(b.joinedAt || 0).getTime() - new Date(a.joinedAt || 0).getTime());
    return ok({
      students: rows, count: rows.length,
      tenants: tenants.map((t) => ({ id: String(t._id), name: t.name, slug: t.slug })),
    });
  });
}

/** تعديل بيانات مدرس أو طالب من السوبر بانل (بما فيها الباسورد) */
export async function adminUpdateUser(ctx: Ctx, kind: "teacher" | "student", id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    const uid = oid(id);
    const b = ctx.body || {};
    if (kind === "teacher") {
      // بنبعت userId بتاع المدرس أو tenantId
      let user: any = uid ? await asAdmin(() => (M.User as any).findById(uid)) : null;
      if (!user && uid) {
        // ممكن اللي جاي يكون كود الأكاديمية بدل المستخدم
        user = await asAdmin(() => (M.User as any).findOne({ tenantId: uid, role: "teacher" }));
      }
      if (!user) return err("TEACHER_NOT_FOUND", 404);
      if (b.name !== undefined) user.name = String(b.name);
      if (b.email !== undefined) {
        const nextEmail = String(b.email).trim().toLowerCase();
        if (nextEmail && nextEmail !== String(user.email || "").toLowerCase()) {
          const dupe: any = await asAdmin(() => (M.User as any).findOne({ email: nextEmail, _id: { $ne: user._id } }).lean());
          if (dupe) return err("EMAIL_TAKEN", 409, { hint: "الإيميل ده مستخدم لحساب تاني — الإيميل هو وسيلة الدخول، فلازم يكون فريد." });
        }
        user.email = nextEmail;
      }
      if (b.phone !== undefined) user.phone = String(b.phone);
      if (b.active !== undefined) user.active = !!b.active;
      if (b.password) {
        if (String(b.password).length < 6) return err("PASSWORD_TOO_SHORT", 400);
        user.passwordHash = hashPassword(String(b.password));
      }
      await asAdmin(() => user.save());
      if (b.academyName !== undefined || b.plan !== undefined || b.status !== undefined || b.endsAt !== undefined) {
        const tenant: any = await asAdmin(() => (M.Tenant as any).findById(user.tenantId));
        if (tenant) {
          if (b.academyName !== undefined && String(b.academyName).trim().length >= 2) tenant.name = String(b.academyName).trim();
          if (b.plan !== undefined) tenant.plan = String(b.plan);
          if (b.status !== undefined) tenant.status = String(b.status);
          if (b.endsAt !== undefined) tenant.subscriptionEndsAt = b.endsAt ? new Date(b.endsAt) : null;
          await asAdmin(() => tenant.save());
        }
      }
      return ok({ updated: true, userId: String(user._id) });
    }

    // طالب: بيانات الطالب + حساب الدخول لو موجود
    const sid = uid ? await asAdmin(() => (M.Student as any).findById(uid).lean()) as any : null;
    if (!sid) return err("STUDENT_NOT_FOUND", 404);
    if (b.email !== undefined) {
      const nextEmail = String(b.email).trim().toLowerCase();
      if (nextEmail) {
        const dupe: any = await asAdmin(() => (M.User as any).findOne({ email: nextEmail, studentId: { $ne: sid } }).lean());
        if (dupe) return err("EMAIL_TAKEN", 409, { hint: "الإيميل ده مستخدم لحساب تاني — الإيميل هو وسيلة الدخول، فلازم يكون فريد." });
        const otherStudent: any = await asAdmin(() => (M.Student as any).findOne({ email: nextEmail, _id: { $ne: sid } }).lean());
        if (otherStudent) return err("EMAIL_TAKEN", 409, { hint: "الإيميل ده مسجل لطالب تاني في الأكاديمية." });
      }
    }
    const patch: any = {};
    for (const k of ["name", "phone", "email", "grade", "status"]) if (b[k] !== undefined) patch[k] = String(b[k]);
    if (Object.keys(patch).length) await asAdmin(() => (M.Student as any).updateOne({ _id: uid }, { $set: patch }));
    const user: any = await asAdmin(() => (M.User as any).findOne({ studentId: uid }));
    if (user) {
      if (b.name !== undefined) user.name = String(b.name);
      if (b.email !== undefined) {
        const nextEmail = String(b.email).trim().toLowerCase();
        if (nextEmail && nextEmail !== String(user.email || "").toLowerCase()) {
          const dupe: any = await asAdmin(() => (M.User as any).findOne({ email: nextEmail, _id: { $ne: user._id } }).lean());
          if (dupe) return err("EMAIL_TAKEN", 409, { hint: "الإيميل ده مستخدم لحساب تاني — الإيميل هو وسيلة الدخول، فلازم يكون فريد." });
        }
        user.email = nextEmail;
      }
      if (b.phone !== undefined) user.phone = String(b.phone);
      if (b.active !== undefined) user.active = !!b.active;
      if (b.password) {
        if (String(b.password).length < 6) return err("PASSWORD_TOO_SHORT", 400);
        user.passwordHash = hashPassword(String(b.password));
      }
      await asAdmin(() => user.save());
    } else if (b.email && b.password) {
      const dupe: any = await asAdmin(() => (M.User as any).findOne({ email: String(b.email).toLowerCase() }));
      if (dupe) return err("EMAIL_TAKEN", 409);
      await asAdmin(() => (M.User as any).create({
        tenantId: sid.tenantId, role: "student", name: patch.name || sid.name,
        email: String(b.email).toLowerCase(), phone: patch.phone || sid.phone,
        passwordHash: hashPassword(String(b.password)), studentId: uid,
      }));
    }
    return ok({ updated: true });
  });
}

/** تصدير كل بيانات أكاديمية في ملف واحد */
export async function adminExportTenant(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    const tid = oid(id);
    const tenant: any = tid ? await asAdmin(() => (M.Tenant as any).findById(tid).lean()) : null;
    if (!tenant) return err("TENANT_NOT_FOUND", 404);
    const grab = async (model: any): Promise<any[]> => (await asAdmin(() => model.find({ tenantId: tid }).lean())) as any[];
    const [users, students, parents, links, courses, enrollments, payments, invoices, exams, attempts, assignments, submissions, contests, entries, meetings, accessCodes, teamRoles, teamMembers, cohorts, notes, attendance, grades, groups, certificates, coupons, tutorQuestions, settings] = await Promise.all([
      grab(M.User), grab(M.Student), grab(M.Parent), grab(M.ParentLink), grab(M.Course), grab(M.Enrollment), grab(M.Payment),
      grab(M.Invoice), grab(M.Exam), grab(M.ExamAttempt), grab(M.Assignment), grab(M.Submission), grab(M.Contest),
      grab(M.ContestEntry), grab(M.Meeting), grab(M.AccessCode), grab(M.TeamRole), grab(M.TeamMember), grab(M.Cohort),
      grab(M.StudentNote), grab(M.Attendance), grab(M.Grade), grab(M.Group), grab(M.Certificate), grab(M.Coupon),
      grab(M.TutorQuestion), grab(M.Setting),
    ]);
    const clean = (rows: any[]) => rows.map((r) => {
      const out: any = { ...r, id: String(r._id) };
      delete out._id; delete out.__v; delete out.passwordHash;
      delete out.tenantId;
      return out;
    });
    const backup = {
      format: "manhaj-tenant-backup",
      version: 1,
      exportedAt: new Date().toISOString(),
      tenant: { name: tenant.name, slug: tenant.slug, kind: tenant.kind, plan: tenant.plan, status: tenant.status, providerType: tenant.providerType, subjects: tenant.subjects, stages: tenant.stages, city: tenant.city, bio: tenant.bio, site: tenant.site || {} },
      users: clean(users), students: clean(students), parents: clean(parents), parentLinks: clean(links),
      courses: clean(courses), enrollments: clean(enrollments), payments: clean(payments), invoices: clean(invoices),
      exams: clean(exams), examAttempts: clean(attempts), assignments: clean(assignments), submissions: clean(submissions),
      contests: clean(contests), contestEntries: clean(entries), meetings: clean(meetings), accessCodes: clean(accessCodes),
      teamRoles: clean(teamRoles), teamMembers: clean(teamMembers), cohorts: clean(cohorts), groups: clean(groups),
      studentNotes: clean(notes), attendance: clean(attendance), grades: clean(grades), certificates: clean(certificates),
      coupons: clean(coupons), tutorQuestions: clean(tutorQuestions), settings: clean(settings),
      counts: {
        users: users.length, students: students.length, courses: courses.length, payments: payments.length,
        contests: contests.length, meetings: meetings.length, enrollments: enrollments.length,
      },
    };
    return ok({ backup });
  });
}

/** استيراد نسخة احتياطية: أكاديمية جديدة (أو نفسها بكود جديد) */
export async function adminImportTenant(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    const b = ctx.body?.backup || ctx.body || {};
    if (!b || b.format !== "manhaj-tenant-backup" || !b.tenant?.name) return err("INVALID_BACKUP", 400, { hint: "الملف مش نسخة احتياطية من منهاج." });
    const slug = String(ctx.body?.slug || b.tenant.slug || "").trim().toLowerCase() || `restored-${Date.now().toString(36)}`;
    const dupe: any = await asAdmin(() => (M.Tenant as any).findOne({ slug }).lean());
    if (dupe) return err("SLUG_TAKEN", 409, { hint: "الكود ده مستخدم — اختار كود تاني للأكاديمية المستوردة." });

    try {
    const tenant: any = await asAdmin(() => (M.Tenant as any).create({
      name: String(ctx.body?.name || b.tenant.name), slug, kind: b.tenant.kind || "teacher",
      plan: b.tenant.plan || "free", status: b.tenant.status || "active",
      providerType: b.tenant.providerType, subjects: b.tenant.subjects || [], stages: b.tenant.stages || [],
      city: b.tenant.city, bio: b.tenant.bio, site: b.tenant.site || {},
    }));
    const tid = String(tenant._id);
    const imported: Record<string, number> = {};
    const mapId = new Map<string, string>();

    // بنستورد بالترتيب اللي بيحافظ على الروابط، وبنعمل خريطة id قديم → جديد
    const restore = async (model: any, rows: any[], name: string, remap: string[]) => {
      if (!Array.isArray(rows) || !rows.length) { imported[name] = 0; return; }
      let n = 0;
      for (const row of rows) {
        const doc: any = { ...row };
        const oldId = String(doc.id || "");
        delete doc.id; delete doc._id; delete doc.tenantId; delete doc.__v;
        for (const key of remap) {
          if (doc[key] === undefined || doc[key] === null) continue;
          if (Array.isArray(doc[key])) doc[key] = doc[key].map((v: any) => mapId.get(String(v)) || v).filter((v: any) => oid(String(v)));
          else {
            const mapped = mapId.get(String(doc[key]));
            if (mapped) doc[key] = mapped;
            else if (!oid(String(doc[key]))) delete doc[key];
          }
        }
        doc.tenantId = tid;
        const created: any = await asAdmin(() => model.create(doc));
        if (oldId) mapId.set(oldId, String(created._id));
        n++;
      }
      imported[name] = n;
    };

    // المستخدمين: باسورد مؤقت + إيميل جديد (الإيميلات فريدة على مستوى المنصة)
    const suffix = `+${slug}`;
    const users = (b.users || []).map((u: any) => {
      const email = String(u.email || "");
      const next = email.includes("@") ? email.replace("@", `${suffix}@`) : email ? `${email}${suffix}` : "";
      return { ...u, email: next || undefined, passwordHash: hashPassword(String(ctx.body?.password || "manhaj1234")) };
    });
    await restore(M.User, users, "users", ["studentId", "parentId", "teamMemberId"]);
    await restore(M.Student, b.students || [], "students", ["cohortIds"]);
    await restore(M.Parent, b.parents || [], "parents", []);
    await restore(M.ParentLink, (b.parentLinks || []).map((l: any) => ({ ...l, code: `${l.code || "P"}-${slug.slice(-4)}` })), "parentLinks", ["parentId", "studentId"]);
    await restore(M.TeamRole, b.teamRoles || [], "teamRoles", []);
    await restore(M.TeamMember, b.teamMembers || [], "teamMembers", ["roleId"]);
    await restore(M.Cohort, b.cohorts || [], "cohorts", ["studentIds"]);
    await restore(M.Course, b.courses || [], "courses", []);
    await restore(M.Enrollment, b.enrollments || [], "enrollments", ["studentId", "courseId"]);
    await restore(M.Payment, (b.payments || []).map((p: any, i: number) => {
      const doc: any = { ...p };
      delete doc.idempotencyKey;
      delete doc.reference;
      doc.reference = `REST-${slug.slice(-4)}-${i + 1}`;
      return doc;
    }), "payments", ["studentId", "courseId"]);
    await restore(M.Invoice, b.invoices || [], "invoices", ["studentId"]);
    await restore(M.Exam, b.exams || [], "exams", ["courseId", "scopeId"]);
    await restore(M.ExamAttempt, b.examAttempts || [], "examAttempts", ["examId", "studentId"]);
    await restore(M.Assignment, b.assignments || [], "assignments", ["courseId", "scopeId"]);
    await restore(M.Submission, b.submissions || [], "submissions", ["assignmentId", "studentId"]);
    await restore(M.Contest, b.contests || [], "contests", []);
    await restore(M.ContestEntry, b.contestEntries || [], "contestEntries", ["contestId", "studentId"]);
    await restore(M.Meeting, b.meetings || [], "meetings", ["courseId", "studentIds"]);
    await restore(M.AccessCode, (b.accessCodes || []).map((c: any) => ({ ...c, code: `${c.code}-${slug.slice(-4)}` })), "accessCodes", ["courseIds"]);
    await restore(M.Group, b.groups || [], "groups", ["courseId", "studentIds"]);
    await restore(M.StudentNote, b.studentNotes || [], "studentNotes", ["studentId", "authorId"]);
    await restore(M.Attendance, b.attendance || [], "attendance", ["studentId", "courseId"]);
    await restore(M.Grade, b.grades || [], "grades", ["studentId", "courseId"]);
    await restore(M.Certificate, (b.certificates || []).map((c: any) => ({ ...c, serial: `${c.serial || "C"}-${slug.slice(-4)}` })), "certificates", ["studentId", "courseId"]);
    await restore(M.Coupon, (b.coupons || []).map((c: any) => ({ ...c, code: `${c.code}-${slug.slice(-4)}` })), "coupons", ["courseId"]);

    return ok({
      tenant: { id: tid, name: tenant.name, slug: tenant.slug },
      imported,
      password: String(ctx.body?.password || "manhaj1234"),
      logins: users.filter((u: any) => u.email && (u.role === "teacher" || u.role === "student")).slice(0, 5).map((u: any) => ({ role: u.role, name: u.name, email: u.email })),
      hint: `الأكاديمية اترجعت بكود ${tenant.slug}. الباسورد المؤقت لكل الحسابات: ${String(ctx.body?.password || "manhaj1234")} — غيّره من ملفاتهم.`,
    }, 201);
    } catch (e: any) {
      // تنظيف: مفيش أكاديمية نصّها معمولة تفضل على المنصة
      try {
        const models = [M.User, M.Student, M.Parent, M.ParentLink, M.TeamRole, M.TeamMember, M.Cohort, M.Course,
          M.Enrollment, M.Payment, M.Invoice, M.Exam, M.ExamAttempt, M.Assignment, M.Submission, M.Contest,
          M.ContestEntry, M.Meeting, M.AccessCode, M.Group, M.StudentNote, M.Attendance, M.Grade, M.Certificate, M.Coupon];
        for (const model of models) await asAdmin(() => (model as any).deleteMany({ tenantId: tid }));
        await asAdmin(() => (M.Tenant as any).deleteOne({ _id: tid }));
      } catch {}
      return err("IMPORT_FAILED", 400, { detail: String(e?.message || e).slice(0, 300) });
    }
  });
}

/** تصدير بيانات طالب واحد */
export async function adminExportStudent(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    const sid = oid(id);
    const student: any = sid ? await asAdmin(() => (M.Student as any).findById(sid).lean()) : null;
    if (!student) return err("STUDENT_NOT_FOUND", 404);
    const tid = String(student.tenantId);
    const tenant: any = await asAdmin(() => (M.Tenant as any).findById(tid).lean());
    const grab = async (model: any, filter: any): Promise<any[]> => (await asAdmin(() => model.find(filter).lean())) as any[];
    const [user, enrollments, payments, attempts, submissions, attendance, grades, notes, certificates, links] = await Promise.all([
      asAdmin(() => (M.User as any).findOne({ studentId: sid }).lean()),
      grab(M.Enrollment, { studentId: sid }), grab(M.Payment, { studentId: sid }), grab(M.ExamAttempt, { studentId: sid }),
      grab(M.Submission, { studentId: sid }), grab(M.Attendance, { studentId: sid }), grab(M.Grade, { studentId: sid }),
      grab(M.StudentNote, { studentId: sid }), grab(M.Certificate, { studentId: sid }), grab(M.ParentLink, { studentId: sid }),
    ]);
    const clean = (rows: any[]) => rows.map((r) => { const o: any = { ...r, id: String(r._id) }; delete o._id; delete o.__v; delete o.passwordHash; delete o.tenantId; return o; });
    return ok({
      backup: {
        format: "manhaj-student-backup", version: 1, exportedAt: new Date().toISOString(),
        academy: { name: tenant?.name, slug: tenant?.slug },
        student: { ...clean([student])[0] },
        user: user ? { name: user.name, email: user.email, phone: user.phone, active: user.active !== false } : null,
        enrollments: clean(enrollments), payments: clean(payments), examAttempts: clean(attempts),
        submissions: clean(submissions), attendance: clean(attendance), grades: clean(grades),
        notes: clean(notes), certificates: clean(certificates), parentLinks: clean(links),
        counts: { enrollments: enrollments.length, payments: payments.length, attendance: attendance.length, grades: grades.length, notes: notes.length },
      },
    });
  });
}

/** استيراد طالب في أكاديمية (بكودها) */
export async function adminImportStudent(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    const b = ctx.body?.backup || {};
    if (b.format !== "manhaj-student-backup" || !b.student?.name) return err("INVALID_BACKUP", 400);
    const slug = String(ctx.body?.tenantSlug || "").trim();
    const tenant: any = slug ? await asAdmin(() => (M.Tenant as any).findOne({ slug }).lean()) : null;
    if (!tenant) return err("TENANT_NOT_FOUND", 404, { hint: "اكتب كود الأكاديمية اللي الطالب هيرجع لها." });
    const tid = String(tenant._id);
    const s = { ...b.student };
    delete s.id; delete s._id; delete s.tenantId; delete s.__v;
    s.tenantId = tid;
    s.status = s.status || "active";
    const student: any = await asAdmin(() => (M.Student as any).create(s));
    const sid = String(student._id);
    const map: Record<string, string> = {};

    const restore = async (model: any, rows: any[], remap: string[]) => {
      for (const row of rows || []) {
        const doc: any = { ...row };
        const oldId = String(doc.id || "");
        delete doc.id; delete doc._id; delete doc.tenantId; delete doc.__v;
        for (const k of remap) {
          if (doc[k] === undefined || doc[k] === null) continue;
          const mapped = map[String(doc[k])];
          if (mapped) doc[k] = mapped;
          else if (!oid(String(doc[k]))) delete doc[k];
        }
        doc.studentId = sid;
        doc.tenantId = tid;
        const created: any = await asAdmin(() => model.create(doc));
        if (oldId) map[oldId] = String(created._id);
      }
    };
    await restore(M.Enrollment, b.enrollments, ["courseId"]);
    await restore(M.Payment, (b.payments || []).map((p: any, i: number) => { const d: any = { ...p }; delete d.idempotencyKey; d.reference = `REST-S-${i + 1}`; return d; }), ["courseId"]);
    await restore(M.Attendance, b.attendance, ["courseId"]);
    await restore(M.Grade, b.grades, ["courseId"]);
    await restore(M.StudentNote, b.notes, ["authorId"]);
    await restore(M.ExamAttempt, b.examAttempts, ["examId"]);
    await restore(M.Submission, b.submissions, ["assignmentId"]);
    await restore(M.Certificate, b.certificates, ["courseId"]);

    if (b.user?.email && ctx.body?.password) {
      const dupe: any = await asAdmin(() => (M.User as any).findOne({ email: String(b.user.email).toLowerCase() }));
      if (!dupe) {
        await asAdmin(() => (M.User as any).create({
          tenantId: tid, role: "student", name: b.user.name || s.name,
          email: String(b.user.email).toLowerCase(), phone: b.user.phone,
          passwordHash: hashPassword(String(ctx.body.password)), studentId: sid,
        }));
      }
    }
    return ok({ student: { id: sid, name: student.name }, academy: tenant.name }, 201);
  });
}

/** حذف أكاديمية بكل بياناتها (تحكم كامل للسوبر أدمن) */
export async function adminDeleteTenant(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "platform_admin")) return err("FORBIDDEN", 403);
    const tid = oid(id);
    const tenant: any = tid ? await asAdmin(() => (M.Tenant as any).findById(tid).lean()) : null;
    if (!tenant) return err("TENANT_NOT_FOUND", 404);
    if (String(ctx.query.get("confirm") || "") !== tenant.slug) {
      return err("CONFIRM_REQUIRED", 400, { hint: `اكتب كود الأكاديمية (${tenant.slug}) للتأكيد.` });
    }
    const models = [M.User, M.Student, M.Parent, M.ParentLink, M.TeamRole, M.TeamMember, M.Cohort, M.Course,
      M.Enrollment, M.Payment, M.Invoice, M.Exam, M.ExamAttempt, M.Assignment, M.Submission, M.Contest,
      M.ContestEntry, M.Meeting, M.AccessCode, M.Group, M.StudentNote, M.Attendance, M.Grade, M.Certificate,
      M.Coupon, M.TutorQuestion, M.Booking, M.Referral, M.Slot, M.Payout, M.LedgerEntry, M.Session, M.WatchEvent,
      M.Report, M.Voucher, M.Usage, M.Chunk];
    const removed: Record<string, number> = {};
    for (const model of models) {
      try {
        const res: any = await asAdmin(() => (model as any).deleteMany({ tenantId: tid }));
        if (res?.deletedCount) removed[(model as any).modelName] = res.deletedCount;
      } catch {}
    }
    await asAdmin(() => (M.Tenant as any).deleteOne({ _id: tid }));
    return ok({ deleted: true, slug: tenant.slug, removed });
  });
}
