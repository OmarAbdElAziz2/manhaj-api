import crypto from "node:crypto";
import { M } from "./models";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";
import { meetingJwt, isOwnMeetingServer } from "./meeting-jwt";

const isId = (v: any) => /^[a-f\d]{24}$/i.test(String(v || ""));

/** سيرفر المكالمات الافتراضي: سيرفر عام بيفتح من غير تسجيل، والأكاديمية تقدر تحط سيرفرها */
const DEFAULT_MEETING_DOMAIN = (process.env.MEETING_DOMAIN || "meet.ffmuc.net").trim().toLowerCase();

/** اسم الغرفة لازم يبقى طويل وعشوائي — أي حد يعرف الاسم على سيرفر عام يقدر يدخل */
const newRoom = (tenantId: string) =>
  `manhaj-${String(tenantId).slice(-6)}-${crypto.randomBytes(12).toString("hex")}`;

async function domainFor(tenantId: any): Promise<string> {
  try {
    const t: any = await M.Tenant.findById(tenantId).select("meetingDomain").lean();
    const d = String(t?.meetingDomain || "").trim().toLowerCase();
    return d || DEFAULT_MEETING_DOMAIN;
  } catch {
    return DEFAULT_MEETING_DOMAIN;
  }
}

async function myStudentId(ctx: Ctx): Promise<string | null> {
  const u: any = await M.User.findById(ctx.user!.userId).lean();
  return u?.studentId ? String(u.studentId) : null;
}

async function canJoin(ctx: Ctx, m: any, studentId: string | null) {
  if (!studentId) return false;
  if (m.audience === "all") return true;
  if (m.audience === "students") return (m.studentIds || []).some((id: any) => String(id) === studentId);
  if (m.audience === "course") {
    const enr = await M.Enrollment.findOne({ courseId: m.courseId, studentId }).lean();
    return !!enr;
  }
  return false;
}

/** قائمة الاجتماعات: المدرس يشوف الكل، الطالب يشوف اللي موجّه له بس */
export async function meetings(ctx: Ctx) {
  return inTenant(ctx, async () => {
    const u = ctx.user!;
    // الاستعلامات مستقلة عن بعضها: نجيبها مع بعض بدل ما نستنى كل واحد لوحده
    const [all, courses] = (await Promise.all([
      M.Meeting.find({}).sort({ startsAt: -1 }).lean(),
      M.Course.find({}).select("title").lean(),
    ])) as any as [any[], any[]];
    const title = (cid: any) => courses.find((c) => String(c._id) === String(cid))?.title ?? null;

    if (u.role === "teacher" || u.role === "platform_admin") {
      const students: any[] = await M.Student.find({}).select("name grade").lean() as any[];
      const nameOf = (sid: any) => students.find((s) => String(s._id) === String(sid))?.name ?? "طالب";
      return ok({
        meetings: all.map((m) => ({
          ...m,
          courseTitle: title(m.courseId),
          audienceCount: (m.audience === "all") ? students.length : (m.studentIds || []).length,
          attendanceCount: (m.attendance || []).length,
          attendance: (m.attendance || []).map((a: any) => ({ studentId: String(a.studentId), name: nameOf(a.studentId), joinedAt: a.joinedAt })),
          studentNames: (m.studentIds || []).map((id: any) => nameOf(id)),
        })),
        students: students.map((s) => ({ _id: String(s._id), name: s.name, grade: s.grade })),
        courses: courses.map((c) => ({ _id: String(c._id), title: c.title })),
      });
    }

    const sid = await myStudentId(ctx);
    // بدل ما نسأل على كل اجتماع لوحده: نجيب تسجيلات الطالب مرة واحدة
    let enrolled: Set<string> = new Set();
    if (sid) {
      const enrs: any[] = await M.Enrollment.find({ studentId: sid }).select("courseId").lean() as any[];
      enrolled = new Set(enrs.map((e) => String(e.courseId)));
    }
    const mine = all.filter((m) => {
      if (!sid) return false;
      if (m.audience === "all") return true;
      if (m.audience === "students") return (m.studentIds || []).some((id: any) => String(id) === sid);
      if (m.audience === "course") return enrolled.has(String(m.courseId));
      return false;
    }).map((m) => ({ ...m, courseTitle: title(m.courseId) }));
    return ok({ meetings: mine });
  });
}

