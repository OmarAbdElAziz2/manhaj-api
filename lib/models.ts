import mongoose, { Schema, model, models } from "mongoose";
import { tenantPlugin } from "./tenant";

const opts = { timestamps: true } as const;
const make = (name: string, schema: Schema, scoped = true) => {
  if (scoped) {
    if (!schema.path("tenantId")) schema.add({ tenantId: { type: Schema.Types.ObjectId, index: true } });
    schema.plugin(tenantPlugin);
  }
  return models[name] || model(name, schema);
};

const tenantSchema = new Schema({
  name: String, slug: { type: String, unique: true }, kind: { type: String, default: "teacher" },
  plan: { type: String, default: "trial" },
  limits: { students: { type: Number, default: 50 }, courses: { type: Number, default: 3 }, storageGb: { type: Number, default: 5 } },
  status: { type: String, default: "trial" }, theme: { type: String, default: "noor" },
  subscriptionEndsAt: Date, archiveAt: Date, subscribedAt: Date, lastPlan: String,
  providerType: { type: String, default: "teacher" },
  meetingDomain: String,
  subjects: [String], stages: [String], city: String, bio: String,
  verified: { type: Boolean, default: false }, rating: { type: Number, default: 0 },
  site: {
    published: Boolean,
    sections: Schema.Types.Mixed,
    content: Schema.Types.Mixed,
    brandColor: String,
    accentColor: String,
    template: String,
    logoText: String,
    logoUrl: String,
    heroImage: String,
    seo: Schema.Types.Mixed,
    publishedSections: Schema.Types.Mixed,
    publishedSeo: Schema.Types.Mixed,
    publishedTemplate: String,
    publishedBrandColor: String,
    publishedAccentColor: String,
    publishedLogoText: String,
    publishedLogoUrl: String,
    publishedHeroImage: String,
    publishedAt: Date,
    updatedAt: Date,
  },
}, opts);

const userSchema = new Schema({
  tenantId: { type: Schema.Types.ObjectId, ref: "Tenant", index: true },
  role: { type: String, enum: ["teacher", "student", "parent", "platform_admin", "team"], required: true },
  name: String, phone: { type: String, index: true }, email: { type: String, index: true },
  passwordHash: String, studentId: Schema.Types.ObjectId, parentId: Schema.Types.ObjectId, teamMemberId: Schema.Types.ObjectId,
  emailLower: { type: String, index: true },
  active: { type: Boolean, default: true },
  // تفضيلات الطالب (وضع الإنترنت الضعيف وغيره)
  prefs: { type: Schema.Types.Mixed, default: {} },
}, opts);

const courseSchema = new Schema({
  title: String, subtitle: String, grade: String, subject: String,
  price: { type: Number, default: 0 }, monthlyPrice: { type: Number, default: 0 }, published: { type: Boolean, default: false },
  archived: { type: Boolean, default: false }, archivedAt: Date,
  currency: { type: String, default: "EGP" },
  discountPercent: { type: Number, default: 0 },
  cap: { type: Number, default: 0 },
  startsAt: Date, endsAt: Date,
  certificate: { type: Boolean, default: false },
  visibility: { type: String, enum: ["public", "link"], default: "public" },
  cover: String, description: String, level: String, language: { type: String, default: "ar" },
  outcomes: [String], faq: [{ q: String, a: String }],
  dripMode: { type: String, default: "open" },
  instructor: { name: String, bio: String, avatar: String },
  chapters: [{ title: String, order: Number }],
  units: [{ title: String, order: Number, chapterId: Schema.Types.ObjectId, drip: { type: String, default: "sequential" }, unlockAt: Date }],
  lessons: [{ title: String, order: Number, unitId: Schema.Types.ObjectId, kind: { type: String, default: "video" },
    durationSec: { type: Number, default: 0 }, published: { type: Boolean, default: false }, free: Boolean, videoKey: String, content: String,
    allowDownload: { type: Boolean, default: false }, audioUrl: String,
    summary: String, completionRule: { type: String, default: "watch90" },
    checkpoints: [{ atSec: Number, question: String, choices: [String], answer: Number }] }],
}, opts);
courseSchema.index({ tenantId: 1, published: 1 });

