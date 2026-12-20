const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const { preview } = await import('vite');
  const server = await preview({ preview: { host:'127.0.0.1', port:4996, strictPort:true }, logLevel:'error' });
  let browser;
  try {
    browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL});
    for (const width of [1280,390]) {
      const page = await browser.newPage({locale:'zh-CN', viewport:{width,height:844}, colorScheme:width===390?'dark':'light'});
      page.setDefaultTimeout(8000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const post = id => ({id,slug:'entry-'+id,title:'文章 '+id,summary:'加载测试',content:'详细内容',tags:[],status:'published',published_at:'2026-12-19',cover_image:'/default-share.png'});
      let calls = 0, lists = 0, release;
      let hold = new Promise(resolve => {release = resolve;});
      await page.route('**/api/**', async route => {
        const url = new URL(route.request().url()), path = url.pathname;
        let body = {items:[],total:0};
        if (path === '/api/auth/session') body = {user:null};
        if (path === '/api/settings/site') body = {brand:{},hero:{},footer:{},weather:{enabled:false}};
        if (path === '/api/posts') {
          if (++lists > 1) await delay(800);
          const page = Number(url.searchParams.get('page')) || 1;
          body = {items:Array.from({length:12},(_,i)=>post((page-1)*12+i+1)),page,pageSize:12,total:24};
        }
        if (/^\/api\/posts\/entry-\d+$/.test(path)) {
          if (path === '/api/posts/entry-20') calls++;
          await hold;
          body = post(Number(path.split('-').pop()));
        }
        if (path.includes('/comments')) body = [];
        if (path.endsWith('/discovery')) body = {related:[]};
        if (path.includes('/series/article')) body = null;
        await route.fulfill({json:body});
      });
      await page.addInitScript(() => {
        window.flights = [];
        const animate = Element.prototype.animate;
        Element.prototype.animate = function(...args) {
          if (this.matches('body > img')) window.flights.push([location.pathname, this.getBoundingClientRect().top]);
          return animate.apply(this,args);
        };
      });
      await page.goto('http://127.0.0.1:4996/articles?keep=1');
      await page.locator('.pagination a').click();
      await page.locator('[inert] .blog-card').first().waitFor();
      await page.mouse.move(1,1);
      const card = page.locator('a[href="/article/entry-20"]:has(.blog-card)');
      await card.waitFor();
      await card.evaluate(a => a.scrollIntoView({block:'center',behavior:'instant'}));
      await page.waitForFunction(()=>document.querySelector('a[href="/article/entry-20"] img')?.naturalWidth);
      await page.waitForTimeout(200);
      const y = await page.evaluate(()=>scrollY);
      const before = calls;
      await card.dispatchEvent('pointerover');
      await card.dispatchEvent('pointerout');
      await page.waitForTimeout(150);
      assert.equal(calls,before);
      await page.evaluate(()=>Object.defineProperty(navigator,'connection',{value:{saveData:true},configurable:true}));
      await card.dispatchEvent('touchstart');
      await page.waitForTimeout(150);
      assert.equal(calls,before);
      await page.evaluate(()=>delete navigator.connection);
      const prefetched = page.waitForRequest('**/api/posts/entry-20');
      await card.focus();
      await prefetched;
      await page.waitForTimeout(100);
      assert.equal(calls,before+1);
      await card.press('Enter');
      await page.locator('.article-loading-cover').waitFor();
      if (width === 390) {
        await page.locator('body > img').waitFor();
        await page.mouse.wheel(0, 60);
        await page.locator('body > img').waitFor({state:'detached'});
        await page.waitForTimeout(300);
        assert.equal(await page.locator('.article-loading-cover img').count(),0);
      } else {
        await page.locator('.article-loading-cover img').waitFor();
      }
      release();
      await page.locator('.article-presentation .hero-card img').waitFor();
      assert.equal(calls,before+1);
      await page.waitForFunction(()=>document.querySelector('.hero-card img')?.naturalWidth);
      await page.goBack();
      await card.waitFor({timeout:650});
      await page.waitForTimeout(350);
      const after = await page.evaluate(()=>({scroll:scrollY,flights:window.flights}));
      console.log({width,y,after:after.scroll,flights:after.flights,lists});
      assert.match(page.url(),/keep=1&page=2/);
      assert.ok(y>100 && Math.abs(after.scroll-y)<2);
      assert.deepEqual(after.flights.map(f=>f[0]),['/article/entry-20','/articles']);
      assert.equal(lists,3);
      await page.emulateMedia({reducedMotion:'reduce'});
      await card.click();
      await page.locator('.article-presentation').waitFor();
      assert.equal(await page.evaluate(()=>window.flights.length),2);
      if (width === 1280) {
        await page.goBack();
        await card.waitFor();
        await page.waitForTimeout(5100);
        hold = new Promise(resolve => {release = resolve;});
        const refresh = page.waitForRequest('**/api/posts/entry-20');
        await card.press('Enter');
        await refresh;
        await page.locator('.article-presentation').waitFor({timeout:1000});
        assert.equal(await page.locator('.article-loading').count(),0);
        release();
        await page.locator('.resource-content[aria-busy="false"] .article-presentation').waitFor();
      }
      assert.deepEqual(errors,[]);
      await page.close();
    }
  } finally { await browser?.close(); server.httpServer.close(); }
})();