export async function createMeeting(ctx: Ctx) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    const b = ctx.body;
    const title = String(b.title || "").trim();
    if (!title) return err("TITLE_REQUIRED", 400);
    const audience = ["all", "course", "students"].includes(b.audience) ? b.audience : "course";
    if (audience === "course" && !isId(b.courseId)) return err("COURSE_REQUIRED", 400);
    let startsAt = new Date();
    if (b.startsAt) {
      const d = new Date(b.startsAt);
      if (Number.isNaN(d.getTime())) return err("INVALID_INPUT", 400, { fields: { startsAt: "وقت الحصة مش صحيح." }, hint: "وقت الحصة مش تاريخ صحيح." });
      startsAt = d;
    }
    // منع الدبل سبميت: نفس المدرس + نفس الوقت (+/- دقيقة) + نفس العنوان = حصة واحدة بس
    const dup: any = await (M.Meeting as any).findOne({
      title,
      courseId: isId(b.courseId) ? b.courseId : null,
      startsAt: { $gte: new Date(startsAt.getTime() - 60000), $lte: new Date(startsAt.getTime() + 60000) },
    }).lean();
    if (dup) return err("MEETING_DUPLICATE", 409, { hint: "الحصة دي متجدولة بالفعل في نفس الوقت.", meetingId: String(dup._id) });
    const m = await M.Meeting.create({
      title,
      agenda: b.agenda ? String(b.agenda) : "",
      courseId: isId(b.courseId) ? b.courseId : null,
      audience,
      studentIds: Array.isArray(b.studentIds) ? b.studentIds.filter(isId) : [],
      startsAt,
      durationMin: Number(b.durationMin) > 0 ? Number(b.durationMin) : 45,
      provider: b.provider === "zoom" ? "zoom" : "jitsi",
      room: newRoom(String(ctx.user!.tenantId)),
      status: "scheduled",
      createdBy: ctx.user!.userId,
      attendance: [],
    });
    return ok({ meeting: m }, 201);
  });
}

export async function updateMeeting(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    if (!isId(id)) return err("NOT_FOUND", 404);
    const m: any = await M.Meeting.findById(id);
    if (!m) return err("NOT_FOUND", 404);
    const b = ctx.body;
    if (b.title !== undefined) m.title = String(b.title);
    if (b.agenda !== undefined) m.agenda = String(b.agenda);
    if (b.startsAt !== undefined) m.startsAt = new Date(b.startsAt);
    if (b.durationMin !== undefined) m.durationMin = Number(b.durationMin) || 45;
    if (b.audience !== undefined && ["all", "course", "students"].includes(b.audience)) m.audience = b.audience;
    if (b.studentIds !== undefined && Array.isArray(b.studentIds)) m.studentIds = b.studentIds.filter(isId);
    if (b.courseId !== undefined && isId(b.courseId)) m.courseId = b.courseId;
    if (b.status !== undefined && ["scheduled", "live", "ended"].includes(b.status)) {
      m.status = b.status;
      if (b.status === "ended") m.endedAt = new Date();
    }
    await m.save();
    return ok({ meeting: m });
  });
}

export async function deleteMeeting(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher")) return err("FORBIDDEN", 403);
    if (!isId(id)) return err("NOT_FOUND", 404);
    const m = await M.Meeting.findByIdAndDelete(id);
    if (!m) return err("NOT_FOUND", 404);
    return ok({ deleted: true });
  });
}

/** دخول الغرفة: بيتأكد إن الطالب مطرود على القائمة، وبيسجّل الحضور */
export async function joinMeeting(ctx: Ctx, id: string) {
  return inTenant(ctx, async () => {
    if (!isId(id)) return err("NOT_FOUND", 404);
    const m: any = await M.Meeting.findById(id);
    if (!m) return err("NOT_FOUND", 404);
    if (m.status === "ended") return err("MEETING_ENDED", 409);
    const u = ctx.user!;
    const domain = await domainFor(u.tenantId);
    if (u.role === "teacher" || u.role === "platform_admin") {
      // المدرس بيدخل الأول كموديريتور، وده اللي بيفتح الغرفة للطلاب
      if (!m.hostJoinedAt) { m.hostJoinedAt = new Date(); await m.save(); }
      const jwt = isOwnMeetingServer(domain)
        ? meetingJwt({ room: m.room, name: ctx.user!.name || "المدرس", moderator: true, email: ctx.user!.email })
        : null;
      return ok({ room: m.room, provider: m.provider, title: m.title, role: "moderator", domain, hostJoined: true, jwt, meeting: m });
    }
    const sid = await myStudentId(ctx);
    if (!(await canJoin(ctx, m, sid))) return err("NOT_INVITED", 403);
    if (!(m.attendance || []).some((a: any) => String(a.studentId) === sid)) {
      m.attendance.push({ studentId: sid, joinedAt: new Date() });
      await m.save();
    }
    const stu: any = await M.Student.findById(sid).select("name").lean();
    const jwt = isOwnMeetingServer(domain)
      ? meetingJwt({ room: m.room, name: stu?.name || "طالب", moderator: false })
      : null;
    return ok({
      room: m.room, provider: m.provider, title: m.title, role: "participant",
      domain, hostJoined: !!m.hostJoinedAt, jwt, meeting: m,
    });
  });
}