userSchema.index({ tenantId: 1, emailLower: 1 }, { unique: true, sparse: true });
const studentSchema = new Schema({
  name: String, phone: String, email: String, grade: String, xp: { type: Number, default: 0 },
  paid: { type: Boolean, default: false }, lastSeenAt: Date,
  status: { type: String, enum: ["active", "paused", "left"], default: "active" },
  cohortIds: [Schema.Types.ObjectId],
  guardianName: String, guardianPhone: String, guardianEmail: String,
  joinedAt: { type: Date, default: Date.now },
  source: { type: String, enum: ["signup", "code", "manual"], default: "signup" },
  tags: [String],
  notesCount: { type: Number, default: 0 },
}, opts);

const studentNoteSchema = new Schema({
  studentId: Schema.Types.ObjectId, body: String, authorId: Schema.Types.ObjectId,
  authorName: String, kind: { type: String, enum: ["note", "call", "warning", "praise"], default: "note" },
}, opts);

const attendanceSchema = new Schema({
  studentId: Schema.Types.ObjectId, courseId: Schema.Types.ObjectId, date: String,
  status: { type: String, enum: ["present", "absent", "late", "excused"], default: "present" },
  note: String, markedBy: String,
}, opts);

const gradeSchema = new Schema({
  studentId: Schema.Types.ObjectId, courseId: Schema.Types.ObjectId, title: String,
  score: Number, max: { type: Number, default: 100 }, date: String, note: String,
}, opts);

const cohortSchema = new Schema({
  name: String, note: String, color: String, courseId: Schema.Types.ObjectId,
  studentIds: [Schema.Types.ObjectId], kind: { type: String, enum: ["cohort", "course"], default: "cohort" },
}, opts);

const parentSchema = new Schema({
  name: String, phone: String, email: String, digestEnabled: { type: Boolean, default: true },
  messages: [{ from: String, text: String, at: Date, read: Boolean }],
}, opts);

const parentLinkSchema = new Schema({
  parentId: { type: Schema.Types.ObjectId, ref: "Parent" }, studentId: { type: Schema.Types.ObjectId, ref: "Student" },
  code: { type: String, unique: true },
}, opts);

const attachmentSchema = new Schema({
  scope: { type: String, enum: ["lesson", "unit", "chapter"] }, scopeId: Schema.Types.ObjectId,
  kind: { type: String, enum: ["pdf", "doc", "image"] }, title: String, sizeMb: Number, key: String,
}, opts);

const examSchema = new Schema({
  courseId: Schema.Types.ObjectId, scope: { type: String, enum: ["lesson", "unit", "chapter"], default: "lesson" },
  scopeId: Schema.Types.ObjectId, title: String, durationMin: { type: Number, default: 20 },
  published: { type: Boolean, default: false },
  version: { type: Number, default: 1 },
  shuffle: { type: Boolean, default: false }, tabSwitchBlock: { type: Boolean, default: true },
  questions: [{ type: { type: String, enum: ["mcq", "tf", "essay"] }, text: String, choices: [String], answer: Number, points: { type: Number, default: 1 } }],
}, opts);

const attemptSchema = new Schema({
  examId: Schema.Types.ObjectId, studentId: Schema.Types.ObjectId, examVersion: Number,
  answers: [{ qIndex: Number, value: Schema.Types.Mixed }],
  score: Number, maxScore: Number, gradedAt: Date, status: { type: String, default: "graded" },
  startedAt: Date, deadlineAt: Date, submittedAt: Date, late: { type: Boolean, default: false }, tabSwitches: { type: Number, default: 0 },
  // ترتيب الأسئلة اللي الطالب شافها (فهارس في exam.questions) — عشان التصحيح يطابق
  order: [Number],
}, opts);
attemptSchema.index({ tenantId: 1, examId: 1, studentId: 1 });

