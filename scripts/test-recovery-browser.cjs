const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {readFileSync} = require('node:fs');

(async () => {
  const {preview} = await import('vite');
  const server = await preview({preview:{host:'127.0.0.1',port:4995,strictPort:true},logLevel:'error'});
  let browser;
  try {
    browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL});
    for (const width of [390,1280]) {
      const page = await browser.newPage({locale:'zh-CN', viewport:{width,height:840},colorScheme:width===390?'dark':'light'});
      page.setDefaultTimeout(6500);
      const errors = [], reconnect = () => page.evaluate(()=>window.dispatchEvent(new Event('online')));
      page.on('pageerror', e=>errors.push(e.message));
      const photo = '/api/uploads/slow.png';
      const post = {id:55,slug:'recovery',title:'断网恢复',status:'published',published_at:'2026-12-01',
        content:'![海边]('+photo+')',tags:[],image_dimensions:{[photo]:{width:640,height:360}}};
      let reads=0, images=0, missing=0, cancelled=0, release;
      const hold = new Promise(resolve=>{release=resolve});
      await page.route('**/api/**',async route=>{
        const path = new URL(route.request().url()).pathname;
        let body={items:[],total:0};
        if(path==='/api/settings/site') body={brand:{},hero:{},footer:{},weather:{enabled:false}};
        if(path==='/api/auth/session') body={user:null};
        if(path==='/api/posts/recovery'){
          if(++reads===1) return route.abort('internetdisconnected');
          body=post;
        }
        if(path==='/api/posts/missing'){
          missing++;
          return route.fulfill({status:404,json:{message:'不存在'}});
        }
        if(path==='/api/posts/cancelled'){
          cancelled++;
          await hold;
          body=post;
        }
        if(path===photo){
          if(++images===1) return route.abort('failed');
          return route.fulfill({contentType:'image/png',body:readFileSync('public/default-share.png')});
        }
        if(path.includes('/comments')) body=[];
        if(path.endsWith('/discovery')) body={related:[]};
        if(path.includes('/series/article')) body=null;
        return route.fulfill({json:body});
      });
      const go = slug => page.goto('http://127.0.0.1:4995/article/'+slug);
      await go('recovery');
      await page.locator('.resource-notice[role=alert]').first().waitFor();
      await reconnect();
      const img = page.locator('.article-presentation .markdown-body img');
      await img.scrollIntoViewIfNeeded();
      const retry = page.getByRole('button',{name:/重新加载图片/});
      await retry.waitFor();
      const box=await img.boundingBox();
      console.log({width,box,reads,images});
      assert.equal(reads,2);
      assert.equal(images,1);
      if (width===390) await page.evaluate(()=>{
        document.documentElement.classList.add('dark');
        document.documentElement.dataset.moonTheme='dark';
      });
      await img.screenshot({path:'.cache/retry-'+width+'.png'});
      if(width===390) await reconnect();
      else await retry.press('Enter');
      await page.waitForFunction(()=>document.querySelector('.markdown-body img')?.naturalWidth);
      assert.equal(images,2);
      assert.equal(await page.locator('.image-lightbox').count(),0);
      assert.equal(await retry.count(),0);
      await img.click();
      await page.locator('.image-lightbox').waitFor();
      await page.keyboard.press('Escape');
      await page.locator('.image-lightbox').waitFor({state:'detached'});
      await go('missing');
      await page.locator('.resource-notice[role=alert]').first().waitFor();
      await reconnect();
      await page.waitForTimeout(300);
      assert.equal(missing,1);
      await go('cancelled');
      await page.locator('.resource-cancel').first().click();
      await page.getByRole('button',{name:'重试',exact:true}).first().waitFor();
      release();
      await reconnect();
      await page.waitForTimeout(300);
      assert.equal(cancelled,1);
      assert.deepEqual(errors,[]);
      await page.close();
    }
    console.log('PASS recovery, image retry, lightbox, 404 and cancellation');
  } finally {await browser?.close();server.httpServer.close();}
})()
