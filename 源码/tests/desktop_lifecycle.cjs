const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

(async () => {
  const child = spawn(process.argv[2], ['--no-browser'], {windowsHide:true});
  const closed = once(child,'exit');
  let browser;
  try {
    let startup = '';
    let address;
    for await (const chunk of child.stdout.iterator({destroyOnReturn:false})) {
      startup += chunk;
      address = startup.match(/http:\/\/127\.0\.0\.1:\d+\/#html/);
      if (address) break;
    }
    assert(address);
    const url = address[0];
    browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true});
    const context = await browser.newContext();
    async function open(page, navigate) {
      const connected = page.waitForEvent('websocket', socket => socket.url().endsWith('/desktop/page'));
      await navigate();
      await connected;
    }
    const a = await context.newPage();
    const b = await context.newPage();
    await open(a, () => a.goto(url));
    await open(b, () => b.goto(url));
    await a.close();
    await open(b, () => b.reload());
    await new Promise(resolve => setTimeout(resolve,6500));
    assert.equal((await b.request.get(new URL('/healthz',url).href)).status(),200);
    await browser.close();
    let timeout;
    try {
      const exit = await Promise.race([closed,new Promise((_,reject) => {
        timeout=setTimeout(() => reject(Error('The desktop process kept running')),20000);
      })]);
      assert.equal(exit[0],0);
    } finally { clearTimeout(timeout); }
    console.log('PASS: two tabs, reload, last browser closed and desktop process exited');
  } finally {
    if (browser) await browser.close();
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
})().catch(e => {console.error(e);process.exitCode=1});