const enrollmentSchema = new Schema({
  studentId: Schema.Types.ObjectId, courseId: Schema.Types.ObjectId,
  completedLessons: [Schema.Types.ObjectId], progressPct: { type: Number, default: 0 }, paid: { type: Boolean, default: false },
  installments: [{ n: Number, amount: Number, dueAt: Date, paidAt: Date, status: { type: String, enum: ["due", "paid"], default: "due" } }],
  paidTotal: { type: Number, default: 0 }, totalPrice: Number,
}, opts);
enrollmentSchema.index({ tenantId: 1, studentId: 1, courseId: 1 }, { unique: true });

const paymentSchema = new Schema({
  studentId: Schema.Types.ObjectId, courseId: Schema.Types.ObjectId, amount: Number,
  method: { type: String, enum: ["fawry", "vodafone", "instapay", "card", "voucher"] },
  status: { type: String, enum: ["pending", "paid", "failed", "refunded"], default: "pending" },
  reference: String, idempotencyKey: { type: String, unique: true, sparse: true },
}, opts);

const invoiceSchema = new Schema({
  studentId: Schema.Types.ObjectId, intentId: Schema.Types.ObjectId, title: String, amount: Number,
  status: { type: String, enum: ["paid", "open", "refunded"], default: "open" }, issuedAt: { type: Date, default: Date.now },
  refundedAt: Date, refundedAmount: Number,
}, opts);

const voucherSchema = new Schema({
  code: { type: String, unique: true }, courseId: Schema.Types.ObjectId, value: Number,
  used: { type: Boolean, default: false }, usedBy: Schema.Types.ObjectId,
}, opts);


/* ===== منظومة الدفع: نوايا الدفع، أحداث الـwebhook، المرتجعات، إعدادات الدفع ===== */
const paymentIntentSchema = new Schema({
  tenantId: { type: Schema.Types.ObjectId, ref: "Tenant", index: true },
  kind: { type: String, enum: ["course", "course_monthly", "plan", "tool", "wallet_topup", "installment", "booking"], default: "course" },
  refId: Schema.Types.ObjectId,
  studentId: Schema.Types.ObjectId,
  amountPiastres: Number, currency: { type: String, default: "EGP" },
  status: { type: String, enum: ["pending", "authorized", "paid", "failed", "refunded", "expired", "canceled"], default: "pending" },
  provider: { type: String, default: "mock" },
  providerRef: { type: String, index: true },
  idempotencyKey: { type: String, unique: true, sparse: true },
  checkoutUrl: String,
  description: String,
  couponCode: String, discountPiastres: { type: Number, default: 0 },
  metadata: Schema.Types.Mixed,
  paidAt: Date, refundedPiastres: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now },
}, opts);
paymentIntentSchema.index({ tenantId: 1, createdAt: -1 });

const webhookEventSchema = new Schema({
  provider: String, eventId: String, eventType: String,
  intentId: Schema.Types.ObjectId, providerRef: String,
  signatureOk: Boolean, handled: Boolean, note: String,
  raw: Schema.Types.Mixed,
  receivedAt: { type: Date, default: Date.now },
}, opts);
webhookEventSchema.index({ provider: 1, eventId: 1 });

const refundSchema = new Schema({
  tenantId: Schema.Types.ObjectId, intentId: Schema.Types.ObjectId,
  amountPiastres: Number, reason: String,
  status: { type: String, enum: ["pending", "succeeded", "failed"], default: "pending" },
  provider: String, providerRef: String,
  idempotencyKey: { type: String, unique: true, sparse: true },
  createdAt: { type: Date, default: Date.now },
}, opts);

/** إعدادات الدفع على مستوى المنصة — المفاتيح متشفّرة */
const platformSettingsSchema = new Schema({
  key: { type: String, unique: true, default: "payments" },
  provider: { type: String, default: "mock" },
  mode: { type: String, enum: ["test", "live"], default: "test" },
  apiKeyEnc: String, hmacSecretEnc: String, iframeId: String,
  integrationIds: Schema.Types.Mixed,
  updatedBy: Schema.Types.ObjectId, updatedAt: Date,
}, opts);


