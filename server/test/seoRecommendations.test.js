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
 const sentence='这是正文中详细的部署步骤。';
 const body=sentence.repeat(15);
 assert.equal(seo.contentDescription('简短摘要',body),'简短摘要 '+sentence.repeat(11));
 assert.equal(seo.contentDescription('这是正文',body),sentence.repeat(12));
 assert.equal(seo.contentDescription('',body),sentence.repeat(12));
 assert.equal(seo.contentDescription('真实短内容',''),'真实短内容');
 const summary='完整且真实的文章摘要。'.repeat(12);
 assert.equal(seo.contentDescription(summary,body),summary.slice(0,160));
 const m=seo.articleMeta({id:1,title:'部署实践',summary:'简短摘要',content:body});
 assert.equal(m.description,m.jsonLd.description);
 assert.equal(seo.projectMeta({slug:'demo',name:'Demo',summary:'简短摘要',content:body}).description,('简短摘要 '+body).slice(0,160));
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

test('short article metadata uses the body, keeps the author headline and never splits emoji',()=>{
 const summary='这是一份技术配置说明。'.repeat(3);
 const m=seo.articleMeta({id:9,title:'配置说明',category:'开发实践',summary,content:summary+'具体步骤如下。'});
 assert.equal(m.title,'配置说明 · 开发实践 · mooncci');
 assert.equal(m.jsonLd.headline,'配置说明');
 assert.equal(m.description,summary+'具体步骤如下。');
 assert.equal(m.jsonLd.description,m.description);
 assert.equal(seo.contentDescription('','甲'.repeat(159)+'🌙尾'),'甲'.repeat(159)+'🌙');
 assert.equal(seo.contentDescription('原文只有四字',''),'原文只有四字');
});
test('tag descriptions and short updates respect locale and published data',()=>{
 const rows=[{title:'开发指南'},{title:'开发指南'},{title:'配置方法'}];
 assert.match(seo.tagDescription('JS','blog',rows,'zh-CN'),/3 篇.*《开发指南》、《配置方法》/);
 assert.doesNotMatch(seo.tagDescription('JS','blog',rows,'en'),/开发指南|配置方法/);
 const update=seo.updateMeta({id:3,content:'上线了',published_utc:'2026-12-11T16:00:00Z'});
 assert.match(update.title,/上线了 · 博客近况/);
 assert.match(update.description,/2026-12-12.*上线了/);
 assert.equal(update.canonical,'https://moooncci.cn/updates/3');
});
test('article IDs and aliases redirect directly to the slug and tag metadata excludes unrelated titles',async t=>{
 const db={query:async(sql)=>{
  if(sql.includes('JOIN users'))return [[{id:18,title:'公开文章',slug:'example-guide',content:'正文'}]];
  if(sql.includes('SELECT tags')){
   assert.match(sql,/status='published'/);
   return [[{tags:'["JS"]',title:'脚本实践'},{tags:'["CSS"]',title:'无关标题'},{tags:'"JS"',title:'错误格式'}]];
  }
  return [[]];
 }};
 const app=express();
 app.use(createSeoRouter({db,readTemplate:async()=>'<html><head></head><body><div id="root"></div><script></script></body></html>'}));
 const server=app.listen(0,'127.0.0.1');
 await new Promise(r=>server.once('listening',r));
 t.after(()=>new Promise(r=>server.close(r)));
 const base='http://127.0.0.1:'+server.address().port;
 for(const key of ['18','old-guide']){
  const response=await fetch(base+'/article/'+key+'?ref=test',{redirect:'manual'});
  assert.equal(response.status,301);
  assert.equal(response.headers.get('location'),'/article/example-guide?ref=test');
 }
 const meta=await (await fetch(base+'/api/seo?path=/tag/JS')).json();
 assert.match(meta.description,/1 篇.*脚本实践/);
 assert.doesNotMatch(meta.description,/无关标题|错误格式/);
});

test('update dates use the public Shanghai calendar and metadata preserves literal dollar signs',()=>{
 const update={id:4,content:'更新',published_utc:'2026-12-11T15:59:59Z'};
 assert.match(seo.updateMeta(update).description,/2026-12-11/);
 assert.match(seo.updateMeta({...update,published_utc:'2026-12-11T16:00:00Z',content_locale:'en',content:'Published'}).description,/2026-12-12/);
 assert.equal(seo.updateMeta({id:5,content:'无日期'}).description,'mooncci 的近况。无日期');
 const meta=seo.articleMeta({id:1,title:'配置',content:'价格标记 $$ 示例'});
 const html=seo.renderHtml('<html><head></head><body></body></html>',meta);
 assert.ok(html.includes('name="description" content="价格标记 $$ 示例"'));
});

test('article descriptions end before lists and prefer full sentences to partial text',()=>{
 const lead='这篇文章介绍了使用新版本时需要了解的基础知识。';
 const intro='在开始配置之前，需要先确认当前版本与各项设置，避免覆盖现有内容。接下来分为以下几个步骤：';
 assert.equal(seo.contentDescription(lead,intro+'\n\n1. 第一步\n2. 第二步'),lead+' '+intro.slice(0,-1)+'。');
 const sentence='甲'.repeat(80)+'。';
 assert.equal(seo.contentDescription('',sentence+'乙'.repeat(95)),sentence);
 assert.equal(seo.contentDescription('首段','首段\n\n第二段提供补充。'),'首段 第二段提供补充。');
});

test('brief entries include real dates without rewriting article headlines or duplicating the text',()=>{
 const post={id:13,title:'个人随笔',content:'个人随笔',summary:'个人随笔',category:'建站',author_name:'Author',published_at:'2026-05-20T18:00:00Z',updated_at:'2026-06-20T02:00:00Z'};
 const meta=seo.articleMeta(post);
 assert.match(meta.title,/个人随笔 · 建站 · 2026-05-21/);
 assert.equal(meta.jsonLd.headline,post.title);
 assert.match(meta.description,/Author.*2026-05-21.*建站.*2026-06-20/);
 assert.equal(meta.description.split(post.title).length,2);
 assert.equal(meta.description,meta.jsonLd.description);
 const note=seo.updateMeta({id:3,content:'测试',published_utc:'2026-09-09T03:00:00Z'});
 assert.match(note.title,/2026-09-09/);
 assert.match(note.description,/测试.*时间线/);
 assert.equal(seo.localizeMeta(seo.baseMeta('/',{site_title:'mooncci的博客'}),'/','en').siteName,"mooncci's Blog");
});
