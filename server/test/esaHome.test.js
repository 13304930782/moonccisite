const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const {createSeoRouter} = require('../src/routes/seo');

const policy = "default-src 'self';script-src 'self' https://accounts.google.com;connect-src 'self';script-src-attr 'none'";
const key = 'content-security-policy-report-only';
async function fixture(t,extra='') {
 const app = express();
 app.use((req,res,next)=>{res.set(key,policy).set('Content-Security-Policy',"object-src 'none'");next();});
 app.use(createSeoRouter({
  db:{query:async()=>[[]]},
  readTemplate:async()=>'<html><head>'+extra+'</head><body><div id="root"></div></body></html>',
  renderDocument:async()=>({html:'<main></main>',data:{resources:{},errors:{}}}),
  injectDocument:async html=>html,
 }));
 const server=app.listen(0,'127.0.0.1');
 await require('node:events').once(server,'listening');
 t.after(()=>server.close());
 return (path='/',headers={})=>new Promise((resolve,reject)=>{
  http.get({hostname:'127.0.0.1',port:server.address().port,path,headers:{host:'moooncci.cn',...headers}},r=>{
   let body='';
   r.on('data',b=>body+=b);
   r.on('end',()=>resolve({body,headers:r.headers,status:r.statusCode}));
  }).on('error',reject);
 });
}
test('ESA manual integration is deferred once on clean primary homepage, across cache states', async t=>{
 const get=await fixture(t);
 for (const [state,options] of [['MISS',{}],['HIT',{}],['BYPASS',{cookie:'example=1'}]]) {
  const {body,headers,status}=await get('/',options);
  assert.equal(status,200);
  assert.equal(headers['x-home-cache'],state);
  assert.match(body,/<script defer [^>]*src="https:\/\/rjsperf\.myalicdn\.com\/sdk\.js"><\/script>/);
  assert.equal(body.split('rjsperf.myalicdn.com').length,2);
  assert.equal(headers[key],policy.replace('google.com','google.com https://rjsperf.myalicdn.com/sdk.js')
    .replace("connect-src 'self'","connect-src 'self' https://rumbtc.myalicdn.com"));
  assert.equal(headers['content-security-policy'],"object-src 'none'");
 }
 for (const [path,headers] of [['/',{host:'other.example'}],['/?source=test'],['/login'],['/account'],['/en'],['/',{authorization:'test'}],['/',{'x-mooncci-preview':'true'}]]) {
  const response=await get(path,headers);
  assert.doesNotMatch(response.body,/myalicdn/);
  assert.equal(response.headers[key],policy);
 }
});
test('does not double-load monitoring if already in the template',async t=>{
 const get=await fixture(t,'<script src="https://rjsperf.myalicdn.com/auto.js"></script>');
 const {body}=await get();
 assert.match(body,/auto\.js/);
 assert.doesNotMatch(body,/sdk\.js/);
});

test('a reference to the provider in page text does not suppress monitoring', async t=>{
 const get=await fixture(t,'<title>About https://rjsperf.myalicdn.com/auto.js</title>');
 const {body}=await get();
 assert.match(body,/<script defer [^>]+sdk\.js/);
});
