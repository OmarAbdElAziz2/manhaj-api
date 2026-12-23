import mongoose from "mongoose";
import crypto from "node:crypto";
import { MongoMemoryServer } from "mongodb-memory-server";
import { readFileSync, writeFileSync } from "node:fs";

let uri = process.env.MONGODB_URI;
let mem;
if (!uri) {
  mem = await MongoMemoryServer.create();
  uri = mem.getUri();
  console.log("[seed] no MONGODB_URI — using in-memory MongoDB at", uri);
}
await mongoose.connect(uri);

const { Schema, model, models } = mongoose;
const tenantPlugin = (schema) => {
  schema.pre(/^find/, function () { /* seeding runs cross-tenant explicitly */ });
};
const T = models.Tenant || model("Tenant", new Schema({ name: String, slug: { type: String, unique: true }, kind: String, plan: String, status: String, limits: Object }, { timestamps: true }));
const U = models.User || model("User", new Schema({ tenantId: Schema.Types.ObjectId, role: String, name: String, phone: String, email: String, passwordHash: String, studentId: Schema.Types.ObjectId, parentId: Schema.Types.ObjectId }, { timestamps: true }));
const C = models.Course || model("Course", new Schema({ tenantId: Schema.Types.ObjectId, title: String, subtitle: String, grade: String, subject: String, price: Number, published: Boolean, chapters: [{ title: String, order: Number }], units: [{ title: String, order: Number, chapterId: Schema.Types.ObjectId, drip: String }], lessons: [{ title: String, order: Number, unitId: Schema.Types.ObjectId, kind: String, durationSec: Number, published: Boolean, free: Boolean }] }, { timestamps: true }));
const S = models.Student || model("Student", new Schema({ tenantId: Schema.Types.ObjectId, name: String, phone: String, email: String, grade: String, xp: Number, paid: Boolean, lastSeenAt: Date }, { timestamps: true }));
const P = models.Parent || model("Parent", new Schema({ tenantId: Schema.Types.ObjectId, name: String, phone: String, email: String, digestEnabled: Boolean, messages: [{ from: String, text: String, at: Date, read: Boolean }] }, { timestamps: true }));
const PL = models.ParentLink || model("ParentLink", new Schema({ tenantId: Schema.Types.ObjectId, parentId: Schema.Types.ObjectId, studentId: Schema.Types.ObjectId, code: { type: String, unique: true } }, { timestamps: true }));
const E = models.Exam || model("Exam", new Schema({ tenantId: Schema.Types.ObjectId, courseId: Schema.Types.ObjectId, scope: String, scopeId: Schema.Types.ObjectId, title: String, durationMin: Number, published: Boolean, version: Number, questions: [Object] }, { timestamps: true }));
const A = models.ExamAttempt || model("ExamAttempt", new Schema({ tenantId: Schema.Types.ObjectId, examId: Schema.Types.ObjectId, studentId: Schema.Types.ObjectId, examVersion: Number, answers: [Object], score: Number, maxScore: Number, gradedAt: Date, status: String }, { timestamps: true }));
const EN = models.Enrollment || model("Enrollment", new Schema({ tenantId: Schema.Types.ObjectId, studentId: Schema.Types.ObjectId, courseId: Schema.Types.ObjectId, completedLessons: [Schema.Types.ObjectId], progressPct: Number, paid: Boolean }, { timestamps: true }));
const PAY = models.Payment || model("Payment", new Schema({ tenantId: Schema.Types.ObjectId, studentId: Schema.Types.ObjectId, courseId: Schema.Types.ObjectId, amount: Number, method: String, status: String, reference: String, idempotencyKey: String }, { timestamps: true }));
const INV = models.Invoice || model("Invoice", new Schema({ tenantId: Schema.Types.ObjectId, studentId: Schema.Types.ObjectId, title: String, amount: Number, status: String, issuedAt: Date }, { timestamps: true }));
const V = models.Voucher || model("Voucher", new Schema({ tenantId: Schema.Types.ObjectId, code: { type: String, unique: true }, courseId: Schema.Types.ObjectId, value: Number, used: Boolean, usedBy: Schema.Types.ObjectId }, { timestamps: true }));
const W = models.WatchEvent || model("WatchEvent", new Schema({ tenantId: Schema.Types.ObjectId, studentId: Schema.Types.ObjectId, lessonId: Schema.Types.ObjectId, positionSec: Number, watchedSec: Number, completed: Boolean, at: Date }, { timestamps: true }));

