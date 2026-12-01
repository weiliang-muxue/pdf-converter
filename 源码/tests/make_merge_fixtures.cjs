const fs = require('node:fs');
const path = require('node:path');
const { PDFDocument, StandardFonts, degrees, PDFName } = require('../../html/网站文件/assets/pdf-lib.min.js');
const out = path.resolve(process.argv[2]);
(async () => {
  fs.mkdirSync(out, { recursive: true });
  for (const n of [1, 2, 10]) {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= (n === 1 ? 2 : 1); i++) {
      const page = doc.addPage(n === 1 ? [300, 400] : n === 2 ? [612, 792] : [500, 300]);
      page.drawText('MERGE-' + n + '-PAGE-' + i, { x: 30, y: 100, font, size: 18 });
      if (n === 2) { page.setRotation(degrees(90)); page.setCropBox(10, 20, 500, 700); }
    }
    fs.writeFileSync(path.join(out, n + '.pdf'), await doc.save());
  }
  const many = await PDFDocument.create();
  for (let i = 0; i < 1000; i++) many.addPage([100, 100]);
  fs.writeFileSync(path.join(out, '1000页.pdf'), await many.save());
  many.addPage([100, 100]);
  fs.writeFileSync(path.join(out, '超页数.pdf'), await many.save());
  const form = await PDFDocument.create();
  form.getForm().createTextField('editable').addToPage(form.addPage());
  fs.writeFileSync(path.join(out, '可填写表单.pdf'), await form.save());
  const empty = await PDFDocument.create();
  fs.writeFileSync(path.join(out, '空页面.pdf'), await empty.save({ addDefaultPage: false }));
  fs.writeFileSync(path.join(out, '损坏.pdf'), '%PDF-1.7\nbroken');
  console.log('Generated PDF merge fixtures');
})();
