const fs = require('node:fs/promises');
const net = require('node:net');
const {storage,monitor} = require('../services/securityStorage');
const { enabled } = require('../services/securityEvents');
const day = 86400000;
const routes = ['/', '/assets/*', '/api/health', '/api/auth/login', '/api/auth/*', '/api/admin/*',
  '/api/uploads/*', '/api/posts/*', '/api/comments/*', '/api/*', '/article/*', '/admin/*', 'other'];
const sources = ['esa','gateway','direct','unverified'];

function parse(line, now) {
  let item;
  try { item = JSON.parse(line); } catch { return null; }
  if (!Array.isArray(item) || item.length !== 8) return null;
  const [id, seconds, route, status, duration, source, ip, policy] = item;
  if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id) ||
      !Number.isFinite(seconds) || seconds * 1000 < now - 7 * day || seconds * 1000 > now + 60000 ||
      !routes.includes(route) || !Number.isInteger(status) || status < 100 || status > 599 ||
      !Number.isFinite(duration) || duration < 0 || duration > 4294967 || !sources.includes(source) ||
      typeof ip !== 'string' || (ip !== '-' && !net.isIP(ip)) ||
      !['-', 'unknown', '3/60', '6/60', '20/60', '30/60', '40/60', '60/60', '120/60', '200/60', '300/60', '6/600', '10/900', '20/900', '30/900', '5/3600', '8/3600', '10/3600'].includes(policy)) return null;
  return [id, Math.round(seconds*1000), route, status, Math.round(duration*1000), source,
    ip === '-' || source === 'unverified' ? null : ip, status === 429 && policy !== '-' ? policy : null];
}

// One existing worker holds the process lease. Read a bounded complete-line batch.
// The request id makes replay after a crash or a log rename idempotent.
async function readBatch(pool, filename, slot, now) {
  const file = await fs.open(filename, 'r');
  try {
    const stat = await file.stat({bigint:true});
    if (!stat.isFile()) throw Error('invalid security log');
    const key = String(stat.dev) + '-' + String(stat.ino) + '-' + String(stat.birthtimeMs);
    // Follow a renamed inode without rereading yesterday's entire log.
    const [[cursor]] = await pool.query('SELECT slot,file_id,byte_offset FROM security_import WHERE file_id=? ORDER BY byte_offset DESC LIMIT 1', [key]);
    const start = cursor?.file_id === key && cursor.byte_offset <= stat.size ? Number(cursor.byte_offset) : 0;
    const buffer = Buffer.alloc(128*1024);
    const {bytesRead} = await file.read(buffer, 0, buffer.length, start);
    const newline = bytesRead ? buffer.lastIndexOf(10, bytesRead-1) : -1;
    const end = newline >= 0 ? newline+1 : bytesRead === buffer.length ? bytesRead : 0;
    const lines = end ? buffer.toString('utf8',0,end).trimEnd().split('\n') : [];
    const rows = lines.map(line => parse(line,now)).filter(Boolean);
    const backlog=Number(stat.size)-start-end;
    if (slot && !bytesRead && cursor?.slot===slot && cursor.byte_offset===start) return;
    const c=await pool.getConnection();
    try {
      await c.beginTransaction();
      if (rows.length) {
        const values = rows.map(() => '(UNHEX(?),?,?,?,?,?,INET6_ATON(?),?)').join(',');
        const [insert] = await c.query('INSERT INTO security_requests(id,at_ms,route,status,duration_ms,source,ip,policy) VALUES '+
          values+' ON DUPLICATE KEY UPDATE id=security_requests.id', rows.flat());
        // Replace only the affected five-minute counters, including late log lines.
        // Never re-count a partly expired oldest bucket from already pruned details.
        const buckets = [...new Set(rows.map(r=>Math.floor(r[1]/300000)*300000))].filter(t=>t>=now-7*day);
        if (insert.affectedRows && buckets.length) {
          const predicate=buckets.map(()=>'(at_ms>=? AND at_ms<?)').join(' OR ');
          await c.query('INSERT INTO security_buckets(at_ms,status,source,n,identified) '+
            'SELECT at_ms DIV 300000 * 300000 AS bucket,status,source,COUNT(*),COUNT(ip) '+
            'FROM security_requests WHERE '+predicate+' GROUP BY bucket,status,source '+
            'ON DUPLICATE KEY UPDATE n=VALUES(n),identified=VALUES(identified)',buckets.flatMap(t=>[t,t+300000]));
        }
      }
      await c.query('INSERT INTO security_import(slot,file_id,byte_offset,backlog,updated_ms,rejected) VALUES (?,?,?,?,?,?) '+
        'ON DUPLICATE KEY UPDATE file_id=VALUES(file_id),byte_offset=VALUES(byte_offset),backlog=VALUES(backlog),updated_ms=VALUES(updated_ms),rejected=rejected+VALUES(rejected)',
        [slot,key,start+end,backlog,now,lines.length-rows.length]);
      await c.commit();
    } catch (error) { await c.rollback(); throw error; }
    finally { c.release(); }
    return {accepted:rows.length, rejected:lines.length-rows.length, truncated:Boolean(cursor && cursor.byte_offset>stat.size)};
  } finally { await file.close(); }
}

async function prune(pool, now) {
  await pool.query('DELETE FROM security_requests WHERE at_ms < ? ORDER BY at_ms LIMIT 5000',[now-7*day]);
  await pool.query('DELETE FROM security_buckets WHERE at_ms < ? ORDER BY at_ms LIMIT 5000',[now-90*day]);
  await pool.query('DELETE FROM security_logins WHERE at_ms < ? ORDER BY at_ms LIMIT 5000',[now-30*day]);
}
function startAccessSecurity(pool, customFile) {
  if (!enabled()) return () => {};
  const db=pool || storage('worker');
  const health=monitor('requests');
  const filename = customFile || process.env.ACCESS_SECURITY_LOG || '/var/log/mooncci-access/requests.jsonl';
  let busy = false, cleanup = 0, warned = 0;
  const tick = async () => {
    if (busy) return;
    busy = true;
    const now = Date.now();
    let active=true;
    try {
      if (now >= cleanup) { await prune(db,now); cleanup=now+60000; }
      // Check oldest first so the previous offsets survive a rename. A missing
      // archive must not prevent the current file from making progress.
      for (const slot of [2,1,0]) {
        try {
          const result=await readBatch(db,slot ? filename+'.'+slot : filename,slot,now);
          if (result?.rejected || result?.truncated) health.fail();
        } catch (error) {
          if (slot && error.code==='ENOENT') continue;
          active=false; health.fail();
          if (now > warned) { console.warn('[access-security] log_read_failed',slot); warned=now+60000; }
        }
      }
      await health.beat(db,active);
    } catch {
      health.fail();
      if (now > warned) { console.warn('[access-security] import_failed'); warned=now+60000; }
    } finally { busy=false; }
  };
  const timer=setInterval(tick,10000);
  const stop=()=>clearInterval(timer);
  stop.tick=tick;
  stop.ready=tick();
  return stop;
}
module.exports={routes,sources,parse,readBatch,prune,startAccessSecurity};