/** نقاط السلوك — على السيرفر عشان تشتغل من أي جهاز وتظهر في ترتيب الطلاب */
const behaviorPointSchema = new Schema({
  studentId: { type: Schema.Types.ObjectId, index: true },
  points: { type: Number, default: 1 },
  reason: { type: String, default: "مشاركة" },
  byUserId: Schema.Types.ObjectId,
  at: { type: Date, default: Date.now },
}, opts);
behaviorPointSchema.index({ tenantId: 1, studentId: 1 });


/** سجل نشاط الأكاديمية/المنصة — أساس «ذاكرة الأكاديمية» */
const activityLogSchema = new Schema({
  tenantId: { type: Schema.Types.ObjectId, index: true },
  actorUserId: Schema.Types.ObjectId,
  action: String, entity: String, entityId: Schema.Types.ObjectId,
  meta: Schema.Types.Mixed,
  at: { type: Date, default: Date.now },
}, opts);
activityLogSchema.index({ tenantId: 1, at: -1 });

const watchSchema = new Schema({
  studentId: Schema.Types.ObjectId, lessonId: Schema.Types.ObjectId,
  positionSec: Number, watchedSec: Number, completed: Boolean, at: { type: Date, default: Date.now },
}, opts);
watchSchema.index({ tenantId: 1, lessonId: 1 });

const reportSchema = new Schema({
  studentId: Schema.Types.ObjectId, parentId: Schema.Types.ObjectId,
  channel: { type: String, default: "inapp" }, body: String, sentAt: Date,
}, opts);

const assignmentSchema = new Schema({
  courseId: Schema.Types.ObjectId,
  scope: { type: String, enum: ["lesson", "unit"], default: "lesson" },
  scopeId: Schema.Types.ObjectId,
  title: String, instructions: String, dueAt: Date, maxMark: { type: Number, default: 10 },
}, opts);

const submissionSchema = new Schema({
  assignmentId: Schema.Types.ObjectId, studentId: Schema.Types.ObjectId,
  images: [String], submittedAt: { type: Date, default: Date.now },
  late: { type: Boolean, default: false },
  mark: Number, comment: String, gradedAt: Date,
  autoGrade: { marks: [Number], confidence: Number, model: String, mode: String, at: Date },
  status: { type: String, enum: ["pending", "graded"], default: "pending" },
}, opts);
submissionSchema.index({ tenantId: 1, assignmentId: 1, studentId: 1 }, { unique: true });

const questionSchema = new Schema({
  subject: String, grade: String, lessonId: Schema.Types.ObjectId, courseId: Schema.Types.ObjectId,
  difficulty: { type: String, enum: ["easy", "medium", "hard"], default: "medium" },
  type: { type: String, enum: ["mcq", "tf", "essay"], default: "mcq" },
  text: String, choices: [String], answer: Number, points: { type: Number, default: 1 },
  tags: [String], source: { type: String, default: "manual" },
}, opts);
questionSchema.index({ tenantId: 1, subject: 1, grade: 1, difficulty: 1 });

const couponSchema = new Schema({
  code: { type: String, unique: true },
  type: { type: String, enum: ["percent", "fixed"], default: "percent" },
  // قيمة الخصم إلزامية وأكبر من صفر — والنسبة مابتعديش ١٠٠٪
  value: {
    type: Number,
    required: [true, "قيمة الخصم مطلوبة"],
    validate: {
      validator(this: any, v: number) {
        if (!Number.isFinite(v) || v <= 0) return false;
        if (String(this?.type || "percent") === "percent" && v > 100) return false;
        return true;
      },
      message: "قيمة الخصم لازم تكون أكبر من صفر، والنسبة مابتعديش ١٠٠٪",
    },
  },
  cap: Number, expiresAt: Date,
  usageLimit: { type: Number, default: 100 }, usedCount: { type: Number, default: 0 },
  scope: { type: String, enum: ["course", "all"], default: "all" },
  courseId: Schema.Types.ObjectId, active: { type: Boolean, default: true },
}, opts);

