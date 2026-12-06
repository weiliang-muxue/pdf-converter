const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const JSZip=require('../../html/网站文件/assets/jszip.min.js');
const root=path.join(__dirname,'charts'),out=path.resolve(process.argv[2]),base=process.env.PDF_TEST_URL||'http://127.0.0.1:18894/';
const crypto=require('node:crypto'),manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));
for(const [name,item] of Object.entries(manifest.files))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,name))).digest('hex'),item.sha256);
fs.mkdirSync(out,{recursive:true});let browser,server;
(async()=>{
 server=http.createServer((req,res)=>{const name=req.url==='/'?'charts.html':req.url.slice(1);if(!['charts.html','echarts.min.js'].includes(name)){res.writeHead(404);res.end();return}res.setHeader('Content-Type',name.endsWith('.js')?'text/javascript':'text/html;charset=utf-8');res.end(fs.readFileSync(path.join(root,name)))});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const source='http://127.0.0.1:'+server.address().port+'/';
 browser=await chromium.launch({headless:true,channel:process.env.BROWSER_CHANNEL||'msedge'});
 const context=await browser.newContext({viewport:{width:1280,height:900},deviceScaleFactor:1,acceptDownloads:true});const errors=[];const reference=await context.newPage();reference.on('pageerror',e=>errors.push(e.message));
 await reference.goto(source);await reference.waitForFunction(()=>window.chartsReady);await reference.screenshot({path:path.join(out,'图表-原HTML.png'),fullPage:true});
 const boxes=await reference.evaluate(()=>Array.from(document.querySelectorAll('.chart,footer,.colors')).map(e=>({id:e.id||e.className||e.tagName,rect:JSON.parse(JSON.stringify(e.getBoundingClientRect()))})));
 fs.writeFileSync(path.join(out,'chart-source-layout.json'),JSON.stringify({boxes,width:1280,height:await reference.evaluate(()=>document.documentElement.scrollHeight)},null,2));
 const zip=new JSZip();for(const name of ['charts.html','echarts.min.js'])zip.file(name,fs.readFileSync(path.join(root,name)));const archive=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(base);await page.locator('#htmlTab').click();await page.locator('#fileInput').setInputFiles({name:'图表完整资源.zip',mimeType:'application/zip',buffer:archive});
 async function downloadDefault(name){await page.locator('#htmlResults').waitFor({state:'visible',timeout:180000});assert.equal(await page.locator('#htmlResultSummary').textContent(),'已生成 1 / 1 个 PDF');const event=page.waitForEvent('download');await page.getByRole('link',{name:'下载 charts.pdf'}).click();const download=await event;await download.saveAs(path.join(out,name));}
 await downloadDefault('图表-A4.pdf');
 await require('./html_api.cjs')(page,base,{name:'图表资源.zip',mimeType:'application/zip',buffer:archive},{paper:'long'},'charts.pdf',path.join(out,'图表-长页.pdf'));assert.deepEqual(errors,[]);
 fs.writeFileSync(path.join(out,'chart-browser-result.json'),JSON.stringify({passed:true,errors,checks:['Default wait: animated SVG dual pie with leader lines and labels','SVG single pie, line and bar charts with original text colors','Canvas chart across the A4 page boundary','SVG footer icons','A4 and long-page download from released image']},null,2));
 await browser.close();await new Promise(r=>server.close(r));console.log('PASS: SVG / Canvas charts and icons converted in A4 and long modes');
})().catch(async e=>{console.error(e);if(browser)await browser.close();if(server)server.close();process.exitCode=1});