await Promise.all([T, U, C, S, P, PL, E, A, EN, PAY, INV, V, W].map((m) => m.deleteMany({})));

const hash = (pw) => {                       // نفس صيغة lib/auth.ts بالظبط، فالمدرسين يقدروا يدخلوا
  const salt = crypto.randomBytes(16).toString("hex");
  return `scrypt:${salt}:${crypto.scryptSync(pw, salt, 64).toString("hex")}`;
};

async function buildTenant({ slug, name, teacher, subject, courses, students, parentName }) {
  const t = await T.create({ name, slug, kind: "teacher", plan: "pro", status: "active", limits: { students: 2000, courses: 60, storageGb: 100 } });
  const tid = t._id;
  const tu = await U.create({ tenantId: tid, role: "teacher", name: teacher, email: `teacher@${slug}.test`, passwordHash: hash(process.env.SEED_PASSWORD || "set-me-in-env") });
  const createdCourses = [];
  for (const cdef of courses) {
    const course = await C.create({ tenantId: tid, title: cdef.title, subtitle: cdef.subtitle, grade: "الثالث الثانوي", subject, price: cdef.price, published: true, chapters: [], units: [], lessons: [] });
    const ch = course.chapters.create({ title: cdef.chapter, order: 1 });
    course.chapters.push(ch);
    const u1 = course.units.create({ title: cdef.unit, order: 1, chapterId: ch._id, drip: "sequential" });
    course.units.push(u1);
    const lessons = [];
    for (const [i, l] of cdef.lessons.entries()) {
      const les = course.lessons.create({ title: l.title, order: i + 1, unitId: u1._id, kind: "video", durationSec: l.dur, published: true, free: i === 0 });
      course.lessons.push(les);
      lessons.push(les);
    }
    await course.save();
    createdCourses.push({ course, lessons, chapter: ch, unit: u1 });
  }
  const createdStudents = [];
  for (const s of students) {
    const st = await S.create({ tenantId: tid, name: s.name, phone: s.phone, email: s.email, grade: "الثالث الثانوي", xp: s.xp ?? 0, paid: true, lastSeenAt: new Date(Date.now() - (s.daysAgo ?? 1) * 864e5) });
    await U.create({ tenantId: tid, role: "student", name: s.name, email: s.email, passwordHash: hash(process.env.SEED_PASSWORD || "set-me-in-env"), studentId: st._id });
    createdStudents.push(st);
  }
  const parent = await P.create({ tenantId: tid, name: parentName, phone: "01000000000", email: `parent@${slug}.test`, digestEnabled: true, messages: [] });
  await U.create({ tenantId: tid, role: "parent", name: parentName, email: `parent@${slug}.test`, passwordHash: hash(process.env.SEED_PASSWORD || "set-me-in-env"), parentId: parent._id });
  await PL.create({ tenantId: tid, parentId: parent._id, studentId: createdStudents[0]._id, code: `PRT-${slug.toUpperCase().slice(0, 4)}` });

  // تسجيل الطلاب + مشاهدات + امتحانات + نتائج + مدفوعات + فواتير
  for (const [si, st] of createdStudents.entries()) {
    for (const { course, lessons } of createdCourses) {
      const done = lessons.slice(0, 1 + (si % lessons.length));
      await EN.create({ tenantId: tid, studentId: st._id, courseId: course._id, completedLessons: done.map((l) => l._id), progressPct: Math.round((done.length / lessons.length) * 100), paid: true });
      for (const l of lessons) {
        const watched = done.includes(l) ? l.durationSec : Math.floor(l.durationSec * (0.2 + ((si * 7) % 60) / 100));
        await W.create({ tenantId: tid, studentId: st._id, lessonId: l._id, positionSec: watched, watchedSec: watched, completed: done.includes(l), at: new Date(Date.now() - si * 864e5) });
      }
      const exam = await E.create({
        tenantId: tid, courseId: course._id, scope: "lesson", scopeId: lessons[0]._id, title: `امتحان ${lessons[0].title}`,
        durationMin: 20, published: true, version: 1,
        questions: [
          { type: "mcq", text: "أي العبارات صحيحة عن طاقة الفوتون؟", choices: ["تتناسب مع التردد", "تتناسب مع الطول الموجي", "ثابتة", "تتناسب مع الكتلة"], answer: 0, points: 2 },
          { type: "tf", text: "ثابت بلانك وحدة قياسه جول.ثانية.", answer: 0, points: 1 },
        ],
      });
      const score = si % 3 === 0 ? 1 : 3;
      await A.create({ tenantId: tid, examId: exam._id, studentId: st._id, examVersion: 1, answers: [], score, maxScore: 3, gradedAt: new Date(), status: "graded" });
    }
    const pay = await PAY.create({ tenantId: tid, studentId: st._id, courseId: createdCourses[0].course._id, amount: createdCourses[0].course.price, method: si % 2 ? "fawry" : "vodafone", status: "paid", reference: `SEED-${si}`, idempotencyKey: `${slug}-${si}` });
    await INV.create({ tenantId: tid, studentId: st._id, title: "اشتراك الكورس", amount: pay.amount, status: "paid" });
  }
  await V.create({ tenantId: tid, code: `VCH-${slug.toUpperCase().slice(0, 4)}`, courseId: createdCourses[0].course._id, value: createdCourses[0].course.price, used: false });

  return { tenant: t, teacher: tu, parent, students: createdStudents, courses: createdCourses };
}

