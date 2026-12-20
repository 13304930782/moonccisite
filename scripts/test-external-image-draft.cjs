const assert=require('node:assert/strict');
const {chromium}=require('playwright');
async function main(){const {preview}=await import('vite');const server=await preview({preview:{host:'127.0.0.1',port:4197,strictPort:true}});let browser;
try{browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHANNEL?{channel:process.env.PLAYWRIGHT_CHANNEL}:{})});const page=await browser.newPage({locale:'zh-CN',viewport:{width:390,height:844}});let draft,offline=false,saves=0;const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.route('**/api/**',async route=>{const path=new URL(route.request().url()).pathname,method=route.request().method();let body={};
if(path==='/api/auth/session')body={user:{id:1,username:'Writer',role:'owner'}};
else if(path==='/api/upload/media')body={items:[{filename:'fixture.png',display_name:'测试图片',url:'/fixture.png',alt_text:''}],total:1};
else if(path==='/api/article-drafts'&&method==='POST'){const input=route.request().postDataJSON();draft ||= {id:input.id,version:1,payload:{...input.payload,title:'Dimensions',summary:'short',summary_mode:'manual',content:'![portrait](https://img.example.test/portrait.png)'},updated_at:new Date().toISOString()};body=draft;}
else if(path.startsWith('/api/article-drafts/')){if(offline){await route.abort();return;}if(method==='PUT'){const input=route.request().postDataJSON();assert.equal(input.version,draft.version);draft={...draft,payload:input.payload,version:draft.version+1,updated_at:new Date().toISOString()};saves++;}body=draft;}
await route.fulfill({json:body});});

page.setDefaultTimeout(9500);
const url='https://img.example.test/portrait.png';
await page.route(url,route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="320" height="770"/>'}));
await page.goto('http://127.0.0.1:4197/admin/write');
await page.getByRole('button',{name:'发布',exact:true}).click();
const image=page.frameLocator('iframe[title="文章设备预览"]').locator('.markdown-body img');
await image.waitFor({state:'attached'});
console.log(await image.evaluate(i=>[i.naturalWidth,i.naturalHeight]));
for(let n=0;n<50&&!draft.payload.external_dimensions;n++)await page.waitForTimeout(100);
assert.deepEqual(draft.payload.external_dimensions,{[url]:{width:320,height:770}});
assert.deepEqual(errors,[]);
console.log('PASS: editor preview stores external dimensions',saves);
}finally{await browser?.close();await server.httpServer.close();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
