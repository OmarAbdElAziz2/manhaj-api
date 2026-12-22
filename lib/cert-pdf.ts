import fs from "node:fs";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { ArabicShaper } from "arabic-persian-reshaper";

export type CertData = {
  title: string;
  body: string;
  footer: string;
  signatureName: string;
  sealText: string;
  academyName: string;
  brandColor: string;
  accentColor?: string;
  studentName: string;
  courseName: string;
  date: string;
  serial: string;
  verifyUrl: string;
  score?: string;
};

const g = globalThis as any;

function fontBytes(): Buffer {
  if (!g.__mhFont) {
    const candidates = [
      path.join(process.cwd(), "assets/fonts/Amiri-Regular.ttf"),
      path.join(process.cwd(), "..", "assets/fonts/Amiri-Regular.ttf"),
      "/var/task/assets/fonts/Amiri-Regular.ttf",
      "/tmp/manhaj-api/assets/fonts/Amiri-Regular.ttf",
    ];
    let found: Buffer | null = null;
    for (const c of candidates) {
      try { found = fs.readFileSync(c); break; } catch { }
    }
    if (!found) throw new Error("FONT_MISSING");
    g.__mhFont = found;
  }
  return g.__mhFont;
}

const AR = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
const LTR = /[A-Za-z0-9\u0660-\u0669@%+_:/.\-]/;

type Run = { text: string; rtl: boolean };

/**
 * تقسيم النص لقطع عربية ولاتينية. القطع العربية بتترسم معكوسة (بترتيب بصري)
 * واللاتينية والأرقام بتفضل زي ما هي، فالنتيجة عربية سليمة من غير ما الأرقام تتقلب.
 */
export function tokenize(text: string): Run[] {
  const runs: Run[] = [];
  let lastDir = true;
  for (const ch of Array.from(String(text || ""))) {
    const isAr = AR.test(ch);
    const isLtr = !isAr && LTR.test(ch);
    const dir = isAr ? true : isLtr ? false : lastDir;
    if (isAr || isLtr) lastDir = dir;
    const last = runs[runs.length - 1];
    if (last && last.rtl === dir) last.text += ch;
    else runs.push({ text: ch, rtl: dir });
  }
  return runs;
}

/** القطع العربية: التشكيل بيرجّع الشكل البصري جاهز للرسم من الشمال لليمين */
function shapeRun(text: string, rtl: boolean): string {
  if (!rtl) return text;
  return ArabicShaper.convertArabic(text);
}

const toRgb = (v: string | undefined): [number, number, number] => {
  const s = String(v || "").replace("#", "").trim();
  if (!/^[0-9a-fA-F]{6}$/.test(s)) return [0.06, 0.36, 0.29];
  return [parseInt(s.slice(0, 2), 16) / 255, parseInt(s.slice(2, 4), 16) / 255, parseInt(s.slice(4, 6), 16) / 255];
};
const hex = (v: string | undefined, fallback: [number, number, number]) => {
  const c = toRgb(v ?? "");
  const s = String(v || "").replace("#", "").trim();
  if (!/^[0-9a-fA-F]{6}$/.test(s)) return rgb(fallback[0], fallback[1], fallback[2]);
  return rgb(c[0], c[1], c[2]);
};
const mix = (c: [number, number, number], white = 0.85): [number, number, number] => [
  c[0] + (1 - c[0]) * white, c[1] + (1 - c[1]) * white, c[2] + (1 - c[2]) * white,
];

