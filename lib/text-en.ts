/** ============ ترجمة وقت القراءة للنصوص المولّدة ============
 * عناوين الفواتير وحركات الدفتر بتتخزن عربي في الداتابيز (قالب + اسم).
 * هنا بنطلّع النص الإنجليزي جنب العربي وقت الرد، من غير أي كتابة في الداتابيز.
 * أسماء الكورسات والأدوات والأكاديميات اللي جوه النص = بيانات، بتفضل زي ما هي.
 */

/** نفس خريطة أسماء الباقات في lib/features.ts — مكرّرة هنا عشان الملف يفضل مستقل بدون import دائري */
const PLAN_NAME_EN: Record<string, string> = {
  "الباقة المجانية": "Free plan",
  "الباقة التجريبية": "Trial plan",
  "الأساسية": "Basic plan",
  "الباقة الأساسية": "Basic plan",
  "باقة المحترف": "Professional plan",
  "باقة المركز": "Centre plan",
  "المؤسسية": "Enterprise plan",
  "باقة المؤسسية": "Enterprise plan",
};

/** عنوان فاتورة/حركة بالإنجليزي. أي نص مش في الخريطة بيرجع زي ما هو. */
export function invoiceTitleEn(title: any): string {
  const raw = String(title || "").trim();
  if (!raw) return "";
  const exact: Record<string, string> = {
    "شحن المحفظة": "Wallet top-up",
    "شحن محفظة": "Wallet top-up",
    "مرتجع شحن": "Top-up refund",
    "شراء كورس": "Course purchase",
    "اشتراك كورس": "Course subscription",
    "اشتراك شهري في كورس": "Monthly course subscription",
    "اشتراك باقة الأكاديمية": "Academy plan subscription",
    "أداة مدفوعة": "Paid tool",
    "قسط": "Instalment",
    "حجز فردي": "Single booking",
    "دفعة": "Payment",
    "تحويل (غير موصول — تسجيل فقط)": "Transfer (not connected — recording only)",
  };
  if (exact[raw]) return exact[raw];
  let m: RegExpMatchArray | null;
  if ((m = raw.match(/^شراء أداة — (.+)$/))) return `Tool purchase — ${m[1]}`;
  if ((m = raw.match(/^اشتراك شهري — (.+)$/))) return `Monthly subscription — ${m[1]}`;
  if ((m = raw.match(/^شراء — (.+)$/))) return `Purchase — ${m[1]}`;
  if ((m = raw.match(/^قسط (\d+) من (\d+)$/))) return `Instalment ${m[1]} of ${m[2]}`;
  if ((m = raw.match(/^اشتراك (.+) — (شهري|سنوي)$/))) {
    return `Subscription ${PLAN_NAME_EN[m[1]] || m[1]} — ${m[2] === "سنوي" ? "yearly" : "monthly"}`;
  }
  if ((m = raw.match(/^كوبون (.+)$/))) return `Coupon ${m[1]}`;
  if ((m = raw.match(/^رصيد إحالة (.+)$/))) return `Referral credit ${m[1]}`;
  if ((m = raw.match(/^عمولة المنصة (.+)$/))) return `Platform commission ${m[1]}`;
  return raw;
}
