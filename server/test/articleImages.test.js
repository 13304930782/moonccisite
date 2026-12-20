const test = require('node:test');
const assert = require('node:assert/strict');
const { articleImageDimensions } = require('../src/lib/articleImages');
test('only referenced local active images are queried once, with bound parameters', async () => {
  let calls = 0;
  const db = { query: async (sql, params) => {
    calls++; assert.match(sql, /status='active'/);
    assert.deepEqual(params, ['cover.webp', 'body.png', 'ref.jpg']);
    return [[{filename:'cover.webp',width:800,height:600}, {filename:'body.png',width:400,height:900},
      {filename:'ref.jpg',width:null,height:9}, {filename:'unrelated.png',width:800,height:600}]];
  }};
  const dimensions = await articleImageDimensions({cover_image:'/api/uploads/cover.webp',content:
    '![A](/api/uploads/body.png?v=2) ![B](/api/uploads/body.png)\n[x]: /api/uploads/ref.jpg\n![remote](https://elsewhere.test/api/uploads/remote.png)'}, db);
  assert.equal(calls,1);
  assert.deepEqual(dimensions, {'/api/uploads/cover.webp':{width:800,height:600},'/api/uploads/body.png':{width:400,height:900}});
});
test('no local images means no extra database query; large articles are bounded', async () => {
  assert.deepEqual(await articleImageDimensions({content:'text'}, {query:()=>assert.fail('unexpected query')}),{});
  await articleImageDimensions({content:Array.from({length:400},(_,i)=>`![](/api/uploads/${i}.png)`).join('\n')},
    {query:async(_,params)=>{assert.equal(params.length,200);return [[]];}});
});
test('invalid sizes are omitted',async()=>{
  const result=await articleImageDimensions({content:'![](/api/uploads/a.png)'},
    {query:async()=>[[{filename:'a.png',width:0,height:30},{filename:'a.png',width:Infinity,height:30}]]});
  assert.deepEqual(result,{});
});

test('cover descriptions use only active local media and skip duplicate or missing titles',async()=>{
 const {addCoverAlt}=require('../src/lib/articleImages');
 const posts=[{cover_image:'/api/uploads/p.webp'},{cover_image:'/api/uploads/p.webp',title:'snow'},{cover_image:'https://example.com/p.webp'},{cover_image:'/api/uploads/missing.jpg'}];
 await addCoverAlt(posts,{query:async(sql,args)=>{
  assert.match(sql,/status='active'/);
  assert.deepEqual(args,[['p.webp','missing.jpg']]);
  return [[{filename:'p.webp',alt_text:' snow '}]];
 }});
 assert.deepEqual(posts.map(p=>p.cover_alt),['snow',undefined,undefined,undefined]);
});

test('external sizes are scoped to published language and exact URLs without remote I/O',async()=>{
 const {externalDimensions,publishedDimensions}=require('../src/lib/articleImages');
 const {snapshot}=require('../src/lib/articleRevisions');
 const {payload}=require('../src/lib/articlePublishing');
 const url='https://images.example/a.png?v=2&lang=en',size={width:320,height:780};
 const content='<img src="'+url.replace('&','&amp;')+'">';
 const input={[url]:size,'https://hidden.example/b.png':size};
 const expected={[url]:size};
 const saved=payload({content,external_dimensions:input});
 assert.deepEqual(snapshot(saved).external_dimensions,expected);
 assert.deepEqual(externalDimensions(content,{[url]:{width:1.4,height:600}}),{});
 assert.deepEqual(externalDimensions('deleted',input),{});
 const db={query:async(sql,args)=>{assert.match(sql,/kind='publish'/);assert.deepEqual(args,[14,'en']);return [[{sizes:JSON.stringify(input)}]]}};
 assert.deepEqual(await publishedDimensions({content,id:14,status:'published',content_locale:'en'},db),expected);
 assert.deepEqual(await publishedDimensions({content,id:14,status:'draft'},{}),{});
});
