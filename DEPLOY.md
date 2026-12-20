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
```bash
npx tsc lib/tenant.ts lib/models.ts lib/db.ts --outDir dist --module commonjs --target ES2022 --esModuleInterop --skipLibCheck --moduleResolution node
npm run test              # 12 فحص عزل مستأجرين (بيقرأ من dist، فالمهمة اللي فوق لازم تتشغل الأول)
node scripts/e2e.mjs      # 73 فحص end-to-end (يحتاج سيرفر شغال على 4120 أو BASE=...)
node scripts/seed.mjs     # بيانات مستأجرين كاملين — كل الحسابات بباسورد pass1234
```
نفس فحوص العزل متاحة على السيرفر نفسه: `GET /api/v1/selftest/isolation` (لازم ترجع 12/12).
حسابات الديمو بعد `seed`: `teacher@mahmoud.test` و `teacher@elite.test` (باسورد `pass1234`، و`tenantSlug` = `mahmoud` أو `elite`).
كل الاختبارات بتستخدم MongoDB في الذاكرة — مفيش أي اعتماد على خدمة خارجية.

## 8) قبل الإطلاق التجاري
- Vercel Hobby غير تجاري: أول عميل بيدفع يحتاج خطة Pro.
- التحويلات البنكية للمدرسين غير موصولة: تحتاج مزود مدفوعات + KYC + وجهة بنكية.
- بوابات الدفع المصرية تحتاج حساب تاجر لكل بوابة.
- الواتساب يحتاج WhatsApp Business API ورقم موثّق.
