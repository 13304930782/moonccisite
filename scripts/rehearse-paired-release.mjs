import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';

const root=resolve(process.argv[2]);
const require=createRequire(join(root,'server/package.json'));
const renderer=createRequire(join(root,'server/runtime/document.mjs'));
assert.equal(renderer('ws/package.json').version,'8.23.1');
const sharp=require('sharp');
const image=await sharp({create:{width:2,height:2,channels:3,background:'white'}}).png().toBuffer();
assert.equal((await sharp(image).metadata()).width,2);
const {renderDocument,injectDocument}=require('./src/lib/publicDocument');
const {verifyLive}=await import(pathToFileURL(join(root,'verify-live.mjs')));
const template=await readFile(join(root,'dist/index.html'),'utf8');
const pageData={items:[],total:0,page:1,pageSize:12};

async function loader(path){
  const {pathname,searchParams}=new URL(path,'http://fixture');
  if(pathname==='/settings/site')return {brand:{site_title:'Paired fixture'},hero:{},footer:{}};
  if(pathname==='/now')return {content:''};
  if(pathname==='/publishing/config')return {enabled:true};
  if(pathname==='/subscriptions/status')return {available:false};
  if(pathname==='/posts'&&!searchParams.has('format'))return [];
  if(pathname==='/projects')return [];
  return pageData;
}

let stale=false;
const server=createServer(async(req,res)=>{
  try{
    const {pathname}=new URL(req.url,'http://fixture');
    if(pathname==='/'||pathname==='/articles'||pathname==='/en/articles'){
      res.setHeader('Content-Type','text/html');
      res.end(stale&&pathname==='/en/articles'?template:
        await injectDocument(template,await renderDocument(pathname,loader)));
    }else if(pathname.startsWith('/api/')){
      res.setHeader('Content-Type','application/json');
      res.setHeader('Cache-Control','private, no-store');
      res.statusCode=pathname==='/api/health'?200:401;
      res.end(JSON.stringify(res.statusCode===200?{ok:true}:{message:'Unauthorized'}));
    }else if(pathname==='/index.html'||/^\/assets\/[a-zA-Z0-9_.\/-]+\.(js|css)$/.test(pathname)){
      res.setHeader('Content-Type',pathname.endsWith('.js')?'application/javascript':
        pathname.endsWith('.css')?'text/css':'text/html');
      res.end(await readFile(join(root,'dist',pathname.slice(1))));
    }else{
      res.statusCode=404;
      res.end('fixture path not found');
    }
  }catch(error){
    console.error('Paired fixture error:',error.message);
    res.statusCode=500;
    res.end('fixture rendering failed');
  }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
try{
  const url='http://127.0.0.1:'+server.address().port;
  const checks=await verifyLive(url,root,{pairedSsr:true});
  for(const item of checks)console.log(item.ok?'PASS':'FAIL',item.label,item.message||'');
  assert.ok(checks.every(item=>item.ok));
  stale=true;
  const failure=await verifyLive(url,root,{pairedSsr:true});
  assert.equal(failure.filter(item=>!item.ok).length,1);
  assert.match(failure.find(item=>!item.ok).label,/\/en\/articles/);
  console.log('Paired checksum, isolated renderer, native Sharp, routed SSR and stale-response fault passed.');
}finally{
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
}
