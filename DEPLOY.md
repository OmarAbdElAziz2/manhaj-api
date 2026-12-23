# نشر الـ Backend — Vercel + MongoDB Atlas M0 (بدون سيرفر وبدون بطاقة)

## 1) قاعدة البيانات (Atlas M0 — مجاني للأبد)
1. أنشئ حساب على cloud.mongodb.com (تسجيل بالإيميل، بدون بطاقة).
2. Create → M0 Free → اختر أقرب منطقة (Frankfurt أو Ireland لمصر).
3. Database Access → Add New Database User (اسم/باسورد قويين) → صلاحية `readWrite` على قاعدة `minhaj`.
4. Network Access → Add IP → `0.0.0.0/0` (Vercel بيخرج من IPs متغيرة).
5. Connect → Drivers → انسخ السلسلة:
   `mongodb+srv://<user>:<pass>@cluster0.xxxxx.mongodb.net/minhaj?retryWrites=true&w=majority`

## 2) التطبيق (Vercel Hobby — مجاني)
```bash
cd platform
npm i -g vercel
vercel login          # بالإيميل
vercel link           # مشروع جديد
```
Environment Variables (Production + Preview):
| المفتاح | القيمة |
|---|---|
| `MONGODB_URI` | سلسلة Atlas أعلاه |
| `AUTH_SECRET` | سلسلة عشوائية ٤٨ حرف (ولّدها: `openssl rand -hex 32`) |
| `NEXT_PUBLIC_APP_URL` | `https://<project>.vercel.app` |
| `AI_PROVIDER` | `free-retrieval` (بدون مفتاح) أو `groq-free` / `gemini-free` / `openai-paid` |
| `GROQ_API_KEY` / `GEMINI_API_KEY` / `OPENAI_API_KEY` | مفتاح المزود المختار فقط |
| `ADMIN_SETUP_KEY` | مفتاح لإنشاء أول أدمن مرة واحدة: `POST /api/v1/auth/signup` بدور `platform_admin` + `setupKey` |
| `CORS_ORIGINS` | اختياري: أصول الواجهة المسموح لها تنادي الـ API، مفصولة بفاصلة (مثال `https://omarabdelaziz2.github.io`). فاضي = كل الأصول مسموحة |

```bash
vercel --prod
```

## 2.1) الواجهة على دومين تاني (اختياري)
الـ API بيدعم الاتنين:
- كوكي جلسة (الأفضل لما الواجهة والـ API على نفس الدومين).
- `Authorization: Bearer <token>` — الـ `token` بيرجع في رد `auth/login` و`auth/signup`، والواجهة الاستاتيكية بتخزنه وتستخدمه. عشان ده يشتغل لازم `CORS_ORIGINS` يتضبط على دومين الواجهة.
- `GET /api/v1/public/courses/<id>` عام بدون تسجيل — بيرجّع الكورس المنشور بس (لصفحة الكورس العامة).

## 3) تعبئة البيانات
```bash
MONGODB_URI="<سلسلة Atlas>" npm run seed
```
بينشئ مستأجرين كاملين (أ. محمود / سنتر النخبة) بمدرسين وطلاب وأولياء أمور وكورسات ودروس وامتحانات ونتائج ومدفوعات.

## 4) التحقق
```bash
curl https://<project>.vercel.app/api/v1/auth/me           # 401 = شغال
curl https://<project>.vercel.app/api/v1/selftest/isolation # 12/12
```

## 5) الأسرار
- مفاتيح بوابات الدفع (فوري/بيموب/إنستاباي) وواتساب ومزود الـ AI: **على السيرفر فقط**، مش في `NEXT_PUBLIC_*`.
- `AUTH_SECRET` لازم يتغير لو اتسرب؛ تغييره بيلغي كل الجلسات.

## 6) الحدود المجانية
- Atlas M0: 512MB تخزين — كافي للديمو والبداية.
- Vercel Hobby: غير تجاري؛ أول عميل بيدفع يحتاج Pro (20$/شهر) — لازم يبقى واضح قبل الإطلاق التجاري.
- الفيديوهات مش على Vercel: استخدم R2/S3 مجاني الحد (Cloudflare R2: 10GB مجانًا).

## 7) الاختبارات (بتشتغل محليًا من غير أي حساب)

> **الأسرار مش في الريبو.** حط الباسورد في `QA_PASSWORD` (وباسورد البذر في `SEED_PASSWORD`) قبل ما تشغّل السكريبتات.
```bash
npx tsc lib/tenant.ts lib/models.ts lib/db.ts --outDir dist --module commonjs --target ES2022 --esModuleInterop --skipLibCheck --moduleResolution node
npm run test              # 12 فحص عزل مستأجرين (بيقرأ من dist، فالمهمة اللي فوق لازم تتشغل الأول)
node scripts/e2e.mjs      # 73 فحص end-to-end (يحتاج سيرفر شغال على 4120 أو BASE=...)
node scripts/seed.mjs     # بيانات مستأجرين كاملين — كل الحسابات بباسورد SEED_PASSWORD من البيئة
```
نفس فحوص العزل متاحة على السيرفر نفسه: `GET /api/v1/selftest/isolation` (لازم ترجع 12/12).
حسابات الديمو بعد `seed`: `teacher@mahmoud.test` و `teacher@elite.test` (الباسورد من `SEED_PASSWORD`، و`tenantSlug` = `mahmoud` أو `elite`).
كل الاختبارات بتستخدم MongoDB في الذاكرة — مفيش أي اعتماد على خدمة خارجية.

