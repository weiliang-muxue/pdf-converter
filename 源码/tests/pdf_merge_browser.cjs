const assert = require('node:assert/strict');
const path = require('node:path');
module.exports = async function ({ page, fixtures, output, check }) {
  const names = () => page.locator('.file-name').allTextContents();
  async function upload(files) {
    await page.locator('#fileInput').setInputFiles([].concat(files).map(f => path.join(fixtures, f)));
    await page.waitForFunction(() => !document.body.classList.contains('busy'));
  }
  async function generate(name) {
    await page.locator('#convertBtn').click();
    await page.locator('#resultBox').waitFor({ state: 'visible' });
    const promise = page.waitForEvent('download');
    await page.locator('#downloadBtn').click();
    const result = await promise;
    assert.equal(await result.failure(), null);
    await result.saveAs(path.join(output, name));
    return result.suggestedFilename();
  }
  await page.locator('#pdfTab').click();
  assert.equal(await page.locator('#fileInput').getAttribute('accept'), '.pdf');
  assert.equal(await page.locator('#paper').isVisible(), false);
  assert.equal(await page.locator('#outputName').isVisible(), true);
  await upload(['10.pdf', '1.pdf']);
  await upload('2.pdf');
  assert.deepEqual(await names(), ['10.pdf', '1.pdf', '2.pdf']);
  assert.match(await page.locator('#summary').textContent(), /3 个 PDF · 共 4 页/);
  await page.getByRole('button', { name: '上移：1.pdf', exact: true }).click();
  const position = page.getByRole('spinbutton', { name: '将 2.pdf 移到文件序号', exact: true });
  await position.fill('1'); await position.press('Tab');
  await page.locator('.file-row').nth(2).dragTo(page.locator('.file-row').nth(1));
  assert.deepEqual(await names(), ['2.pdf', '10.pdf', '1.pdf']);
  await page.locator('#outputName').fill('自选顺序合并');
  await page.locator('#outputName').press('Tab');
  assert.equal(await generate('PDF合并.pdf'), '自选顺序合并.pdf');
  assert.match(await page.locator('#downloadBtn').getAttribute('href'), /^blob:/);
  await page.screenshot({ path: path.join(output, 'PDF合并-结果.png'), fullPage: true });
  check('PDF merge: repeated selection, file page counts, up button, sequence input, drag and Blob download');
  for (const bad of ['损坏.pdf', '加密.pdf', '可填写表单.pdf', '空页面.pdf', '超页数.pdf', '1.pdf']) {
    await upload(bad);
    await page.locator('#message').waitFor({ state: 'visible' });
    assert.deepEqual(await names(), ['2.pdf', '10.pdf', '1.pdf'], bad);
  }
  assert.equal(await page.locator('#resultBox').isVisible(), true);
  check('Invalid, encrypted, form, empty, oversized-page and duplicate PDFs rejected without losing existing files or result');
  await page.locator('#sortBtn').click();
  assert.deepEqual(await names(), ['1.pdf', '2.pdf', '10.pdf']);
  await page.getByRole('button', { name: '移除：10.pdf', exact: true }).click();
  await page.locator('#outputName').fill('');
  await page.locator('#outputName').press('Tab');
  assert.equal(await generate('PDF排序移除.pdf'), 'PDF合并.pdf');
  await page.setViewportSize({ width: 375, height: 812 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: path.join(output, 'PDF合并-手机.png'), fullPage: true });
  await page.setViewportSize({ width: 1366, height: 1000 });
  check('PDF numeric sort, remove, regenerated result and four-tab mobile layout');
  await page.locator('#clearBtn').click();
  await upload('1000页.pdf');
  await page.locator('#convertBtn').click();
  await page.locator('#cancelBtn').click();
  await page.waitForFunction(() => !document.body.classList.contains('busy'));
  assert.match(await page.locator('#message').textContent(), /已取消/);
  assert.equal(await page.locator('#resultBox').isVisible(), false);
  assert.deepEqual(await names(), ['1000页.pdf']);
  await page.locator('#clearBtn').click();
  await upload(['1.pdf', '2.pdf']);
  await generate('PDF取消后重试.pdf');
  check('Real PDF worker cancellation preserves files and a fresh merge succeeds afterwards');
};
