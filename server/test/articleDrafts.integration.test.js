const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),crypto=require('crypto');
test('article drafts isolate public content, enforce versions and publish idempotently',{skip:process.env.DRAFT_INTEGRATION!=='true'},async t=>{
 const name=`mooncci_qa_drafts_${process.pid}`;
 // A transactional draft recheck must reuse the available connection.
 Object.assign(process.env,{DB_HOST:'127.0.0.1',DB_PORT:process.env.TEST_DB_PORT||'33079',DB_USER:'root',DB_PASSWORD:'',DB_NAME:name,DB_CONNECTION_LIMIT:'1',JWT_SECRET:'draft-test-secret-only-more-than-32-chars',SITE_URL:'https://mooncci.site',CSRF_TRUSTED_ORIGINS:'https://mooncci.site',PUBLISHING_ENABLED:'false'});
 const setup=await require('mysql2/promise').createConnection({host:'127.0.0.1',port:Number(process.env.DB_PORT),user:'root',multipleStatements:true});
 await setup.query(`CREATE DATABASE ${name} CHARACTER SET utf8mb4`);await setup.query(`USE ${name}`);await setup.query(fs.readFileSync(path.join(__dirname,'../database/schema.sql'),'utf8'));await setup.query(fs.readFileSync(path.join(__dirname,'../database/migrations/202609090002_auth_revocation.sql'),'utf8'));
 await setup.query('ALTER TABLE posts DROP COLUMN `aside`');await setup.query(fs.readFileSync(path.join(__dirname,'../database/migrations/202611120002_post_aside.sql'),'utf8'));
 const db=require('../src/db'),jwt=require('jsonwebtoken');const [owner]=await db.query('INSERT INTO users(username,email,password_hash,role) VALUES ("writer","writer@example.test","unused","editor")');const [other]=await db.query('INSERT INTO users(username,email,password_hash,role) VALUES ("other","other@example.test","unused","editor")');
 await db.query('DROP TABLE article_drafts');await db.query('ALTER TABLE posts DROP COLUMN version');
 await db.query('INSERT INTO posts(title,slug,content,status,author_id) VALUES ("Existing","existing","Keep original content","published",?)',[owner.insertId]);
 await setup.query(fs.readFileSync(path.join(__dirname,'../database/migrations/202609110001_article_drafts.sql'),'utf8'));
 // Upgrade the recreated legacy draft table before exercising current APIs.
 await require('../scripts/migrate-bilingual').migrate(setup);
 const [[legacy]]=await db.query('SELECT content,version FROM posts WHERE slug="existing"');assert.equal(legacy.content,'Keep original content');assert.equal(legacy.version,1);
 const token=id=>`mooncci_token=${jwt.sign({id,sessionStartedAt:Date.now()},process.env.JWT_SECRET)}`;const cookie=token(owner.insertId);
 const server=require('../src/index').listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(async()=>{await new Promise(r=>server.close(r));await db.end();await require('../src/platformDb').end();await setup.query(`DROP DATABASE ${name}`);await setup.end();});
 const req=(url,method='GET',body,auth=cookie)=>fetch(`http://127.0.0.1:${server.address().port}/api${url}`,{method,signal:AbortSignal.timeout(10000),headers:{'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest',Origin:'https://mooncci.site',Cookie:auth},...(body?{body:JSON.stringify(body)}:{})});
 async function checkDemotedAdmin(draft, action) {
  await db.query("UPDATE users SET role='admin' WHERE id=?", [owner.insertId]);
  process.env.PUBLISHING_ENABLED = 'true';
  const getConnection = db.getConnection.bind(db);
  const hook = t.mock.method(db, 'getConnection', async () => {
   await setup.query("UPDATE users SET role='user' WHERE id=?", [owner.insertId]);
   return getConnection();
  });
  try {
   const result = await req(`/article-drafts/${draft.id}/${action}`, 'POST', {version: draft.version});
   assert.equal(result.status, 403, await result.text());
   assert.equal(hook.mock.callCount(), 1, 'authorization should reach the transaction before denying');
  } finally {
   hook.mock.restore();
   process.env.PUBLISHING_ENABLED = 'false';
   await db.query("UPDATE users SET role='editor' WHERE id=?", [owner.insertId]);
  }
 }
 // Taxonomy lists and their counts must use whole tags, including literal wildcard characters.
 for(const [slug,tags] of [['tag-match',['React','CSS_100%']],['tag-related',['React Native','CSSA1000']],['tag-scalar','React'],['tag-mixed',[23,'CSS']]]) {
  await db.query("INSERT INTO posts(title,slug,content,status,author_id,tags) VALUES (?,?,?,'published',?,?)",[slug,slug,'Fixture',owner.insertId,JSON.stringify(tags)]);
 }
 for(const tag of ['React','CSS_100%']) {
  const filtered=await req(`/posts?format=paged&tag=${encodeURIComponent(tag)}`,'GET',null,'');
  assert.equal(filtered.status,200);
  const {items,total}=await filtered.json();
  assert.deepEqual(items.map(post=>post.slug),['tag-match']);
  assert.equal(total,1);
 }
 const tagsResponse=await req('/posts/meta/tags','GET',null,'');
 assert.equal(tagsResponse.status,200);
 const tags=await tagsResponse.json();
 assert.deepEqual(tags.find(item=>item.tag==='React'),{tag:'React',count:1});
 assert.ok(tags.every(item=>typeof item.tag==='string'));
 const direct={title:'Direct',slug:'direct-aside',content:'Direct body',summary:'Direct summary',summary_mode:'manual',status:'published',aside:'  直接保存  '};
 assert.equal((await req('/posts','POST',{...direct,aside:'字'.repeat(41)})).status,400);
 assert.equal((await req('/posts','POST',direct)).status,200);
 const directRead=await (await req('/posts/direct-aside','GET',null,'')).json();assert.equal(directRead.aside,'直接保存');
 assert.equal((await req(`/posts/${directRead.id}`,'PUT',{version:directRead.version,aside:'   '})).status,200);
 assert.equal((await (await req('/posts/direct-aside','GET',null,'')).json()).aside,null);
 const id=crypto.randomUUID();let r=await req('/article-drafts','POST',{id,payload:{}});assert.equal(r.status,200);let d=await r.json();assert.equal(d.version,1);
 assert.equal((await req('/article-drafts','POST',{id,payload:{title:'ignored'}})).status,200);
 assert.equal((await req(`/article-drafts/${id}`,'GET',null,'')).status,401);
 assert.equal((await req(`/article-drafts/${id}`,'GET',null,token(other.insertId))).status,404);
 assert.equal((await req(`/article-drafts/${id}/publish`,'POST',{version:1})).status,400);
 assert.equal((await req(`/article-drafts/${id}`,'PUT',{version:1,payload:{title:'Draft title',content:'First public body',slug:'draft-test',aside:'字'.repeat(41)}})).status,400);
 r=await req(`/article-drafts/${id}`,'PUT',{version:1,payload:{title:'Draft title',content:'First public body',slug:'draft-test',aside:'  这是旁白  '}});assert.equal(r.status,200);d=await r.json();assert.equal(d.payload.aside,'这是旁白');
 assert.equal((await req(`/article-drafts/${id}`,'PUT',{version:1,payload:{title:'stale'}})).status,409);
 r=await req(`/article-drafts/${id}/publish`,'POST',{version:d.version});assert.equal(r.status,200);d=await r.json();assert.ok(d.post_id);
 const published=await (await req(`/posts/${d.post_id}`,'GET',null,'')).json();assert.equal(published.content,'First public body');assert.equal(published.aside,'这是旁白');
 // Opening an untranslated English version alone is not an unpublished edit.
 const englishId=crypto.randomUUID();let english=await (await req('/article-drafts','POST',{id:englishId,post_id:d.post_id,locale:'en'})).json();assert.equal(english.dirty,0);
 let listing=(await (await req('/admin/posts')).json()).find(p=>p.id===d.post_id);assert.equal(Number(listing.has_unpublished),0);assert.equal(Number(listing.has_unpublished_en),0);
 english=await (await req(`/article-drafts/${englishId}`,'PUT',{version:english.version,locale:'en',payload:{...english.payload,title:'Real English draft'}})).json();assert.equal(english.dirty,1);
 listing=(await (await req('/admin/posts')).json()).find(p=>p.id===d.post_id);assert.equal(Number(listing.has_unpublished_en),1);
 assert.equal((await req(`/article-drafts/${englishId}`,'DELETE',{version:english.version,locale:'en'})).status,200);
 listing=(await (await req('/admin/posts')).json()).find(p=>p.id===d.post_id);assert.equal(Number(listing.has_unpublished),0);
 // Drafts written before the aside field existed inherit the public value.
 await db.query("UPDATE article_drafts SET payload=JSON_REMOVE(payload,'$.aside'),dirty=1,published_version=NULL WHERE id=?",[id]);
 d=await (await req(`/article-drafts/${id}`)).json();assert.equal(d.payload.aside,'这是旁白');
 const legacyPayload={...d.payload,content:'Legacy edit'};delete legacyPayload.aside;
 d=await (await req(`/article-drafts/${id}`,'PUT',{version:d.version,payload:legacyPayload})).json();assert.equal(d.payload.aside,'这是旁白');
 d=await (await req(`/article-drafts/${id}/publish`,'POST',{version:d.version})).json();assert.equal((await (await req(`/posts/${d.post_id}`,'GET',null,'')).json()).aside,'这是旁白');
 const replay=await (await req(`/article-drafts/${id}/publish`,'POST',{version:d.version})).json();assert.equal(replay.post_id,d.post_id);assert.equal(replay.replayed,true);
 d=await (await req(`/article-drafts/${id}`,'PUT',{version:d.version,payload:{...d.payload,content:'Unpublished revision',aside:'   '}})).json();assert.equal(d.payload.aside,null);assert.equal((await (await req(`/posts/${d.post_id}`,'GET',null,'')).json()).content,'Legacy edit');
 await checkDemotedAdmin(d, 'publish');
 assert.equal((await (await req(`/posts/${d.post_id}`,'GET',null,'')).json()).content,'Legacy edit');
 d=await (await req(`/article-drafts/${id}/publish`,'POST',{version:d.version})).json();const updated=await(await req(`/posts/${d.post_id}`)).json();assert.equal(updated.content,'Unpublished revision');assert.equal(updated.aside,null);assert.equal(updated.published_at,published.published_at);
 await checkDemotedAdmin(d, 'withdraw');
 assert.equal((await req(`/posts/${d.post_id}`,'GET',null,'')).status,200);
 d=await(await req(`/article-drafts/${id}/withdraw`,'POST',{version:d.version})).json();assert.equal((await req(`/posts/${d.post_id}`,'GET',null,'')).status,404);
 await db.query('UPDATE posts SET version=version+1 WHERE id=?',[d.post_id]);assert.equal((await req(`/article-drafts/${id}/publish`,'POST',{version:d.version})).status,409);
 assert.equal((await req(`/article-drafts/${id}`,'DELETE',{version:d.version})).status,200);assert.equal((await req(`/posts/${d.post_id}`)).status,200);
});