const chunkSchema = new Schema({
  courseId: Schema.Types.ObjectId, unitId: Schema.Types.ObjectId, lessonId: Schema.Types.ObjectId,
  ord: Number, text: String, source: { type: String, default: "lesson" }, tokens: Number,
  embedding: [Number], embeddingModel: String,
}, opts);
chunkSchema.index({ tenantId: 1, lessonId: 1 });
chunkSchema.index({ tenantId: 1, courseId: 1 });

const tutorSchema = new Schema({
  studentId: Schema.Types.ObjectId, courseId: Schema.Types.ObjectId, lessonId: Schema.Types.ObjectId,
  question: String, answer: String,
  citations: [{ lessonId: Schema.Types.ObjectId, title: String, snippet: String }],
  answered: Boolean, escalated: Boolean, mode: String, provider: String,
  answeredBy: Schema.Types.ObjectId, answeredAt: Date,
  tokensIn: Number, tokensOut: Number, at: { type: Date, default: Date.now },
}, opts);
tutorSchema.index({ tenantId: 1, at: -1 });
tutorSchema.index({ tenantId: 1, lessonId: 1 });

const usageSchema = new Schema({
  month: String, questions: { type: Number, default: 0 },
  tokensIn: { type: Number, default: 0 }, tokensOut: { type: Number, default: 0 },
  capQuestions: { type: Number, default: 2000 },
}, opts);
usageSchema.index({ tenantId: 1, month: 1 }, { unique: true });

const ledgerSchema = new Schema({
  type: { type: String, enum: ["sale", "commission", "payout", "refund", "adjustment", "topup"] },
  amount: Number, currency: { type: String, default: "EGP" },
  refKind: String, refId: Schema.Types.ObjectId,
  note: String, at: { type: Date, default: Date.now },
}, opts);
ledgerSchema.index({ tenantId: 1, at: -1 });

const payoutSchema = new Schema({
  amount: Number, status: { type: String, enum: ["requested", "approved", "paid", "rejected"], default: "requested" },
  requestedAt: { type: Date, default: Date.now }, decidedAt: Date, decidedBy: Schema.Types.ObjectId,
  note: String, destination: { type: String, default: "not_configured" },
}, opts);

const groupSchema = new Schema({
  courseId: Schema.Types.ObjectId, name: String, studentIds: [Schema.Types.ObjectId], note: String,
}, opts);

const certSchema = new Schema({
  studentId: Schema.Types.ObjectId, courseId: Schema.Types.ObjectId,
  serial: { type: String, unique: true }, issuedAt: { type: Date, default: Date.now },
  progressAtIssue: Number, title: String,
  templateId: Schema.Types.ObjectId,
  studentName: String, academyName: String, courseTitle: String, scoreText: String,
  examId: Schema.Types.ObjectId, contestId: Schema.Types.ObjectId, lessonId: Schema.Types.ObjectId,
  source: { type: String, enum: ["manual", "bulk", "auto"], default: "manual" },
  revokedAt: Date,
}, opts);

const certTemplateSchema = new Schema({
  name: String,
  nameEn: String,
  style: { type: String, default: "classic" },
  orientation: { type: String, enum: ["landscape", "portrait"], default: "landscape" },
  title: { type: String, default: "شهادة إتمام" },
  subtitle: String,
  body: { type: String, default: "تشهد أكاديمية {{academy}} بأن الطالب {{student}} قد أتم بنجاح {{course}}." },
  footer: { type: String, default: "{{date}}" },
  brandColor: { type: String, default: "#0e5c4a" },
  accentColor: { type: String, default: "#c8912f" },
  logoUrl: String, sealText: String, signatureUrl: String, signatureName: String,
  showQr: { type: Boolean, default: true },
  rule: { type: String, enum: ["manual", "course_complete", "exam_pass", "contest_rank"], default: "manual" },
  ruleCourseId: Schema.Types.ObjectId, ruleExamId: Schema.Types.ObjectId,
  rulePassPercent: { type: Number, default: 60 },
  active: { type: Boolean, default: true },
}, opts);

const slotSchema = new Schema({
  courseId: Schema.Types.ObjectId, groupId: Schema.Types.ObjectId, title: String,
  day: { type: Number, min: 0, max: 6 }, startMin: Number, endMin: Number, room: String,
}, opts);
slotSchema.index({ tenantId: 1, day: 1, startMin: 1 });

