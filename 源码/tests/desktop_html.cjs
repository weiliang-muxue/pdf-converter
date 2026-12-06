const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.PDF_TEST_URL || 'http://127.0.0.1:18894/';
const out = path.resolve(process.argv[2]); fs.mkdirSync(out, {recursive:true});
let browser;
(async()=>{
  const nativePrint = process.env.PDF_TEST_NATIVE_PRINT === '1';
  browser = await chromium.launch({headless:!nativePrint,channel:process.env.BROWSER_CHANNEL || 'msedge',
    args:nativePrint ? ['--window-position=-2400,-1400','--window-size=1200,800'] : []});
  const context = await browser.newContext({acceptDownloads:true,viewport:{width:1440,height:1000}});
  const page = await context.newPage(); const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'#html');
  assert.equal(await page.locator('#htmlTab').getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('#htmlLayout').inputValue(),'readable');
  assert(await page.locator('#htmlSettings').isHidden());
  await page.locator('#fileInput').setInputFiles(path.join(__dirname,'print-layout.html'));
  async function convert(name) {
    await page.locator('#htmlResults').waitFor({state:'visible',timeout:90000});
    assert.equal(await page.locator('#htmlResultSummary').textContent(),'已生成 1 / 1 个 PDF');
    const promise=page.waitForEvent('download');
    await page.getByRole('link',{name:'下载 print-layout.pdf',exact:true}).click();
    const download=await promise; assert.equal(await download.failure(),null); await download.saveAs(path.join(out,name+'.pdf'));
  }
  await convert('A4-readable');
  // A blob URL alone does not mean the browser permitted the PDF to load.
  const pdfURL = await page.getByRole('link',{name:'下载 print-layout.pdf',exact:true}).getAttribute('href');
  const loaded = page.waitForEvent('framenavigated', frame => frame.parentFrame() === page.mainFrame() && frame.url() === pdfURL);
  await page.getByRole('button',{name:'打印 print-layout.pdf',exact:true}).click();
  const pdfFrame = await loaded;
  await pdfFrame.waitForLoadState('load');
  assert.equal(await pdfFrame.evaluate(()=>document.contentType), 'application/pdf');
  if (nativePrint) {
    const cdp = await browser.newBrowserCDPSession();
    // No print job is submitted. Close the preview before testing another conversion.
    let preview;
    for (let i=0; i<50 && !preview; i++) {
      const {targetInfos} = await cdp.send('Target.getTargets');
      preview = targetInfos.find(target=>/^(chrome|edge):\/\/print\//.test(target.url));
      if (!preview) await new Promise(resolve=>setTimeout(resolve,200));
    }
    assert(preview,'browser print preview did not open');
    const {sessionId} = await cdp.send('Target.attachToTarget',{targetId:preview.targetId});
    const cancelled = new Promise((resolve,reject) => {
      const timer = setTimeout(()=>reject(new Error('print preview did not cancel')),10000);
      cdp.on('Target.detachedFromTarget', e=>{if (e.sessionId===sessionId) {clearTimeout(timer);resolve();}});
    });
    const cancelPrint = `(async()=>{for(let i=0;i<60;i++){
      const app=document.querySelector('print-preview-app');
      const sidebar=app?.shadowRoot.querySelector('print-preview-sidebar');
      const strip=sidebar?.shadowRoot.querySelector('print-preview-button-strip');
      const cancel=strip?.shadowRoot.querySelector('.cancel-button');
      if(cancel){cancel.click();return;} await new Promise(r=>setTimeout(r,100));
    }})()`;
    await cdp.send('Target.sendMessageToTarget',{sessionId,message:JSON.stringify({id:1,method:'Runtime.evaluate',params:{expression:cancelPrint,awaitPromise:true}})});
    await cancelled;
    await cdp.detach();
  }
  assert.doesNotMatch(await page.locator('#message').innerText(), /未能打开打印/);
  await page.screenshot({path:path.join(out,'EXE界面.png'),fullPage:true});
  const input = {name:'print-layout.html',mimeType:'text/html',buffer:fs.readFileSync(path.join(__dirname,'print-layout.html'))};
  const render = require('./html_api.cjs');
  for (const [name, options] of [['A4-original',{paper:'a4',width:1280}], ['A4-landscape',{paper:'a4',landscape:true}], ['Long',{paper:'long'}]]) {
    await render(page,base,input,options,'print-layout.pdf',path.join(out,name+'.pdf'));
  }
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(out,'desktop-ui.json'),JSON.stringify({passed:true,browser:browser.version(),nativePrintPreview:nativePrint,checks:['desktop HTML default tab','A4 readable/default, original-width, landscape, long-page','download','Print button loads the generated PDF in a local frame'],manual:nativePrint?['physical printer']:['native print dialog and physical printer'],errors},null,2));
  await browser.close(); console.log('PASS: local EXE HTML conversion and loading the result PDF for printing');
})().catch(async e=>{console.error(e);if(browser)await browser.close();process.exitCode=1});