## 8) قبل الإطلاق التجاري
- Vercel Hobby غير تجاري: أول عميل بيدفع يحتاج خطة Pro.
- التحويلات البنكية للمدرسين غير موصولة: تحتاج مزود مدفوعات + KYC + وجهة بنكية.
- بوابات الدفع المصرية تحتاج حساب تاجر لكل بوابة.
- الواتساب يحتاج WhatsApp Business API ورقم موثّق.

## 9) دفعة ٢٠٢٦-١٢-٢٣ (المراحل ٤–٦ + الإنترنت الضعيف + PWA)
الدفعة دي مكتوبة في الكود ومدفوعة على git، ومستنية نشر واحد (API + Web).

**API — endpoints جديدة:**
- `GET/POST/PATCH/DELETE /api/v1/skills` و`PUT /api/v1/skills` (ربط درس أو أسئلة امتحان بمهارات)
- `GET /api/v1/mastery/class` و`GET /api/v1/mastery/:studentId`
- `GET /api/v1/memory/activity` و`GET /api/v1/memory/versions[?entityType&entityId]`
- `GET /api/v1/memory/versions/:id` و`POST /api/v1/memory/versions/:id/restore` و`GET /api/v1/memory/impacted`
- `GET /api/v1/rescue` و`POST /api/v1/rescue/scan` و`GET/PATCH /api/v1/rescue/rules` و`GET/PATCH /api/v1/rescue/cases/:id`
- `GET /api/v1/parents/report` و`GET/PATCH /api/v1/parents/report-settings`
- `GET/PATCH /api/v1/me/prefs` و`GET /api/v1/lessons/:id/offline`
- `GET /api/v1/me/overview` بقت بترجّع `studentId` و`role` و`name`

**Web — صفحات جديدة:** `/dashboard/rescue/`، `/dashboard/mastery/`، `/dashboard/memory/`، `/learn/mastery/` + قسم التقرير في `/parent/` + إعدادات التقرير في `/dashboard/parents/` + ربط الأسئلة بالمهارات في `/dashboard/exams/` + تفضيل وضع الإنترنت الضعيف في `/me/`.

**مجموعات جديدة في MongoDB (بتتعمل تلقائيًا عند أول استخدام):** `RescueCase`, `RescueRule`, `Skill`, `LessonSkill`, `QuestionSkill`, `ContentVersion`, `TenantSetting`.

**PWA:** `manifest.webmanifest` + `sw.js` + أيقونات ١٩٢/٥١٢ في `public/` — بتتنسخ جوه `docs/` مع البناء، ولازم النشر يتأكد إن `/manhaj-web/sw.js` و`/manhaj-web/manifest.webmanifest` بيرجّعوا 200.

**تحقق بعد النشر:**
1. `GET /api/v1/rescue` بمدرس على باقة مجانية → 200 وفيه `rules` و`levels` و`stats` (مش 404).
2. `POST /api/v1/rescue/scan` → بيرجّع عدّادات، وبعدها الحالات بتظهر في الصفحة.
3. `GET /api/v1/mastery/class` → بيرجّع `topics` (فاضية لو مفيش مهارات).
4. `GET /api/v1/memory/activity` → 200؛ وأي تعديل درس من الباني بيعمل إصدار جديد.
5. `GET /api/v1/parents/report` بحساب ولي أمر → أقسام التقرير.
6. `GET /api/v1/me/prefs` و`PATCH` بتغيير `lowBandwidth` → بيرجع القيمة الجديدة.
7. `/manhaj-web/sw.js` و`/manhaj-web/manifest.webmanifest` = 200، وفي DevTools → Application → Service Workers مسجّل.
8. `/manhaj-web/dashboard/rescue/` و`/dashboard/mastery/` و`/dashboard/memory/` بتفتح من غير أخطاء وبتحمّل بيانات حقيقية.

**نقطة قرار للمالك:** الميزات الجديدة (الإنقاذ، الإتقان، الذاكرة) مربوطة بالدور (مدرس/مدير منصة) بس، مش مربوطة بحدود الباقة — عشان محدش يفقد حاجة. لو المطلوب إنها تبقى ميزة مدفوعة، نضيفها لمصفوفة الميزات في `lib/features.ts`.

## 10) تشغيل خريطة الإتقان بأرقام حقيقية (بعد أول نشر)
الخطوات دي بتخلي صفحة الإتقان تعرض نسب فعلية بدل «مفيش بيانات»:
1. أنشئ مهارتين: `POST /api/v1/skills` بـ`{"name":"قوانين نيوتن","kind":"topic"}` و`{"name":"حل المعادلات","kind":"skill"}` — خُد `skill._id` من كل رد.
2. اربط أسئلة امتحانات الطالب بالمهارات: `POST /api/v1/skills` بـ`{"examId":"<id>","qIndex":0,"skillIds":["<skill>"]}` (كمان بيقبل `PUT` و`indexes` لمجموعة أسئلة).
3. دخّل الطالب الامتحان من المتصفح (`POST /api/v1/exams/:id/start` بعدها `/submit`) وخلي بعض الإجابات صح وبعضها غلط.
4. `GET /api/v1/mastery/class` هيرجّع `topics[].avg` بأرقام، و`GET /api/v1/mastery/:studentId` هيرجّع إتقان كل مهارة + توصيات.
5. صوّر `/dashboard/mastery/` (المدرس) و`/learn/mastery/` (الطالب).

ملاحظة: المحاولات اللي اتعملت **قبل** ربط السؤال بمهارة مش بتتحسب — لازم محاولة جديدة بعد الربط.