const referralSchema = new Schema({
  code: { type: String, unique: true }, ownerStudentId: Schema.Types.ObjectId,
  kind: { type: String, enum: ["percent", "credit"], default: "credit" },
  value: Number, courseId: Schema.Types.ObjectId, usedBy: [Schema.Types.ObjectId],
  limit: { type: Number, default: 50 }, active: { type: Boolean, default: true },
}, opts);

const bookingSchema = new Schema({
  courseId: Schema.Types.ObjectId, studentId: Schema.Types.ObjectId, teacherNote: String,
  date: String, startMin: Number, endMin: Number, price: Number,
  status: { type: String, enum: ["requested", "confirmed", "paid", "cancelled"], default: "requested" },
  paidAt: Date, intentId: Schema.Types.ObjectId,
}, opts);

const sessionSchema = new Schema({
  userId: Schema.Types.ObjectId, jti: String, ua: String, ip: String,
  at: { type: Date, default: Date.now }, revokedAt: Date,
}, opts);
sessionSchema.index({ tenantId: 1, userId: 1, at: -1 });

const contestSchema = new Schema({
  title: String, description: String, prize: String,
  startsAt: Date, endsAt: Date, durationMin: { type: Number, default: 30 },
  published: { type: Boolean, default: true },
  questions: [{ q: String, options: [String], correct: Number, points: { type: Number, default: 1 } }],
}, opts);
const contestEntrySchema = new Schema({
  contestId: Schema.Types.ObjectId, studentId: Schema.Types.ObjectId,
  studentName: String,
  startedAt: Date, deadline: Date, submittedAt: Date,
  answers: [Number], score: { type: Number, default: 0 }, total: { type: Number, default: 0 },
}, opts);
contestEntrySchema.index({ tenantId: 1, contestId: 1, studentId: 1 }, { unique: true });

const meetingSchema = new Schema({
  title: String, agenda: String,
  courseId: Schema.Types.ObjectId,
  startsAt: Date, durationMin: { type: Number, default: 45 },
  provider: { type: String, enum: ["jitsi", "zoom"], default: "jitsi" },
  room: String,
  audience: { type: String, enum: ["all", "course", "students"], default: "course" },
  studentIds: [Schema.Types.ObjectId],
  status: { type: String, enum: ["scheduled", "live", "ended"], default: "scheduled" },
  createdBy: Schema.Types.ObjectId,
  endedAt: Date, recordingUrl: String, hostJoinedAt: Date,
  attendance: [{ studentId: Schema.Types.ObjectId, joinedAt: Date }],
}, opts);
meetingSchema.index({ tenantId: 1, startsAt: -1 });

const accessCodeSchema = new Schema({
  code: { type: String, unique: true },
  label: String,
  scope: { type: String, enum: ["all", "courses"], default: "all" },
  courseIds: [Schema.Types.ObjectId],
  expiresAt: Date, usageCap: { type: Number, default: 0 }, usedCount: { type: Number, default: 0 },
  active: { type: Boolean, default: true },
  createdBy: Schema.Types.ObjectId, lastUsedAt: Date,
}, opts);
accessCodeSchema.index({ tenantId: 1, createdAt: -1 });

export 
/* ===== سجل الميزات والباقات (على مستوى المنصة) ===== */
const teamRoleSchema = new Schema({
  key: String, name: String, perms: [String], isPreset: { type: Boolean, default: false },
}, opts);

const teamMemberSchema = new Schema({
  name: String, email: { type: String, index: true }, phone: String,
  passwordHash: String, roleId: Schema.Types.ObjectId, active: { type: Boolean, default: true },
  lastSeenAt: Date,
}, opts);

const planSchema = new Schema({
  slug: { type: String, unique: true, required: true },
  name: String, tagline: String,
  price: { type: Number, default: 0 }, currency: { type: String, default: "EGP" },
  priceMonthly: { type: Number, default: 0 },
  priceYearly: { type: Number, default: 0 },
  limits: { courses: { type: Number, default: 0 }, students: { type: Number, default: 0 } },
  featuresCustom: { type: Boolean, default: false },
  days: { type: Number, default: 30 },
  features: [String],
  isDefault: { type: Boolean, default: false },
  available: { type: Boolean, default: true },
  sort: { type: Number, default: 100 },
}, opts);

