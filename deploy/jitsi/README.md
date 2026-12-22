# Jitsi الخاص بمنهاج

الغرفة بقت جوه الموقع فعلًا بدل ما تفتح في تاب جديد، والدخول محمي بـJWT من الـAPI بتاعنا.

## ١. قبل ما تبدأ
- سيرفر Oracle Cloud Always Free (Ampere A1: ٤ أنوية / ٢٤ جيجا) أو أي VPS بذاكرة ٤ جيجا+.
- دومين: `meet.manhaj.app` → A record على IP السيرفر.
- بورتات مفتوحة في Security List / Firewall:
  - `80/tcp`, `443/tcp`, `443/udp` (HTTP/3)
  - `10000/udp` (JVB media)
  - `4443/tcp` (JVB TCP fallback)
  - `3478/udp`, `3478/tcp`, `49160-49200/udp` (TURN)

## ٢. التنصيب
```bash
sudo apt update && sudo apt install -y docker.io docker-compose-plugin
git clone <repo> manhaj && cd manhaj/deploy/jitsi
cp .env.example .env && nano .env      # املأ PUBLIC_IP وJWT_APP_SECRET
docker compose up -d
docker compose logs -f web             # لحد ما تشوف nginx جاهز
```
Caddy بيجيب شهادة Let's Encrypt تلقائيًا على أول طلب لـ`https://meet.manhaj.app`.

## ٣. الربط بمنهاج
1. في السوبر بانل → إعدادات الدفع… لا، هنا: **إعدادات المنصة → الحصص المباشرة** (أو env على Vercel):
   - `MEETING_JWT_APP_ID=manhaj`
   - `MEETING_JWT_SECRET=<نفس JWT_APP_SECRET>`
   - `MEETING_DOMAIN=meet.manhaj.app`
2. كل أكاديمية تختار سيرفرها من «الإعدادات → سيرفر الحصص المباشرة»؛ سيبها فاضية وهياخد سيرفر منهاج.
3. عند فتح الغرفة، الـAPI بيرجّع `jwt` موقّع لاسم الغرفة ودور المستخدم (موديريتور للمدرس، participant للطالب)، والويب بيبعت الـ`jwt` في `configOverwrite` للـJitsi.

## ٤. الأمان
- `ENABLE_GUESTS=0` + `AUTH_TYPE=jwt`: أي حد من غير توكن صالح مايدخلش الغرفة، حتى لو عرف اسمها.
- اسم الغرفة عشوائي ٢٤ حرف، والـJWT مقصور على `room` واحدة وبينتهي بعد ساعتين.
- `frame-ancestors` مسموح لدومين منهاج بس.
- مفيش أي مفتاح في الكود: كله env.

## ٥. الفالباك
لو السيرفر وقع، صفحة الغرفة بتديك زرار «افتح الغرفة في تاب جديد» على السيرفر العام (meet.ffmuc.net) كخط تاني، ومابتفضلش واقفة على شاشة تحميل.

## ٦. الصيانة
```bash
docker compose pull && docker compose up -d     # تحديث
docker compose logs -f jvb                      # مشاكل الصوت/الفيديو غالبًا هنا
```
