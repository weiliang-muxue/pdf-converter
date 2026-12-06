const assert = require('node:assert/strict');
const fs = require('node:fs');
const JSZip = require('../../html/网站文件/assets/jszip.min.js');

module.exports = async function renderWithOptions(page, base, input, options, pdfName, output) {
  const response = await page.request.post(base + 'word-api/html', {
    headers: { 'X-PDF-Request': '1' },
    multipart: { options: JSON.stringify(options), files: input },
    timeout: 180000
  });
  assert.equal(response.status(), 200);
  const archive = await JSZip.loadAsync(await response.body());
  const pdf = archive.file(pdfName);
  assert(pdf, await archive.file('转换结果.json').async('string'));
  fs.writeFileSync(output, await pdf.async('nodebuffer'));
};
