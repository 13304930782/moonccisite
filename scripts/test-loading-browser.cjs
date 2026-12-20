const assert=require('node:assert/strict'),fs=require('node:fs/promises'),{chromium}=require('playwright');
(async()=>{const {preview}=await import('vite');const server=await preview({preview:{host:'127.0.0.1',port:4999,strictPort:true},logLevel:'error'});let browser;try{
 browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{})});const page=await browser.newPage({locale:'zh-CN',reducedMotion:'no-preference'}),errors=[];page.on('pageerror',e=>errors.push(e.message));let pending=[];
 await page.route('**/api/**',async route=>{const p=new URL(route.request().url()).pathname;if(['/api/now','/api/activity','/api/posts','/api/posts/slow'].includes(p)){pending.push(route);return;}let body={items:[],total:0};if(p==='/api/settings/site')body={brand:{},hero:{title:'mooncci',subtitle:'技术与生活'},footer:{},weather:{enabled:false}};if(p==='/api/auth/session')body={user:null};await route.fulfill({json:body});});
 await fs.mkdir('.cache/loading-qa',{recursive:true});
 for(const width of [1440,375])for(const dark of [false,true]){
 await page.setViewportSize({width,height:900});await page.emulateMedia({colorScheme:dark?'dark':'light'});await page.goto('http://127.0.0.1:4999/article/slow');await page.locator('.resource-loading').waitFor();await page.evaluate(d=>{document.documentElement.classList.toggle('dark',d);document.documentElement.dataset.moonTheme=d?'dark':'light';},dark);
 const rect=await page.locator('.article-loading').boundingBox();
 assert.ok(rect.x>=16 && rect.width<=720 && rect.height>=500);
 const line=page.locator('.article-loading-body > .skeleton-shimmer').first();
 assert.equal(await line.evaluate(el=>getComputedStyle(el).animationName),'loading-light');
 await page.emulateMedia({reducedMotion:'reduce'});
 assert.equal(await line.evaluate(el=>getComputedStyle(el).animationName),'none');
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.screenshot({path:`.cache/loading-qa/article-${width}-${dark}.png`});
 await page.getByRole('button',{name:'取消加载'}).click();await page.getByRole('button',{name:'重试',exact:true}).waitFor();assert.ok((await page.locator('.resource-notice').boundingBox()).x>=19);await page.getByRole('button',{name:'重试',exact:true}).click();await page.locator('.resource-loading').waitFor();
 await page.goto('http://127.0.0.1:4999/');await page.locator('.now-panel .resource-loading').waitFor();assert.ok((await page.locator('.now-panel .resource-loading').boundingBox()).height<=130);assert.equal(await page.locator('.loading-feed .loading-row').count(),6);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:`.cache/loading-qa/home-${width}-${dark}.png`});
 for(const [path,selector] of [['articles','.list-placeholder-cover'],['updates','.updates-skeleton span']]){
   await page.goto('http://127.0.0.1:4999/'+path);
   const shape=page.locator(selector).first();
   await shape.waitFor({timeout:5000});
   assert.equal(await shape.evaluate(el=>getComputedStyle(el).animationName),'loading-light');
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await page.screenshot({path:`.cache/loading-qa/${path}-${width}-${dark}.png`});
 }
 }
 // A delayed session restore must not replace published content with a second loader.
 const visitor=await browser.newPage({locale:'zh-CN'});
 visitor.setDefaultTimeout(8000);
 const post={id:14,status:'published',slug:'test-article',title:'Cities: Skylines II 都市天际线2 进阶Mod推荐',aside:'一段简短的旁白',summary:'text',cover_image:'/favicon.ico',tags:[],created_at:'2026-12-19',content:'Example',available_locales:['zh-CN','en']};
 let restore,showArticle,reads=0;
 const articleReady=new Promise(resolve=>{showArticle=resolve;});
 const session=new Promise(resolve=>{ restore=resolve; });
 await visitor.route('**/api/**',async route=>{
   const path=new URL(route.request().url()).pathname;
   let json={items:[],total:0};
   if(path==='/api/auth/session'){await session; json={user:{id:2,username:'Visitor',role:'user'}};}
   if(path==='/api/settings/site')json={brand:{},hero:{},footer:{},weather:{enabled:false}};
   if(path==='/api/now'){reads++;json={content:'Visible while signing in',updated_at:'2026-12-19'};}
   if(path==='/api/posts')json=[post];
   if(path==='/api/posts/test-article'){await articleReady;json=post;}
   if(path.includes('/discovery'))json={related:[],previous:null,next:null};
   if(path.includes('/series/article/'))json=null;
   if(path.includes('comments'))json=[];
   await route.fulfill({json});
 });
 await visitor.goto('http://127.0.0.1:4999/',{waitUntil:'domcontentloaded'});
 const note=await visitor.locator('.now-panel .markdown-body').elementHandle();
 restore();
 await visitor.locator('.header-account summary').waitFor();
 await visitor.waitForTimeout(300);
 assert.equal(reads,1);
 assert.ok(await note.evaluate(el=>el.isConnected));
 await visitor.locator('.home-post-row').first().click();
 const cover=visitor.locator('.article-loading-cover');
 await cover.waitFor();
 const boxes=new Map();
 for(const width of [1440,390]){
   await visitor.setViewportSize({width,height:900});
   const box=await cover.boundingBox();boxes.set(width,box);
   assert.ok(Math.abs(box.width/box.height-(width>600?16/9:4/3))<0.01);
 }
 showArticle();
 const hero=visitor.locator('.article-presentation .hero-card');
 await hero.waitFor();
 await visitor.evaluate(()=>document.fonts.ready);
 for(const width of [390,1440]){
   await visitor.setViewportSize({width,height:900});
   const before=boxes.get(width),after=await hero.boundingBox();
   console.log(width,before,after);
   for(const key of ['x','y','width','height'])assert.ok(Math.abs(before[key]-after[key])<1, key+' at '+width);
 }
 await visitor.close();
 assert.deepEqual(errors,[]);console.log('PASS: article bounded loading/error, cancel/retry, compact home loading, desktop/mobile light/dark.');
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.httpServer.close(resolve));}})().catch(e=>{console.error(e);process.exitCode=1;});
