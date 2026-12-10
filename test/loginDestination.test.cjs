const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const compiled=require('esbuild').buildSync({entryPoints:['src/app/lib/loginDestination.ts'],bundle:true,write:false,platform:'node',format:'cjs'}).outputFiles[0].text;
const sandbox={module:{exports:{}},URL,URLSearchParams};vm.runInNewContext(compiled,sandbox);const {loginDestination,authLink}=sandbox.module.exports;
test('login returns to allowed task routes but never an external or executable destination',()=>{
 for(const p of ['/account/submissions','/account/write?draft=123','/account/notifications','/admin/reviews?state=failed','/article/12#comments','/updates/4#comments-update-4','/electricity?roomId=test'])assert.equal(loginDestination(p),p);
 for(const p of ['https://evil.test','//evil.test','/\\evil.test','javascript:alert(1)','/api/auth/logout','/login?redirect=/admin','/account/../api/settings','/\n/evil.test',null])assert.equal(loginDestination(p),'');
 assert.equal(new URL(authLink('/register','/account/write?draft=123'),'https://local.invalid').searchParams.get('redirect'),'/account/write?draft=123');
});

test('browser and server share return rules; reset credentials stay out of request URL',()=>{
 const backend=require('../server/src/lib/loginDestination');
 for(const p of ['/account/write?draft=123','/account/settings?token=secret','/article/4#comments','/updates/4#comments-update-4','//evil.test','/updates/../api/auth/logout','/updates/4//evil.test','/admin/reviews?state=failed','/account/submissions?redirect=https://evil.test'])assert.equal(loginDestination(p),backend.loginDestination(p));
 const u=new URL(backend.resetLink('https://mooncci.site','secret','/account/submissions'));
 assert.equal(u.searchParams.get('token'),null);assert.equal(u.searchParams.get('redirect'),'/account/submissions');assert.equal(u.hash,'#token=secret');
});

test('article slug login returns preserve canonical and legacy links without allowing encoded separators',()=>{
 const backend=require('../server/src/lib/loginDestination');
 const allowed=['/article/cities-skylines-2-basic-mods#comments','/article/cities%3Askylinesii-basic-mod#comments','/article/legacy.v1','/article/pingu%E4%BC%81%E9%B9%85','/article/2024-11-13c%25e8%25af%25ad'];
 for(const value of allowed){
  assert.equal(loginDestination(value),value,value);assert.equal(backend.loginDestination(value),value,value);
  assert.equal(new URL(authLink('/login',value),'https://local.invalid').searchParams.get('redirect'),value);
  assert.equal(new URL(backend.resetLink('https://mooncci.site','secret',value)).searchParams.get('redirect'),value);
 }
 for(const value of ['/article/%2F%2Fevil.test','/article/a%5Cb','/article/a%3Fb','/article/a%23b','/article/a%00b','/article/a%1fb','/article/a%7Fb','/article/%ZZ','/article/../api/auth/logout','/article/%2e%2e/api/auth/logout','/article//evil.test']){
  assert.equal(loginDestination(value),'',value);assert.equal(backend.loginDestination(value),'',value);
 }
 assert.equal(loginDestination('/article/english-slug?token=secret&redirect=https%3A%2F%2Fevil.test#comments'),'/article/english-slug#comments');
});

test('login returns to current guarded pages and localized discussions',()=>{
 const backend=require('../server/src/lib/loginDestination');
 const routes=[
  '/node-monitor','/account/motion','/account/mailbox','/admin/taxonomy','/admin/ai-settings',
  '/admin/node-monitor','/admin/festivals','/admin/seo','/admin/mailbox','/admin/mailbox-requests',
  '/en/article/english-slug#comments-post-4','/en/updates/4#comments-update-4',
 ];
 for(const route of routes){
  assert.equal(loginDestination(route),route);
  assert.equal(backend.loginDestination(route),route);
  assert.equal(new URL(authLink('/login',route),'https://local.invalid').searchParams.get('redirect'),route);
 }
 for (const route of ['/en/admin/seo','/en/account/mailbox','/admin/unknown','/account/unknown','/en/updates/0']){
  assert.equal(loginDestination(route),'');
  assert.equal(backend.loginDestination(route),'');
 }
});

test('canonical return paths and fallbacks fit the OAuth state columns',()=>{
 const backend=require('../server/src/lib/loginDestination');
 const prefix='/en/article/';
 const exact=prefix+'a'.repeat(200-prefix.length);
 const encoded=prefix+'%E4%B8%AD'.repeat(22);
 for (const check of [loginDestination,backend.loginDestination]) {
  assert.equal(check(exact),exact);
  assert.equal(check(exact+'#comments'),exact);
  assert.equal(check(exact+'a'),'');
  assert.equal(check(encoded),'');
 }
});