const a = await buildTenant({
  slug: "mahmoud", name: "أكاديمية الفيزياء", teacher: "أ. محمود عبد الرحمن", subject: "فيزياء", parentName: "أحمد محمد",
  courses: [
    { title: "الفيزياء الحديثة", subtitle: "الباب الثالث", price: 450, chapter: "الباب الثالث — الفيزياء الحديثة", unit: "الوحدة ١ — الفيزياء الذرية",
      lessons: [{ title: "مقدمة: طبيعة الضوء", dur: 2520 }, { title: "تأثير الكهروضوئي", dur: 2280 }, { title: "نموذج بور", dur: 3060 }] },
  ],
  students: [{ name: "يوسف أحمد محمد", phone: "01011111111", email: "youssef@a.test", xp: 2400, daysAgo: 0 }, { name: "مريم طارق", phone: "01022222222", email: "mariam@a.test", xp: 1800, daysAgo: 12 }],
});
const b = await buildTenant({
  slug: "elite", name: "سنتر النخبة", teacher: "أ. سامي فتحي", subject: "رياضيات", parentName: "هشام علي",
  courses: [
    { title: "التفاضل والتكامل", subtitle: "المنهج كامل", price: 700, chapter: "التفاضل — المنهج", unit: "الوحدة ١ — النهايات",
      lessons: [{ title: "النهايات — الجزء الأول", dur: 2700 }, { title: "الاتصال", dur: 2460 }] },
  ],
  students: [{ name: "عمر هشام", phone: "01033333333", email: "omar@b.test", xp: 900, daysAgo: 1 }],
});

console.log("[seed] tenant A:", a.tenant.slug, "students:", a.students.length, "courses:", a.courses.length);
console.log("[seed] tenant B:", b.tenant.slug, "students:", b.students.length, "courses:", b.courses.length);
console.log("[seed] ids for tests:", JSON.stringify({
  tenantA: String(a.tenant._id), tenantB: String(b.tenant._id),
  courseA: String(a.courses[0].course._id), courseB: String(b.courses[0].course._id),
  studentB: String(b.students[0]._id),
}));
if (!process.env.MONGODB_URI) {
  console.log("[seed] in-memory database will be discarded; set MONGODB_URI to persist");
  await mongoose.disconnect(); await mem.stop();
} else {
  console.log("[seed] done against", uri.replace(/\/\/.*@/, "//***@"));
  await mongoose.disconnect();
}
