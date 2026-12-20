const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{JSDOM}=require('jsdom');
let LinksPage;const fixture={links:[]};
test.before(async()=>{const bundle=await require('esbuild').build({entryPoints:['src/app/pages/BlogInfoPages.tsx'],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',loader:{'.css':'empty'},plugins:[{name:'page-fixture',setup(b){b.onResolve({filter:/components\/(ContentUI|DetailUI|AboutContent)$/},args=>({path:args.path,namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const ContentSkeleton=()=>null;export const SitePage=({children})=>children;export const PageHeading=()=>null;export const ResourceState=({children})=>children;export const EmptyState=()=>null;export const AboutContent=()=>null;export const useResource=()=>({data:globalThis.pageFixture});',loader:'jsx'}));}}]});const context={module:{exports:{}},exports:{},require,console,URL,pageFixture:fixture};vm.runInNewContext(bundle.outputFiles[0].text,context);LinksPage=context.module.exports.LinksPage;});
function icon(row){fixture.links=[{name:'Friend',url:'https://friend.example/blog?q=1',icon:'',description:'',...row}];return new JSDOM(renderToStaticMarkup(React.createElement(LinksPage))).window.document;}
test('blank friend icons use only the linked origin favicon and preserve custom icons',()=>{assert.equal(icon({}).querySelector('img').getAttribute('src'),'https://friend.example/favicon.ico');assert.equal(icon({icon:'/api/uploads/custom.webp'}).querySelector('img').getAttribute('src'),'/api/uploads/custom.webp');});
test('unsafe or non-web friend origins keep the initial fallback',()=>{for(const url of ['javascript:alert(1)','mailto:a@example.com','//evil.example','https://user:pass@evil.example']){const d=icon({url});assert.equal(d.querySelector('img'),null);assert.equal(d.querySelector('.blog-info-avatar').textContent,'F');}});


test('DOM bootstrap friend icon cannot introduce HTML or event attributes',()=>{
 const attack='/icon"><svg onload="alert(1)">';const seed=new JSDOM('<script id="seed" type="application/json"></script>');
 seed.window.document.getElementById('seed').textContent=JSON.stringify({icon:attack});
 const d=icon(JSON.parse(seed.window.document.getElementById('seed').textContent));
 assert.equal(d.querySelectorAll('img').length,1);assert.equal(d.querySelector('svg,[onload]'),null);
 const value=d.querySelector('img').getAttribute('src');assert.doesNotMatch(value,/[<>"']/);assert.equal(decodeURIComponent(value),attack);
});
