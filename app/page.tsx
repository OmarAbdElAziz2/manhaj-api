const routes = [
  ["POST", "/api/v1/auth/signup", "role: teacher|student|parent · tenantSlug مطلوب لغير المدرس · code لولي الأمر"],
  ["POST", "/api/v1/auth/login", "email + password [+ tenantSlug]"],
  ["GET", "/api/v1/auth/me", "الجلسة الحالية"],
  ["GET/POST", "/api/v1/courses", "قائمة / إنشاء كورس"],
  ["GET", "/api/v1/courses/:id", "الشجرة + امتحانات + ملفات"],
  ["POST", "/api/v1/courses/:id/tree", "op: add|rename|move|moveTo|delete|publishLesson"],
  ["GET/POST", "/api/v1/exams", "قائمة / إنشاء امتحان على درس أو وحدة أو باب"],
  ["POST", "/api/v1/exams/:id/publish", "نشر أو إصدار جديد (newVersion)"],
  ["POST", "/api/v1/exams/:id/attempts", "تسليم + تصحيح آلي"],
  ["POST", "/api/v1/watch", "حدث مشاهدة + تقدم"],
  ["GET", "/api/v1/analytics/course/:id", "تحليلات الكورس + منحنى التسرب"],
  ["POST", "/api/v1/payments/intent", "نية دفع"],
  ["POST", "/api/v1/payments/confirm", "تأكيد (webhook في الإنتاج)"],
  ["POST", "/api/v1/vouchers/redeem", "استخدام كوبون"],
  ["POST", "/api/v1/parents/code", "المدرس يولّد كود ربط"],
  ["GET", "/api/v1/parents/children", "أبناء ولي الأمر"],
  ["POST", "/api/v1/parents/report", "إرسال تقرير الطالب لولي الأمر"],
  ["GET", "/api/v1/admin/overview", "المستأجرين والإيراد"],
];
export default function Home() {
  return (
    <main>
      <h1 style={{ fontFamily: "system-ui" }}>Minhaj API</h1>
      <p style={{ color: "#666" }}>Next.js route handlers + Mongoose · عزل المستأجرين في طبقة البيانات.</p>
      <table cellPadding={8} style={{ borderCollapse: "collapse", fontSize: 13 }}>
        <tbody>
          {routes.map(([m, p, d]) => (
            <tr key={p} style={{ borderBottom: "1px solid #eee" }}>
              <td style={{ fontFamily: "monospace", whiteSpace: "nowrap" }}>{m}</td>
              <td style={{ fontFamily: "monospace", whiteSpace: "nowrap" }}>{p}</td>
              <td style={{ color: "#555" }}>{d}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
