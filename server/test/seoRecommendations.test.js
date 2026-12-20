const test=require('node:test'),assert=require('node:assert/strict'),express=require('express');
const seo=require('../src/lib/seo'),{createSeoRouter}=require('../src/routes/seo');
test('homepage title follows the editable site title without an SEO prefix',()=>{
 assert.equal(seo.baseMeta('/',{site_title:'mooncci的博客'}).title,'mooncci的博客');
 assert.equal(seo.baseMeta('/',{site_title:'新的站点名称'}).title,'新的站点名称');
 assert.equal(seo.baseMeta('/').title,'mooncci');
 assert.equal(seo.baseMeta('/').robots,'index, follow');
 assert.equal(seo.baseMeta('/articles',{site_title:'mooncci的博客'}).title,'文章 · 技术实践与经验记录 · mooncci的博客');
 const html=seo.renderHtml('<html><head><title>old</title></head></html>',seo.baseMeta('/',{site_title:'A & B'}));
 assert.match(html,/<title>A &amp; B<\/title>/);
 assert.match(html,/property="og:title" content="A &amp; B"/);
 assert.match(html,/name="twitter:title" content="A &amp; B"/);
});
test('public landing pages have distinct informative metadata and canonical URLs',()=>{
 const metas=Object.keys(seo.titles).map(path=>seo.baseMeta(path));
 assert.equal(new Set(metas.map(m=>m.title)).size,metas.length);
 assert.equal(new Set(metas.map(m=>m.description)).size,metas.length);
 for(const m of metas){assert.ok(m.description.length>=60);assert.ok(m.description.length<=160);assert.equal(new URL(m.canonical).origin,'https://moooncci.cn');}
});
test('short summaries use real body text without duplicating leading text',()=>{
 const body='这是正文中详细的部署步骤。'.repeat(15);
 assert.equal(seo.contentDescription('简短摘要',body),('简短摘要 '+body).slice(0,160));
 assert.equal(seo.contentDescription('这是正文',body),body.slice(0,160));
 assert.equal(seo.contentDescription('',body),body.slice(0,160));
 assert.equal(seo.contentDescription('真实短内容',''),'真实短内容');
 const summary='完整且真实的文章摘要。'.repeat(12);
 assert.equal(seo.contentDescription(summary,body),summary.slice(0,160));
 const m=seo.articleMeta({id:1,title:'部署实践',summary:'简短摘要',content:body});
 assert.equal(m.description,m.jsonLd.description);
 assert.equal(seo.projectMeta({slug:'demo',name:'Demo',summary:'简短摘要',content:body}).description,m.description);
});
test('activity filters and pagination have distinct metadata; public images remain crawlable',async t=>{
 const app=express();app.use(createSeoRouter({db:{query:async()=>[[{setting_value:'{"site_title":"mooncci"}'}]]},loadResource:async()=>({total:36,pageSize:12})}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>new Promise(r=>server.close(r)));
 const base=`http://127.0.0.1:${server.address().port}`;
 const get=async query=>{const r=await fetch(base+'/api/seo?'+query);assert.equal(r.status,200);return r.json();};
 const all=await get('path=/updates'),post=await get('path=/updates&type=post'),update=await get('path=/updates&type=update'),release=await get('path=/updates&type=release');
 assert.equal(new Set([all,post,update,release].map(m=>m.title)).size,4);
 assert.equal(new Set([all,post,update,release].map(m=>m.description)).size,4);
 const page=await get('path=/updates&type=post&page=2');assert.equal(page.canonical,'https://moooncci.cn/updates?page=2&type=post');assert.notEqual(page.description,post.description);
 assert.equal((await fetch(base+'/api/seo?path=/updates&type=bad')).status,404);
 const robots=await(await fetch(base+'/robots.txt')).text();assert.match(robots,/Disallow: \/api\/\n/);const rules=robots.split('\n').flatMap(line=>{const m=/^(Allow|Disallow): (.+)$/.exec(line);return m?[{allow:m[1]==='Allow',path:m[2]}]:[];});
 const crawlable=url=>{
  const matches=rules.filter(r=>new RegExp('^'+r.path.replace(/[.+?^{}()|[\]\\]/g,'\\$&').replace(/\*/g,'.*')).test(url)).sort((a,b)=>b.path.replace(/[\*$]/g,'').length-a.path.replace(/[\*$]/g,'').length||Number(b.allow)-Number(a.allow));
  return !matches.length||matches[0].allow;
 };
 for(const path of ['/api/uploads/photo.jpg','/api/uploads/photo.png','/api/uploads/photo.webp','/api/image-variants/180/photo.png'])assert.ok(crawlable(path),path);
 for(const path of ['/api/uploads/releases/PromptDock.dmg','/api/uploads/releases/cover.png','/api/uploads/manual.pdf','/api/uploads/unknown.bin','/api/auth/session'])assert.equal(crawlable(path),false,path);assert.match(robots,/Allow: \/api\/image-variants\/\n/);
});

test('home localized title and default share image metadata preserve custom branding',()=>{
 for(const locale of ['zh-CN','en']){
  const meta=seo.localizeMeta(seo.baseMeta('/',{site_title:'mooncci的博客'}),'/',locale);
  assert.equal(meta.title,locale==='en'?"mooncci's Blog | Software Development & Networking":'mooncci 的博客｜软件开发、网络与服务器实践');
  const html=seo.renderHtml('<html><head></head></html>',meta);
  assert.match(html,/property="og:image:width" content="1200"/);
  assert.match(html,/property="og:image:height" content="630"/);
  assert.match(html,/property="og:image:alt" content="mooncci/);
  assert.match(html,/name="twitter:image:alt" content="mooncci/);
 }
 const custom=seo.localizeMeta(seo.baseMeta('/',{site_title:'自定义',share_image_url:'/other.png'}),'/');
 assert.equal(custom.title,'自定义');
 assert.doesNotMatch(seo.renderHtml('<html><head></head></html>',custom),/image:(width|height|alt)/);
});
