/** تحقق مشترك للمدخلات — نفس القواعد على كل مسار POST/PATCH، مش في الواجهة بس */

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;

export type Issue = { field: string; message: string; hint: string };

const s = (v: any) => String(v ?? "").trim();

/** نص إلزامي بين حدّين */
export function needText(v: any, field: string, label: string, min: number, max: number): Issue | null {
  const t = s(v);
  if (t.length < min) return { field, message: `${label} لازم يكون ${min} حرف على الأقل.`, hint: `${label} ناقص أو قصير جدًا.` };
  if (t.length > max) return { field, message: `${label} أطول من ${max} حرف.`, hint: `${label} طويل جدًا.` };
  return null;
}

/** نص اختياري: لو موجود بيتحقق من طوله، ولو فاضي بيتعدّى */
export function optText(v: any, field: string, label: string, max: number): Issue | null {
  if (v === undefined || v === null || s(v) === "") return null;
  return needText(v, field, label, 1, max);
}

export function badEmail(v: any): Issue | null {
  const e = s(v).toLowerCase();
  if (!e) return null;
  if (e.length > 160) return { field: "email", message: "الإيميل أطول من ١٦٠ حرف.", hint: "الإيميل طويل جدًا." };
  if (!EMAIL_RE.test(e)) return { field: "email", message: "الإيميل مش مكتوب صح — الشكل الصح name@example.com.", hint: "صيغة الإيميل غلط." };
  return null;
}

export function badPhone(v: any, field = "phone", label = "الموبايل"): Issue | null {
  const p = s(v);
  if (!p) return null;
  const digits = p.replace(/[^\d]/g, "");
  if (!/^[+\d\s()-]+$/.test(p) || digits.length < 7 || digits.length > 20) {
    return { field, message: `${label} مش رقم صحيح.`, hint: `${label} لازم أرقام بس (٧–٢٠ رقم).` };
  }
  return null;
}

export function badDate(v: any, field: string, label: string, opts: { future?: boolean } = {}): Issue | null {
  if (v === undefined || v === null || v === "") return null;
  const d = new Date(v);
  if (isNaN(d.getTime())) return { field, message: `${label} مش تاريخ صحيح.`, hint: `${label} غلط أو مش مقروء.` };
  if (opts.future && d.getTime() < Date.now() - 60_000) return { field, message: `${label} في الماضي.`, hint: `${label} لازم يكون في المستقبل.` };
  return null;
}

export function badNum(v: any, field: string, label: string, o: { min?: number; max?: number; integer?: boolean } = {}): Issue | null {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return { field, message: `${label} لازم يكون رقم.`, hint: `${label} مش رقم.` };
  if (o.integer && !Number.isInteger(n)) return { field, message: `${label} لازم يكون رقم صحيح.`, hint: `${label} لازم رقم صحيح.` };
  if (o.min !== undefined && n < o.min) return { field, message: `${label} أقل من ${o.min}.`, hint: `${label} خارج المدى المسموح.` };
  if (o.max !== undefined && n > o.max) return { field, message: `${label} أكبر من ${o.max}.`, hint: `${label} خارج المدى المسموح.` };
  return null;
}

/** أول مشكلة في قائمة → رد 400 موحّد */
export function firstIssue(list: (Issue | null)[]): Issue | null {
  for (const i of list) if (i) return i;
  return null;
}

export function invalid(issue: Issue) {
  return { fields: { [issue.field]: issue.message }, hint: issue.hint };
}
