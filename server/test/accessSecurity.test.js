const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const {once}=require('node:events');
const day=86400000;
const now=Date.now();
const fixture=(i,changes={})=>{
  const row=[i.toString(16).padStart(32,'0'),(now-120000-i)/1000,'/api/health',
    i===1?429:i===2?503:i===3?404:200,i/100,'esa','203.0.113.7',i===1?'200/60':'-'];
  return JSON.stringify(Object.assign(row,changes));
};

test('reject arbitrary paths, IDs, credentials, invalid IPs and expired records',()=>{
  const {parse}=require('../src/jobs/accessSecurity');
  for(const invalid of ['invalid','{}',fixture(5,{0:'bad'}),fixture(5,{2:'/api/posts/?secret=omit'}),
    fixture(5,{1:(now-8*day)/1000}),fixture(5,{5:'header'}),fixture(5,{6:'not-ip'}),fixture(5,{7:'token'})])
    assert.equal(parse(invalid,now),null);
  assert.equal(parse(fixture(4,{5:'unverified'}),now)[6],null);
});

test('dedicated MySQL, real JWT and role checks, importer, retention, auth events and pagination',
 {skip:!process.env.MOONCCI_QA_SOCKET},async t=>{
  const socketPath=process.env.MOONCCI_QA_SOCKET;
  assert.match(socketPath,/^\/private\/tmp\/mc-security\.[A-Za-z0-9]+\/db\.sock$/);
  const mysql=require('mysql2/promise');
  const suffix=randomBytes(5).toString('hex');
  const database='mooncci_qa_security_'+suffix;
  const connection=await mysql.createConnection({socketPath,user:'root',multipleStatements:true});
  const [[serverInfo]]=await connection.query('SELECT @@datadir dir,@@skip_networking offline');
  assert.equal(serverInfo.offline,1);
  assert.equal(path.resolve(serverInfo.dir),path.join(path.dirname(socketPath),'data'));
  await connection.query('CREATE DATABASE '+database);
  await connection.query('USE '+database);
  const db=require('../src/db');
  Object.assign(db.pool.config.connectionConfig,{socketPath,user:'root',password:'',database});
  process.env.JWT_SECRET=randomBytes(32).toString('hex');
  process.env.ACCOUNT_OPERATIONS_ENABLED='false';
  process.env.ACCESS_SECURITY_ENABLED='true';
  const express=require('express'), jwt=require('jsonwebtoken'),bcrypt=require('bcryptjs');
  const app=express();
  app.use(express.json());
  app.use('/api/auth',require('../src/routes/auth-cookie'));
  app.use('/stats',require('../src/routes/accessSecurity'));
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{
    await new Promise(done=>server.close(done));
    require('../src/services/securityEvents').stop();
    await require('../src/services/securityStorage').close();
    await db.end();
    await connection.query('DROP DATABASE '+database);
    await connection.end();
  });
  const sql=await fs.readFile(path.join(__dirname,'../database/migrations/202612130001_access_security.sql'),'utf8');
  const {migrate}=require('../scripts/migrate-access-security');
  await connection.query('CREATE TABLE schema_migrations(filename VARCHAR(255) PRIMARY KEY,checksum CHAR(64))');
  await connection.query("INSERT INTO schema_migrations VALUES('legacy.sql',REPEAT('a',64))");
  assert.equal(await migrate(connection),'pending');
  assert.equal(await migrate(connection,true),'applied');
  assert.equal(await migrate(connection,true),'already applied');
  const [[legacy]]=await connection.query("SELECT checksum FROM schema_migrations WHERE filename='legacy.sql'");
  assert.equal(legacy.checksum,'a'.repeat(64));
  await connection.query(sql);
  const schema=await fs.readFile(path.join(__dirname,'../database/schema.sql'),'utf8');
  assert(schema.includes(sql));
  for(const name of ['users','auth_revocations','auth_invalidations']){
    const part=schema.split(';').find(s=>s.includes('CREATE TABLE')&&s.includes(' '+name+' (')||s.includes('CREATE TABLE '+String.fromCharCode(96)+name+String.fromCharCode(96)));
    await connection.query(part.slice(part.indexOf('CREATE TABLE')));
  }
  const pass=randomBytes(15).toString('hex');
  const hash=await bcrypt.hash(pass,4);
  for(const [id,role] of ['owner','admin','editor','user'].entries()) {
    await db.execute('INSERT INTO users(id,username,role,email,password_hash) VALUES (?,?,?,?,?)',[id+1,role,role,role+'@example.test',hash]);
  }
  const origin='http://127.0.0.1:'+server.address().port;
  const request=(q,id=1,body)=>fetch(origin+'/stats'+q,{method:body?'POST':'GET',
    headers:{'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest',...(id?{Cookie:'mooncci_token='+jwt.sign({id,iat:Math.floor(now/1000)},process.env.JWT_SECRET)}:{})},
    body:body&&JSON.stringify(body)});
  const get=async(q,id,body)=>{
    const response=await request(q,id,body);
    assert.equal(response.status,200,q);
    assert.match(response.headers.get('cache-control'),/no-store/);
    return response.json();
  };
  for(const [id,code] of [[0,401],[3,403],[4,403]])assert.equal((await request('',id)).status,code);
  assert.equal((await request('?view=logins',2)).status,403);
  assert.equal((await request('/filter?view=requests',2,{ip:'203.0.113.7'})).status,403);
  assert.equal((await request('/address',2,{id:'1',kind:'login'})).status,403);
  assert.equal((await request('?page=0')).status,400);
  assert.equal((await request('?view=requests&status=bad')).status,400);
  assert.equal((await request('?ip=203.0.113.7')).status,400);
  assert.equal((await get('')).imported,null);
  assert.equal((await get('?view=logins')).health.available,false);
  const {readBatch,prune,startAccessSecurity}=require('../src/jobs/accessSecurity');
  const file=path.join(path.dirname(socketPath),suffix+'.jsonl');
  const lines=Array.from({length:100},(_,j)=>fixture(j+1,{5:['esa','gateway','direct','unverified'][j%4]}));
  await fs.writeFile(file,lines.join('\n')+'\nmalformed\n'+fixture(101).slice(0,10));
  assert.deepEqual(await readBatch(db,file,0,now),{accepted:100,rejected:1,truncated:false});
  await fs.appendFile(file,fixture(101).slice(10)+'\n');
  await readBatch(db,file,0,now);
  await fs.rename(file,file+'.1');
  await fs.writeFile(file,fixture(100)+'\n');
  const rotated=await readBatch(db,file+'.1',1,now);
  assert.equal(rotated.accepted,0);
  await readBatch(db,file,0,now);
  await assert.rejects(readBatch(db,file+'.missing',2,now),{code:'ENOENT'});
  const overview=await get('?hours=24');
  await db.query("INSERT INTO security_buckets VALUES (?,200,'direct',5,5)",[Math.floor((now-10*day)/300000)*300000]);
  const archive=await get('?date='+new Date(now-10*day+28800000).toISOString().slice(0,10));
  assert.equal(archive.archived,true);
  assert.equal(archive.counts[0].n,5);
  assert(!archive.rows && !archive.timing);
  assert.deepEqual(overview.timing,{p50:510,p95:960,max:1010,slow:2});
  assert.equal(overview.counts.reduce((s,r)=>s+r.n,0),101);
  const [[{counter}]]=await db.query('SELECT SUM(n) counter FROM security_buckets WHERE at_ms>=?',[now-day]);
  assert.equal(+counter,101);
  const first=await get('?view=requests&hours=168',2), second=await get('?view=requests&hours=168&page=2&end='+first.end,2);
  assert.equal(first.rows.length,50);
  assert.equal(second.rows.length,50);
  assert.equal(new Set(first.rows.concat(second.rows).map(r=>r.id)).size,100);
  assert(!JSON.stringify(first).includes('203.0.113.7'));
  const ip=await get('/address',1,{kind:'request',id:first.rows[0].id});
  assert.equal(ip.ip,'203.0.113.7');
  const filtered=await get('/filter?view=requests&hours=24&source=esa&status=429',1,{ip:ip.ip});
  assert.equal(filtered.total,1);
  assert.equal((await get('?view=requests&hours=24&status=4xx')).total,2);
  assert.equal((await get('?view=requests&hours=24&slow=1')).total,2);
  assert.equal((await get('?view=limits&hours=24')).rows[0].policy,'200/60');
  const sources=await get('?view=sources&hours=24');
  assert.equal(sources.groups.length,4);
  assert.equal(sources.groups.find(g=>g.source==='unverified').identified,0);
  const login=async password=>(await fetch(origin+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'owner@example.test',password})})).status;
  assert.equal(await login('wrong'),401);
  assert.equal(await login(pass),200);
  await db.query('UPDATE users SET locked_until=DATE_ADD(NOW(), INTERVAL 1 MINUTE) WHERE id=1');
  assert.equal(await login(pass),423);
  await new Promise(r=>setTimeout(r,80));
  const events=await get('?view=logins&hours=1');
  assert.deepEqual(events.rows.map(r=>r.result).sort(),['failed','locked','success']);
  assert(!JSON.stringify(events).includes(pass));
  const [[{before}]]=await db.query('SELECT COUNT(*) AS `before` FROM security_logins');
  assert.equal(before,3);
  if(process.env.MOONCCI_QA_NGINX){
    const real=path.join(path.dirname(socketPath),'real.jsonl');
    const imported=await readBatch(db,real,2,Date.now());
    assert.equal(imported.accepted,14);
    assert.equal(imported.rejected,0);
    const joined=await get('?view=requests&hours=24');
    assert.equal(joined.total,115);
    const limited=await get('?view=limits&hours=24');
    assert.equal(limited.total,6);
    assert.deepEqual(limited.rows.map(r=>r.policy).sort(),['10/900','120/60','200/60','40/60','unknown','unknown']);
    console.log('Nginx JSONL -> MySQL -> authenticated admin API OK');
  }
  const {storage}=require('../src/services/securityStorage');
  const eventsApi=require('../src/services/securityEvents');
  const worker=storage('worker');
  assert.notEqual(worker,db);
  const check=startAccessSecurity(worker,file);
  t.after(()=>check());
  await check.ready;
  assert.equal((await get('?view=requests')).health.available,true);
  await fs.rename(file,file+'.away');
  await check.tick();
  assert.equal((await get('?view=requests')).health.available,false);
  await fs.rename(file+'.away',file);
  await check.tick();
  assert.equal((await get('?view=requests')).health.available,true);
  check();
  // Hold the sole telemetry connection. Normal SQL and an actual login still run.
  const writer=storage('login');
  const blocker=await writer.getConnection();
  const started=performance.now();
  try {
    for(let j=0;j<32;j++)eventsApi.login({ip:'192.0.2.3'},'password','failed');
    await db.query('UPDATE users SET locked_until=NULL WHERE id=1');
    assert.equal(await login(pass),200);
    assert.equal((await db.query('SELECT 1 n'))[0][0].n,1);
    assert.equal(eventsApi.status.snapshot().losses,17);
    assert.equal((await get('?view=logins')).health.lost,17);
    console.log('held collector connection: independent SQL + HTTP login + status ms',Math.round(performance.now()-started));
  } finally {blocker.release();}
  await eventsApi.status.beat(writer);
  await eventsApi.status.beat(writer);
  assert.equal((await get('?view=logins')).health.lost,17);
  assert.equal((await db.query('SELECT COUNT(*) n FROM security_logins'))[0][0].n,19);
  // Simulate a lost write, without affecting authentication or its DB pool.
  const original=writer.execute;
  writer.execute=async()=>{throw Error('isolated outage');};
  try {
    assert.equal(await login(pass),200);
    await new Promise(r=>setImmediate(r));
    assert.equal(eventsApi.status.snapshot().losses,18);
  } finally {writer.execute=original;}
  await eventsApi.status.beat(writer);
  assert.equal((await get('?view=logins')).health.lost,18);
  await prune(db,now+8*day);
  const [[remaining]]=await db.query('SELECT (SELECT COUNT(*) FROM security_requests) req,(SELECT COUNT(*) FROM security_logins) auth,(SELECT SUM(n) FROM security_buckets) n');
  assert.deepEqual([remaining.req,remaining.auth,+remaining.n],[0,19,process.env.MOONCCI_QA_NGINX?120:106]);
  await prune(db,now+31*day);
  assert.equal((await db.query('SELECT COUNT(*) n FROM security_logins'))[0][0].n,0);
  await prune(db,now+91*day);
  assert.equal((await db.query('SELECT COUNT(*) n FROM security_buckets'))[0][0].n,0);
  let response;
  for(let i=0;i<41;i++){
    response=await request('');
    if(response.status===429)break;
  }
  assert.equal(response.status,429);
  assert.match(response.headers.get('ratelimit-policy'),/^40;w=60$/);
  process.env.ACCESS_SECURITY_ENABLED='false';
  assert.equal((await request('')).status,404);
});

