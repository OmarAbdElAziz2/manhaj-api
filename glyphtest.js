const { PDFDocument, rgb } = require("pdf-lib");
const fontkit = require("@pdf-lib/fontkit");
const { ArabicShaper } = require("arabic-persian-reshaper");
const fs = require("fs");
(async () => {
  const buf = fs.readFileSync("assets/fonts/Amiri-Regular.ttf");
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(buf, { subset: false });
  const page = doc.addPage([595, 300]);
  const word = "ابج دهو";
  const shaped = ArabicShaper.convertArabic(word);
  const reversed = Array.from(shaped).reverse().join("");
  const size = 40;
  // سطر 1: معكوس (visual) — سطر 2: زي ما هو (logical)
  page.drawText(reversed, { x: 50, y: 220, size, font, color: rgb(0,0,0) });
  page.drawText(shaped, { x: 50, y: 140, size, font, color: rgb(0,0,0) });
  fs.writeFileSync("/downloads/glyph-test.pdf", await doc.save());
  console.log("ok", JSON.stringify(reversed));
})();
