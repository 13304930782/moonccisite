const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const express = require('express');
const helmet = require('helmet');
const sharp = require('sharp');
const variants = require('../src/lib/imageVariants');

test('mobile covers use fixed widths and only generated names get extended browser caching', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cover-'));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const names = ['1792335652830-897c746b8829f.webp', '1792335652830-abcd1234-1234-1234-1234-123456789abc.webp', 'cover.webp'];
  const image = await sharp({create:{width:600,height:450,channels:3,background:'blue'}}).webp().toBuffer();
  for (const name of names) await fs.writeFile(path.join(dir,name),image);
  const handler = variants(dir);
  for (const name of names) for (const width of [180,224,300,360,540]) {
    const res = {set(key,value){assert.equal(key,'Cache-Control'); this.cache = value; return this;},
      type(format){assert.equal(format,'webp');return this;},send(data){this.data=data;}};
    await handler({params:{width,name}},res);
    assert.equal(res.cache, name==='cover.webp' ? 'public, max-age=3600' : 'public, max-age=604800, s-maxage=3600');
    assert.equal((await sharp(res.data).metadata()).width,width);
  }
  for (const params of [{width:225,name:names[0]}, {width:224,name:'missing.webp'}]) {
    let status;
    await handler({params}, {sendStatus(code){ status = code; }});
    assert.equal(status,404);
  }
});

test('report-only CSP retains script restrictions without a browser-ignored upgrade directive', async () => {
  const code = await fs.readFile(path.join(__dirname,'../src/index.js'),'utf8');
  const app = express();
  const start = code.indexOf('app.use(helmet(');
  const end = code.indexOf('// CORS', start);
  assert.ok(start>=0 && end>start);
  vm.runInNewContext(code.slice(start,end), {app,helmet});
  const server = app.listen(0,'127.0.0.1');
  try {
    await require('node:events').once(server,'listening');
    const response = await fetch('http://127.0.0.1:'+server.address().port+'/');
    const policy = response.headers.get('content-security-policy-report-only');
    assert.match(policy,/script-src 'self' https:\/\/accounts\.google\.com;/);
    assert.match(policy,/object-src 'none'/);
    assert.doesNotMatch(policy,/upgrade-insecure-requests/);
    await response.text();
  } finally { server.close(); }
});