test('bounded backlog survives rename, truncated input and replay', {skip:!process.env.MOONCCI_QA_SOCKET}, async t=>{
  const socketPath=process.env.MOONCCI_QA_SOCKET;
  assert.match(socketPath,/^\/private\/tmp\/mc-security\.[A-Za-z0-9]+\/db\.sock$/);
  const mysql=require('mysql2/promise');
  const suffix=randomBytes(6).toString('hex');
  const database='mooncci_qa_rotation_'+suffix;
  const c=await mysql.createConnection({socketPath,user:'root',multipleStatements:true});
  const [[settings]]=await c.query('SELECT @@datadir dir,@@skip_networking offline,VERSION() version');
  assert.equal(settings.offline,1);
  assert.equal(path.resolve(settings.dir),path.join(path.dirname(socketPath),'data'));
  await c.query('CREATE DATABASE '+database);
  const pool=mysql.createPool({socketPath,user:'root',database,connectionLimit:1});
  t.after(async()=>{await pool.end();await c.query('DROP DATABASE '+database);await c.end();});
  await c.query('USE '+database);
  await c.query(await fs.readFile(path.resolve(__dirname,'../database/migrations/202612130001_access_security.sql'),'utf8'));
  const {readBatch}=require('../src/jobs/accessSecurity');
  const file=path.join(path.dirname(socketPath),suffix+'.jsonl');
  const lines=Array.from({length:4000},(_,i)=>fixture(i+1)).join('\n')+'\n';
  await fs.writeFile(file,lines);
  await readBatch(pool,file,0,now);
  const [[state]]=await c.query('SELECT backlog,byte_offset FROM security_import WHERE slot=0');
  assert(state.backlog>0 && state.byte_offset<=131072);
  await fs.rename(file,file+'.1');
  await fs.writeFile(file,fixture(4001)+'\n');
  await readBatch(pool,file+'.1',1,now);
  await readBatch(pool,file,0,now);
  for(let i=0;i<6;i++) await readBatch(pool,file+'.1',1,now);
  await fs.writeFile(file+'.1',fixture(4000)+'\n');
  assert.equal((await readBatch(pool,file+'.1',1,now)).truncated,true);
  const [[result]]=await c.query('SELECT (SELECT COUNT(*) FROM security_requests) n,(SELECT SUM(n) FROM security_buckets) total,(SELECT SUM(backlog) FROM security_import) pending');
  assert.deepEqual([result.n,+result.total,+result.pending],[4001,4001,0]);
  console.log('MySQL',settings.version,'backlog after first pass',state.backlog,'bytes, 4001 IDs and aggregate agree after rotation');
});
