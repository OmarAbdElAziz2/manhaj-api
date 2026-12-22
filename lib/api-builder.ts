import mongoose from "mongoose";
import { M } from "./models";
import { recalcCourseProgress } from "./progress";
import { inTenant, ok, err, needRole, type Ctx } from "./api-core";
import { recordVersion } from "./memory";
import { canPublish } from "./site";

/** الحقول اللي المدرس يقدر يعدّلها في الكورس من باني الكورسات */
const COURSE_FIELDS = [
  "title", "subtitle", "grade", "subject", "price", "currency", "published",
  "discountPercent", "cap", "startsAt", "endsAt", "certificate", "visibility",
  "cover", "description", "level", "language", "outcomes", "faq", "dripMode", "instructor",
] as const;

const LESSON_FIELDS = [
  "title", "kind", "durationSec", "published", "free", "videoKey", "content",
  "completionRule", "summary", "order", "allowDownload", "audioUrl",
] as const;

const str = (v: any) => (v === undefined || v === null ? undefined : String(v));
const numOr = (v: any, d: number) => (v === undefined || v === null || v === "" || Number.isNaN(Number(v)) ? d : Number(v));
const dateOr = (v: any) => (v ? new Date(v) : null);

function pick(obj: any, keys: readonly string[]) {
  const out: any = {};
  keys.forEach((k) => { if (obj[k] !== undefined) out[k] = obj[k]; });
  return out;
}

const newId = () => new mongoose.Types.ObjectId();

/**
 * باني الكورسات: كل عمليات الشجرة في نقطة واحدة.
 * كل عملية بترجّع الكورس كامل بعد التعديل، فالواجهة بترسم من غير reload.
 */
