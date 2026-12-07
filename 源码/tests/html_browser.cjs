const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.PDF_TEST_URL || 'http://127.0.0.1:18894/';
const output = path.resolve(process.argv[2]);
const fixtureRoot = path.join(__dirname, 'container-smoke/fixtures');
fs.mkdirSync(output, { recursive: true });
const checks = [], errors = [], requests = [];
const check = name => { checks.push(name); console.log('PASS:', name); };
let browser;
(async () => {
  browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'msedge' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, acceptDownloads: true });
  await context.route('**/*', route => /^https?:/.test(route.request().url()) && !route.request().url().startsWith(base) ? route.abort() : route.continue());
  const page = await context.newPage(); page.setDefaultTimeout(20000);
  page.on('pageerror', e => errors.push(e.message)); page.on('request', r => requests.push({ method:r.method(), url:r.url() }));
  await page.goto(base); await page.locator('#htmlTab').click();
  await page.waitForFunction(async () => { const s = await (await fetch('word-api/status')).json(); return s.htmlReady; }, null, {timeout:90000});
  await page.locator('#retryHTMLService').evaluate(el => el.click());
  assert.equal(await page.locator('#htmlPaper').inputValue(), 'a4');
  assert(await page.locator('#fileInput').getAttribute('multiple') !== null);
  assert.equal(await page.locator('#fileInput').getAttribute('accept'), '.html,.htm,.zip,.rar,.7z');
  const html = '<!doctype html><meta charset="utf-8"><style>body{margin:0;font-family:Arial}h1{background:#167caa;color:white;padding:40px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:24px}.grid div{background:#ffcc55;height:200px}.next{break-before:page}</style><h1>HTML 中文报告 FIRST</h1><div class="grid"><div>LEFT</div><div>RIGHT</div></div><h1 class="next">SECOND PAGE</h1>';
  const inputs = [{ name:'中文报告.html',mimeType:'text/html',buffer:Buffer.from(html) },{name:'second.htm',mimeType:'text/html',buffer:Buffer.from('<!doctype html><h1>SECOND DOCUMENT</h1>')}];
  // Upload now starts conversion automatically; wait for the complete batch,
  // including browser startup on Windows, rather than the 20-second UI timeout.
  async function upload(files){ await page.locator('#fileInput').setInputFiles(files); await page.waitForFunction(() => !document.body.classList.contains('busy'), null, {timeout:360000}); }
  async function convert(){ await page.locator('#htmlResults').waitFor({state:'visible',timeout:300000}); await page.waitForFunction(() => !document.body.classList.contains('busy')); }
  async function download(locator,name){const promise=page.waitForEvent('download');await locator.click();const d=await promise;assert.equal(await d.failure(),null);await d.saveAs(path.join(output,name||d.suggestedFilename()));return d.suggestedFilename();}
  await upload(inputs); assert.equal(await page.locator('.file-row').count(),2);await convert();
  assert.equal(await page.locator('#htmlResultSummary').textContent(),'已生成 2 / 2 个 PDF');
  assert.equal(await download(page.getByRole('link',{name:'下载 中文报告.pdf'})),'中文报告.pdf');
  assert.equal(await download(page.getByRole('link',{name:'下载 second.pdf'})),'second.pdf');
  await download(page.locator('#htmlDownloadAll'),'HTML批量结果.zip');
  await page.screenshot({path:path.join(output,'HTML批量-桌面.png'),fullPage:true});check('multiple HTMLs yield separate PDFs with unchanged basenames and A4 default');
  await page.locator('#clearBtn').click();await upload([{name:'missing.html',mimeType:'text/html',buffer:Buffer.from('<img src="missing.png">')},inputs[1]]);await convert();
  assert.equal(await page.locator('#htmlResultSummary').textContent(),'已生成 1 / 2 个 PDF');assert.match(await page.locator('.batch-error').textContent(),/缺少|资源|图片/);check('one broken HTML does not discard other successful PDFs');
  await page.locator('#clearBtn').click();await upload([inputs[1],{name:'second.html',mimeType:'text/html',buffer:Buffer.from('duplicate')}]);assert.match(await page.locator('#message').textContent(),/重复|同名/);assert.equal(await page.locator('.file-row').count(),0);check('colliding output names are rejected');
  for(const name of ['html.zip','html-rar4.rar','html-rar5.rar','html.7z']){
    await page.locator('#clearBtn').evaluate(el=>el.click());await upload(path.join(fixtureRoot,name));await convert();
    assert.equal(await page.locator('#htmlResultSummary').textContent(),'已生成 2 / 2 个 PDF');
    assert.equal(await page.getByRole('link',{name:'下载 extra.pdf'}).count(),1);
    await download(page.getByRole('link',{name:'下载 archive.pdf'}),name+'.pdf');check(name+' retains bundled CSS, SVG, scripts and relative paths');
  }
  await page.locator('#clearBtn').click();await upload(inputs[1]);await convert();
  await require('./html_api.cjs')(page,base,inputs[1],{paper:'long'},'second.pdf',path.join(output,'HTML长页.pdf'));check('long page API');
  await page.route(base+'**',r=>r.abort());await download(page.getByRole('link',{name:'下载 second.pdf'}),'离线再次下载.pdf');check('downloads work with the service unreachable after conversion');
  await page.setViewportSize({width:390,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.join(output,'HTML批量-手机.png'),fullPage:true});check('mobile layout has no horizontal overflow');
  assert.deepEqual(errors,[]);assert(requests.filter(x=>x.method==='POST').every(x=>x.url===base+'word-api/html'));
  fs.writeFileSync(path.join(output,'html-browser-result.json'),JSON.stringify({checks,errors,requests},null,2));await browser.close();
})().catch(async e=>{console.error(e);if(browser)await browser.close();process.exitCode=1;});
