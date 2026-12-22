const {test}=require('node:test'),assert=require('node:assert/strict'),ts=require('typescript'),fs=require('node:fs');
function load(file, window, document) {
 const m={exports:{}};
 new Function('exports','module','window','document',ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(m.exports,m,window,document);
 return m.exports;
}
test('background loading waits for load without a fixed grace period, and cancels on unmount',()=>{
 let onload,timer,idle,calls=0,delay;
 const window={addEventListener:(event,fn)=>{onload=fn},removeEventListener:()=>{onload=null},setTimeout:(fn,ms)=>{timer=fn;delay=ms;return 1},clearTimeout:()=>{timer=null},requestIdleCallback:fn=>{idle=fn;return 2},cancelIdleCallback:()=>{idle=null}};
 const {afterInitialLoad}=load('src/app/lib/afterInitialLoad.ts',window,{readyState:'loading'});
 const cancel=afterInitialLoad(()=>calls++);
 assert.equal(timer,undefined);onload();assert.equal(delay,0);assert.equal(calls,0);timer();assert.equal(calls,0);idle();assert.equal(calls,1);cancel();assert.equal(idle,null);
 const stop=afterInitialLoad(()=>calls++);onload();timer();const queued=idle;stop();queued();assert.equal(calls,1);
});
test('responsive images only transform local raster uploads',()=>{
 const {responsiveImage}=load('src/app/lib/responsiveImage.ts');
 const card = responsiveImage('/api/uploads/a.webp');
 assert.match(card.srcSet,/224\/a.webp 224w, .*300\/a.webp 300w/);
 assert.match(card.srcSet,/540w/);
 assert.doesNotMatch(responsiveImage('/api/uploads/a.webp',true).srcSet,/224w|300w/);
 assert.equal(responsiveImage('/api/uploads/a.webp',true).sizes,'26px');
 for(const src of ['https://other.test/a.webp','/api/uploads/a.svg','/api/uploads/a.gif','/api/uploads/../a.webp'])assert.deepEqual(responsiveImage(src),{src});
});