const deckSchema = new Schema({
  name: String, courseId: Schema.Types.ObjectId, note: String,
  cards: [{ front: String, back: String, hint: String }],
  published: { type: Boolean, default: true },
}, opts);

const toolPurchaseSchema = new Schema({
  toolId: String, userId: Schema.Types.ObjectId, price: { type: Number, default: 0 },
  days: { type: Number, default: 0 },
  status: { type: String, enum: ["pending", "active", "expired", "rejected"], default: "pending" },
  startsAt: Date, expiresAt: Date, decidedAt: Date, note: String,
}, opts);

const contentVersionSchema = new Schema({
  entityType: { type: String, enum: ["course", "lesson", "exam", "question", "assignment", "note", "attachment"], default: "lesson" },
  entityId: { type: Schema.Types.ObjectId },
  courseId: { type: Schema.Types.ObjectId, ref: "Course" },
  version: { type: Number, default: 1 },
  op: { type: String, default: "update" },
  summary: String,
  summaryEn: String,
  before: Schema.Types.Mixed,
  after: Schema.Types.Mixed,
  userId: { type: Schema.Types.ObjectId },
  userName: String,
  at: { type: Date, default: Date.now },
}, opts);
contentVersionSchema.index({ tenantId: 1, entityType: 1, entityId: 1, version: -1 });
contentVersionSchema.index({ tenantId: 1, at: -1 });

const skillSchema = new Schema({
  kind: { type: String, enum: ["topic", "skill", "concept", "objective", "unit"], default: "topic" },
  name: String,
  parentId: { type: Schema.Types.ObjectId, ref: "Skill" },
  courseId: { type: Schema.Types.ObjectId, ref: "Course" },
  note: String,
  sort: { type: Number, default: 100 },
}, opts);

/** ربط الدروس بالمهارات */
const lessonSkillSchema = new Schema({
  courseId: { type: Schema.Types.ObjectId, ref: "Course" },
  lessonId: { type: Schema.Types.ObjectId },
  skillIds: [Schema.Types.ObjectId],
}, opts);
lessonSkillSchema.index({ tenantId: 1, courseId: 1, lessonId: 1 }, { unique: true });

/** ربط أسئلة الامتحان بالمهارات — منفصل عن الامتحان نفسه عشان تعديل التصنيف مايغيّرش امتحانات قديمة */
const questionSkillSchema = new Schema({
  examId: { type: Schema.Types.ObjectId, ref: "Exam" },
  qIndex: Number,
  skillIds: [Schema.Types.ObjectId],
  difficulty: { type: String, enum: ["easy", "medium", "hard"], default: "medium" },
}, opts);
questionSkillSchema.index({ tenantId: 1, examId: 1, qIndex: 1 }, { unique: true });

/** إعدادات خاصة بكل أكاديمية (مشتركة على مستوى المنصة لأ) */
const tenantSettingSchema = new Schema({
  key: String,
  value: Schema.Types.Mixed,
}, opts);
tenantSettingSchema.index({ tenantId: 1, key: 1 }, { unique: true });

const rescueRuleSchema = new Schema({
  key: String,
  label: String,
  weight: { type: Number, default: 10 },
  enabled: { type: Boolean, default: true },
  params: Schema.Types.Mixed,
  sort: { type: Number, default: 100 },
}, opts);