export async function builderOp(ctx: Ctx, courseId: string) {
  return inTenant(ctx, async () => {
    if (!needRole(ctx, "teacher", "platform_admin")) return err("FORBIDDEN", 403);
    const course: any = await M.Course.findById(courseId);
    if (!course) return err("NOT_FOUND", 404);
    const { op } = ctx.body;
    const b = ctx.body;

    const lessonsInUnit = (uid: string) =>
      (course.lessons as any[]).filter((l) => String(l.unitId) === String(uid));
    const normalize = () => {
      course.chapters.forEach((c: any, i: number) => (c.order = i + 1));
      course.units.forEach((u: any, i: number) => (u.order = i + 1));
      course.lessons.forEach((l: any, i: number) => (l.order = i + 1));
    };

    if (op === "updateCourse") {
      const patch = pick(b, COURSE_FIELDS);
      if (patch.price !== undefined) patch.price = numOr(patch.price, 0);
      if (patch.discountPercent !== undefined) patch.discountPercent = Math.max(0, Math.min(100, numOr(patch.discountPercent, 0)));
      if (patch.cap !== undefined) patch.cap = Math.max(0, numOr(patch.cap, 0));
      if (patch.startsAt !== undefined) patch.startsAt = dateOr(patch.startsAt);
      if (patch.endsAt !== undefined) patch.endsAt = dateOr(patch.endsAt);
      if (patch.published !== undefined) patch.published = !!patch.published;
      if (patch.certificate !== undefined) patch.certificate = !!patch.certificate;
      if (patch.outcomes !== undefined && !Array.isArray(patch.outcomes)) patch.outcomes = [];
      if (patch.faq !== undefined && !Array.isArray(patch.faq)) patch.faq = [];
      const beforeCourse = { title: course.title, subtitle: course.subtitle, description: course.description, price: course.price, outcomes: course.outcomes, faq: course.faq };
      Object.assign(course, patch);
      await course.save();
      const changedFields = Object.keys(patch).join("، ");
      await recordVersion(ctx, {
        entityType: "course", entityId: course._id, courseId: course._id,
        before: beforeCourse,
        after: { title: course.title, subtitle: course.subtitle, description: course.description, price: course.price, outcomes: course.outcomes, faq: course.faq },
        summary: `تعديل بيانات الكورس: ${changedFields}`,
        summaryEn: `Course details changed: ${changedFields}`,
      });
      return ok({ course });
    }

    if (op === "publishCourse") {
      if (b.published) {
        const tenant: any = await M.Tenant.findById(ctx.user!.tenantId).lean();
        if (!(await canPublish(tenant))) {
          return err("SUBSCRIPTION_REQUIRED", 402, { hint: "لازم تفعّل الباقة المجانية قبل ما تنشر كورس." });
        }
      }
      course.published = !!b.published;
      await course.save();
      return ok({ course });
    }

    if (op === "addNode") {
      const level = String(b.level || "lesson");
      const title = String(b.title || (level === "chapter" ? "باب جديد" : level === "unit" ? "وحدة جديدة" : "درس جديد"));
      if (level === "chapter") {
        course.chapters.push({ _id: newId(), title, order: course.chapters.length + 1 });
      } else if (level === "unit") {
        if (!course.chapters.length) return err("CHAPTER_REQUIRED", 409, { hint: "اعمل باب الأول" });
        const chapterId = b.parentId && course.chapters.some((c: any) => String(c._id) === String(b.parentId))
          ? b.parentId : course.chapters[0]._id;
        course.units.push({ _id: newId(), title, order: course.units.length + 1, chapterId, drip: "sequential" });
      } else {
        if (!course.units.length) return err("UNIT_REQUIRED", 409, { hint: "اعمل وحدة الأول" });
        const unitId = b.parentId && course.units.some((u: any) => String(u._id) === String(b.parentId))
          ? b.parentId : course.units[0]._id;
        course.lessons.push({
          _id: newId(), title, order: course.lessons.length + 1, unitId,
          kind: b.kind || "video", published: false, durationSec: numOr(b.durationSec, 0),
          free: !!b.free, content: b.content || "",
        });
      }
      normalize();
      await course.save();
      await recalcCourseProgress(course);
      return ok({ course });
    }

    if (op === "updateLesson") {
      const l: any = (course.lessons as any).id(b.id);
      if (!l) return err("ITEM_NOT_FOUND", 404);
      const patch = pick(b, LESSON_FIELDS);
      if (patch.durationSec !== undefined) patch.durationSec = Math.max(0, numOr(patch.durationSec, 0));
      if (patch.published !== undefined) patch.published = !!patch.published;
      if (patch.free !== undefined) patch.free = !!patch.free;
      const beforeLesson = { title: l.title, content: l.content, summary: l.summary, durationSec: l.durationSec, published: l.published, free: l.free, videoKey: l.videoKey };
      Object.assign(l, patch);
      await course.save();
      await recordVersion(ctx, {
        entityType: "lesson", entityId: l._id, courseId: course._id,
        before: beforeLesson,
        after: { title: l.title, content: l.content, summary: l.summary, durationSec: l.durationSec, published: l.published, free: l.free, videoKey: l.videoKey },
        summary: `تعديل درس «${String(l.title || "")}»: ${Object.keys(patch).join("، ")}`,
        summaryEn: `Lesson "${String(l.title || "")}" changed: ${Object.keys(patch).join(", ")}`,
      });
      return ok({ course });
    }

    if (op === "updateUnit") {
      const u: any = (course.units as any).id(b.id);
      if (!u) return err("ITEM_NOT_FOUND", 404);
      if (b.title !== undefined) u.title = String(b.title);
      if (b.drip !== undefined) u.drip = String(b.drip);
      if (b.unlockAt !== undefined) u.unlockAt = dateOr(b.unlockAt);
      if (b.chapterId !== undefined && course.chapters.some((c: any) => String(c._id) === String(b.chapterId))) u.chapterId = b.chapterId;
      await course.save();
      return ok({ course });
    }

    if (op === "updateChapter") {
      const ch: any = (course.chapters as any).id(b.id);
      if (!ch) return err("ITEM_NOT_FOUND", 404);
      if (b.title !== undefined) ch.title = String(b.title);
      await course.save();
      return ok({ course });
    }

    if (op === "reorder") {
      const level = String(b.level || "lesson");
      const ids: string[] = Array.isArray(b.ids) ? b.ids.map(String) : [];
      const arr: any[] = level === "chapter" ? course.chapters : level === "unit" ? course.units : course.lessons;
      if (!ids.length || ids.length !== arr.length) return err("BAD_ORDER", 400);
      const byId = new Map(arr.map((x) => [String(x._id), x]));
      const next = ids.map((id) => byId.get(id));
      if (next.some((x) => !x)) return err("BAD_ORDER", 400);
      if (level === "chapter") course.chapters = next as any;
      else if (level === "unit") course.units = next as any;
      else course.lessons = next as any;
      normalize();
      await course.save();
      return ok({ course });
    }

    if (op === "moveNode") {
      const level = String(b.level || "lesson");
      if (level === "lesson") {
        const l: any = (course.lessons as any).id(b.id);
        if (!l) return err("ITEM_NOT_FOUND", 404);
        if (!course.units.some((u: any) => String(u._id) === String(b.parentId))) return err("ITEM_NOT_FOUND", 404);
        l.unitId = b.parentId;
      } else if (level === "unit") {
        const u: any = (course.units as any).id(b.id);
        if (!u) return err("ITEM_NOT_FOUND", 404);
        if (!course.chapters.some((c: any) => String(c._id) === String(b.parentId))) return err("ITEM_NOT_FOUND", 404);
        u.chapterId = b.parentId;
      } else return err("BAD_LEVEL", 400);
      normalize();
      await course.save();
      return ok({ course });
    }

    if (op === "duplicate") {
      const level = String(b.level || "lesson");
      if (level === "lesson") {
        const l: any = (course.lessons as any).id(b.id);
        if (!l) return err("ITEM_NOT_FOUND", 404);
        const copy = { ...l.toObject(), _id: newId(), title: `${l.title} (نسخة)`, published: false };
        const idx = course.lessons.findIndex((x: any) => String(x._id) === String(l._id));
        course.lessons.splice(idx + 1, 0, copy);
        normalize();
        await course.save();
        return ok({ course, newId: String(copy._id) });
      }
      if (level === "unit") {
        const u: any = (course.units as any).id(b.id);
        if (!u) return err("ITEM_NOT_FOUND", 404);
        const copyUnit = { ...u.toObject(), _id: newId(), title: `${u.title} (نسخة)` };
        const idx = course.units.findIndex((x: any) => String(x._id) === String(u._id));
        course.units.splice(idx + 1, 0, copyUnit);
        const kids = lessonsInUnit(String(u._id)).map((l: any) => ({
          ...l.toObject(), _id: newId(), unitId: copyUnit._id, title: l.title, published: false,
        }));
        course.lessons.push(...kids);
        normalize();
        await course.save();
        await recalcCourseProgress(course);
        return ok({ course, newId: String(copyUnit._id) });
      }
      if (level === "chapter") {
        const ch: any = (course.chapters as any).id(b.id);
        if (!ch) return err("ITEM_NOT_FOUND", 404);
        const copyChapter = { ...ch.toObject(), _id: newId(), title: `${ch.title} (نسخة)` };
        const idx = course.chapters.findIndex((x: any) => String(x._id) === String(ch._id));
        course.chapters.splice(idx + 1, 0, copyChapter);
        (course.units as any[]).filter((u) => String(u.chapterId) === String(ch._id)).forEach((u) => {
          const copyUnit = { ...u.toObject(), _id: newId(), chapterId: copyChapter._id };
          course.units.push(copyUnit);
          lessonsInUnit(String(u._id)).forEach((l: any) => {
            course.lessons.push({ ...l.toObject(), _id: newId(), unitId: copyUnit._id, published: false });
          });
        });
        normalize();
        await course.save();
        return ok({ course, newId: String(copyChapter._id) });
      }
      if (level === "course") {
        const tenant = await M.Tenant.findById(ctx.user!.tenantId).lean() as any;
        const count = await M.Course.countDocuments({ archived: { $ne: true } });
        const cap = Number(tenant?.limits?.courses ?? 0);
        if (cap > 0 && count >= cap) return err("PLAN_LIMIT_COURSES", 402, { limit: cap, used: count });
        const src = course.toObject();
        const chapters = (src.chapters || []).map((c: any) => ({ ...c, _id: newId() }));
        const chapterMap = new Map((src.chapters || []).map((c: any, i: number) => [String(c._id), chapters[i]._id]));
        const units = (src.units || []).map((u: any) => ({
          ...u, _id: newId(), chapterId: chapterMap.get(String(u.chapterId)) ?? chapters[0]?._id,
        }));
        const unitMap = new Map((src.units || []).map((u: any, i: number) => [String(u._id), units[i]._id]));
        const lessons = (src.lessons || []).map((l: any) => ({
          ...l, _id: newId(), unitId: unitMap.get(String(l.unitId)) ?? units[0]?._id,
        }));
        delete src._id; delete src.createdAt; delete src.updatedAt;
        const copy = await M.Course.create({
          ...src, title: `${course.title} (نسخة)`, published: false, chapters, units, lessons,
        });
        return ok({ course: copy, newCourseId: String(copy._id) }, 201);
      }
      return err("BAD_LEVEL", 400);
    }

    if (op === "deleteNode") {
      const level = String(b.level || "lesson");
      if (level === "lesson") {
        const l: any = (course.lessons as any).id(b.id);
        if (!l) return err("ITEM_NOT_FOUND", 404);
        (course.lessons as any).pull(b.id);
        await M.Exam.deleteMany({ scope: "lesson", scopeId: b.id });
        await M.Attachment.deleteMany({ scope: "lesson", scopeId: b.id });
        await M.WatchEvent.deleteMany({ lessonId: b.id });
      } else if (level === "unit") {
        const u: any = (course.units as any).id(b.id);
        if (!u) return err("ITEM_NOT_FOUND", 404);
        const ids = lessonsInUnit(String(b.id)).map((l: any) => l._id);
        ids.forEach((id) => (course.lessons as any).pull(id));
        (course.units as any).pull(b.id);
        await M.Exam.deleteMany({ scope: "unit", scopeId: b.id });
        await M.Attachment.deleteMany({ scope: "unit", scopeId: b.id });
      } else if (level === "chapter") {
        const ch: any = (course.chapters as any).id(b.id);
        if (!ch) return err("ITEM_NOT_FOUND", 404);
        const unitsInChapter = (course.units as any[]).filter((u) => String(u.chapterId) === String(b.id));
        if (unitsInChapter.length) {
          const target = (course.chapters as any).find((x: any) => String(x._id) !== String(b.id));
          if (!target) return err("LAST_CHAPTER", 409, { hint: "انقل الوحدات لباب تاني أو احذفهم" });
          unitsInChapter.forEach((u) => (u.chapterId = target._id));
        }
        (course.chapters as any).pull(b.id);
      } else return err("BAD_LEVEL", 400);
      normalize();
      await course.save();
      await recalcCourseProgress(course);
      return ok({ course });
    }

    if (op === "attachToLesson") {
      const l: any = (course.lessons as any).id(b.id);
      if (!l) return err("ITEM_NOT_FOUND", 404);
      const a = await M.Attachment.create({
        scope: "lesson", scopeId: l._id, kind: b.kind || "pdf",
        title: String(b.title || "ملف"), sizeMb: numOr(b.sizeMb, 0), key: String(b.key || ""),
      });
      return ok({ attachment: a }, 201);
    }

    if (op === "listAttachments") {
      const files = await M.Attachment.find({ scope: "lesson" }).lean();
      return ok({ files });
    }

    return err("UNKNOWN_OP", 400, {
      hint: `op غير معروف: ${String(op)}. المتاح: updateCourse · publishCourse · addNode · updateLesson · updateUnit · updateChapter · reorder · moveNode · duplicate · deleteNode · attachToLesson · listAttachments`,
      ops: ["updateCourse", "publishCourse", "addNode", "updateLesson", "updateUnit", "updateChapter", "reorder", "moveNode", "duplicate", "deleteNode", "attachToLesson", "listAttachments"],
    });
  });
}