export async function buildCertificatesPdf(items: CertData[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fontBytes(), { subset: false });
  const latin = await doc.embedFont(StandardFonts.Helvetica);
  doc.setTitle("شهادات منهاج");
  doc.setProducer("منهاج");

  const W = 841.89, H = 595.28;

  for (const it of items) {
    const page = doc.addPage([W, H]);
    const brand = hex(it.brandColor, [0.06, 0.36, 0.29]);
    const accent = hex(it.accentColor || it.brandColor, [0.85, 0.65, 0.13]);
    const ink = rgb(0.09, 0.11, 0.13);
    const soft = rgb(0.42, 0.45, 0.5);

    const runWidth = (r: Run, size: number) => {
      const s = shapeRun(r.text, r.rtl);
      return font.widthOfTextAtSize(s, size);
    };
    const lineWidth = (runs: Run[], size: number) => runs.reduce((n, r) => n + runWidth(r, size), 0);

    /** يرسم سطر من القطع: العربي من اليمين للشمال، والأرقام واللاتيني زي ما هي */
    const drawRuns = (runs: Run[], size: number, y: number, color: any, opts: { center?: boolean; x?: number } = {}) => {
      const total = lineWidth(runs, size);
      const left = opts.center === false ? (opts.x ?? 60) : (W - total) / 2;
      const rtlParagraph = runs.some((r) => r.rtl);
      if (rtlParagraph) {
        let xr = left + total;
        for (const r of runs) {
          const s = shapeRun(r.text, r.rtl);
          const w = font.widthOfTextAtSize(s, size);
          xr -= w;
          if (s.trim()) page.drawText(s, { x: xr, y, size, font, color });
        }
      } else {
        let x = left;
        for (const r of runs) {
          const s = shapeRun(r.text, r.rtl);
          if (s.trim()) page.drawText(s, { x, y, size, font, color });
          x += font.widthOfTextAtSize(s, size);
        }
      }
      return total;
    };

    const drawLine = (text: string, size: number, y: number, color: any) =>
      drawRuns(tokenize(text), size, y, color);

    /** تقسيم نص لسطور على أساس العرض المتاح */
    const wrap = (text: string, size: number, maxWidth: number): string[] => {
      const words = String(text || "").split(/\s+/).filter(Boolean);
      const lines: string[] = [];
      let cur = "";
      for (const w of words) {
        const next = cur ? `${cur} ${w}` : w;
        if (lineWidth(tokenize(next), size) > maxWidth && cur) { lines.push(cur); cur = w; }
        else cur = next;
      }
      if (cur) lines.push(cur);
      return lines;
    };

    // إطار
    page.drawRectangle({ x: 26, y: 26, width: W - 52, height: H - 52, borderColor: brand, borderWidth: 3 });
    page.drawRectangle({ x: 34, y: 34, width: W - 68, height: H - 68, borderColor: rgb(...mix(toRgb(it.brandColor), 0.7)), borderWidth: 1 });

    drawLine(it.academyName, 16, H - 96, soft);
    drawLine(it.title || "شهادة", 44, H - 168, brand);
    page.drawRectangle({ x: W / 2 - 90, y: H - 200, width: 180, height: 3, color: accent });

    let rawBody = String(it.body || "");
    // شهادة من غير كورس: نشيل ذكر الكورس، ولو النص بقى ناقص نستخدم صيغة عامة
    if (!it.courseName && /\{\{\s*course\s*\}\}/.test(rawBody)) {
      const cleaned = rawBody
        .replace(/[^\s]*\s*\{\{\s*course\s*\}\}/g, "")
        .replace(/\s{2,}/g, " ")
        .trim();
      rawBody = cleaned;
    }
    const fill = (t: string) => t
      .replace(/\{\{\s*academy\s*\}\}/g, it.academyName || "")
      .replace(/\{\{\s*course\s*\}\}/g, it.courseName || "")
      .replace(/\{\{\s*date\s*\}\}/g, it.date || "")
      .replace(/\{\{\s*score\s*\}\}/g, it.score || "")
      .replace(/\{\{\s*teacher\s*\}\}/g, it.signatureName || "");

    let y = H - 252;
    const hasStudentVar = /\{\{\s*student\s*\}\}/.test(rawBody);
    if (hasStudentVar) {
      const [before, ...rest] = rawBody.split(/\{\{\s*student\s*\}\}/);
      let after = rest.join("");
      if (!it.courseName && after.replace(/[\s.،,؛:—\-]/g, "").length < 12) {
        after = " قد أتم البرنامج التدريبي بنجاح.";
      }
      for (const line of wrap(fill(before).trim(), 17, W - 300).slice(0, 2)) {
        drawLine(line, 17, y, ink); y -= 26;
      }
      drawLine(it.studentName, 36, y - 12, brand);
      y -= 58;
      for (const line of wrap(fill(after).trim(), 17, W - 300).slice(0, 2)) {
        drawLine(line, 17, y, ink); y -= 26;
      }
    } else {
      for (const line of wrap(fill(rawBody).trim(), 17, W - 320).slice(0, 3)) {
        drawLine(line, 17, y, ink); y -= 26;
      }
      drawLine(it.studentName, 36, y - 12, brand);
      y -= 58;
    }

    if (it.courseName && !/\{\{\s*course\s*\}\}/.test(rawBody)) {
      drawLine(it.courseName, 15, Math.max(y, 200), soft);
    }

    // التوقيع والتاريخ
    const baseY = 128;
    page.drawLine({ start: { x: 90, y: baseY + 34 }, end: { x: 300, y: baseY + 34 }, thickness: 1, color: rgb(0.75, 0.77, 0.8) });
    page.drawLine({ start: { x: W - 300, y: baseY + 34 }, end: { x: W - 90, y: baseY + 34 }, thickness: 1, color: rgb(0.75, 0.77, 0.8) });

    const sigRuns = tokenize(it.signatureName || "");
    const sigW = lineWidth(sigRuns, 13);
    drawRuns(sigRuns, 13, baseY + 14, ink, { center: false, x: 195 - sigW / 2 });

    const dateRuns = tokenize(it.date || "");
    const dateW = lineWidth(dateRuns, 13);
    drawRuns(dateRuns, 13, baseY + 14, ink, { center: false, x: W - 195 - dateW / 2 });

    // الختم
    const cx = W / 2, cy = baseY + 8, r = 44;
    page.drawCircle({ x: cx, y: cy, size: r, borderColor: accent, borderWidth: 2.5 });
    page.drawCircle({ x: cx, y: cy, size: r - 6, borderColor: rgb(...mix(toRgb(it.brandColor), 0.6)), borderWidth: 1 });
    const sealLines = wrap(it.sealText || it.academyName || "", 9, r * 1.6).slice(0, 3);
    let sy = cy + ((sealLines.length - 1) * 12) / 2;
    for (const l of sealLines) {
      const runs = tokenize(l);
      const w = lineWidth(runs, 9);
      drawRuns(runs, 9, sy - 3, brand, { center: false, x: cx - w / 2 });
      sy -= 12;
    }

    // السيريال + رابط التحقق
    const serialRuns = tokenize(`رقم الشهادة: ${it.serial}`);
    const sw = lineWidth(serialRuns, 9);
    drawRuns(serialRuns, 9, 60, soft, { center: false, x: W / 2 - sw / 2 });

    const url = String(it.verifyUrl || "").replace(/[^\x20-\x7E]/g, "");
    if (url) page.drawText(url, { x: W / 2 - latin.widthOfTextAtSize(url, 8) / 2, y: 44, size: 8, font: latin, color: soft });
  }

  return await doc.save();
}