const rescueCaseSchema = new Schema({
  studentId: { type: Schema.Types.ObjectId, ref: "Student" },
  studentName: String,
  courseId: { type: Schema.Types.ObjectId, ref: "Course" },
  courseTitle: String,
  groupName: String,
  type: { type: String, default: "engagement" },
  score: { type: Number, default: 0 },
  severity: { type: String, enum: ["watch", "declining", "urgent"], default: "watch" },
  reasons: [String],
  reasonsEn: [String],
  signals: Schema.Types.Mixed,
  detectedAt: { type: Date, default: Date.now },
  lastScanAt: Date,
  ownerUserId: Schema.Types.ObjectId,
  ownerName: String,
  actionRequired: String,
  status: { type: String, enum: ["open", "in_progress", "resolved", "dismissed"], default: "open" },
  resolvedAt: Date,
  outcome: Schema.Types.Mixed,
  history: [{ at: Date, kind: String, text: String, byName: String }],
}, opts);
rescueCaseSchema.index({ tenantId: 1, status: 1, detectedAt: -1 });
rescueCaseSchema.index({ tenantId: 1, studentId: 1, courseId: 1 });

const settingSchema = new Schema({
  key: { type: String, unique: true, required: true },
  value: Schema.Types.Mixed,
}, opts);

export const M = {
  Tenant: make("Tenant", tenantSchema, false),
  AccessCode: make("AccessCode", accessCodeSchema),
  Meeting: make("Meeting", meetingSchema),
  Contest: make("Contest", contestSchema),
  ContestEntry: make("ContestEntry", contestEntrySchema),
  User: make("User", userSchema),
  Course: make("Course", courseSchema),
  Student: make("Student", studentSchema),
  Parent: make("Parent", parentSchema),
  ParentLink: make("ParentLink", parentLinkSchema),
  Attachment: make("Attachment", attachmentSchema),
  Exam: make("Exam", examSchema),
  ExamAttempt: make("ExamAttempt", attemptSchema),
  Enrollment: make("Enrollment", enrollmentSchema),
  Payment: make("Payment", paymentSchema),
  Invoice: make("Invoice", invoiceSchema),
  Voucher: make("Voucher", voucherSchema),
  WatchEvent: make("WatchEvent", watchSchema),
  Report: make("Report", reportSchema),
  Assignment: make("Assignment", assignmentSchema),
  Submission: make("Submission", submissionSchema),
  Question: make("Question", questionSchema),
  Coupon: make("Coupon", couponSchema),
  Chunk: make("Chunk", chunkSchema),
  TutorQuestion: make("TutorQuestion", tutorSchema),
  Usage: make("Usage", usageSchema),
  LedgerEntry: make("LedgerEntry", ledgerSchema),
  Payout: make("Payout", payoutSchema),
  PaymentIntent: make("PaymentIntent", paymentIntentSchema),
  WebhookEvent: make("WebhookEvent", webhookEventSchema),
  Refund: make("Refund", refundSchema),
  PlatformSettings: make("PlatformSettings", platformSettingsSchema),
  BehaviorPoint: make("BehaviorPoint", behaviorPointSchema),
  ActivityLog: make("ActivityLog", activityLogSchema),
  Group: make("Group", groupSchema),
  StudentNote: make("StudentNote", studentNoteSchema),
  Attendance: make("Attendance", attendanceSchema),
  Grade: make("Grade", gradeSchema),
  Cohort: make("Cohort", cohortSchema),
  Certificate: make("Certificate", certSchema),
  CertificateTemplate: make("CertificateTemplate", certTemplateSchema),
  Slot: make("Slot", slotSchema),
  Referral: make("Referral", referralSchema),
  Booking: make("Booking", bookingSchema),
  Session: make("Session", sessionSchema),
  TeamRole: make("TeamRole", teamRoleSchema),
  TeamMember: make("TeamMember", teamMemberSchema),
  Plan: make("Plan", planSchema, false),
  ToolPurchase: make("ToolPurchase", toolPurchaseSchema),
  Deck: make("Deck", deckSchema),
  Setting: make("Setting", settingSchema, false),
  ContentVersion: make("ContentVersion", contentVersionSchema),
  TenantSetting: make("TenantSetting", tenantSettingSchema),
  Skill: make("Skill", skillSchema),
  LessonSkill: make("LessonSkill", lessonSkillSchema),
  QuestionSkill: make("QuestionSkill", questionSkillSchema),
  RescueRule: make("RescueRule", rescueRuleSchema),
  RescueCase: make("RescueCase", rescueCaseSchema),
};
export { mongoose, models };
