// Keep background work and report queries out of the business connection pools.
const mysql = require('mysql2/promise');
const db = require('../db');
const pools = new Map();
function storage(kind) {
  if (!pools.has(kind)) {
    const {host,port,user,password,database,socketPath} = db.pool.config.connectionConfig;
    const pool = mysql.createPool({
      host,port,user,password,database,socketPath,charset:'utf8mb4',
      connectionLimit:kind === 'report' ? 2 : 1, connectTimeout:2000,
      waitForConnections:true, queueLimit:kind === 'login' ? 17 : 3,
      idleTimeout:30000, maxIdle:0
    });
    pool.pool.on('connection', c => {
      c.query('SET SESSION innodb_lock_wait_timeout=2, SESSION lock_wait_timeout=2, SESSION max_execution_time=5000',
        error => { if (error) c.destroy(); });
    });
    pools.set(kind,pool);
  }
  return pools.get(kind);
}
async function close() {
  const pending = [...pools.values()].map(pool=>pool.end());
  pools.clear();
  await Promise.all(pending);
}

// One instance per producer. Counts are absolute within a process, so an
// uncertain commit can safely be retried. A gap between heartbeats is visible.
function monitor(stream) {
  const started = Date.now();
  let losses=0, fault=0, busy=false;
  function fail(n=0) { fault=Date.now(); losses+=n; }
  async function beat(pool, active=true, now=Date.now()) {
    if (busy) return;
    busy=true;
    try {
      await pool.execute(
        'INSERT INTO security_health(stream,since_ms,checked_ms,fault_ms,active,boot_ms,losses,total_lost) VALUES (?,?,?,?,?,?,?,?) '+
        'ON DUPLICATE KEY UPDATE fault_ms=GREATEST(fault_ms,VALUES(fault_ms),IF(VALUES(checked_ms)>checked_ms+120000,VALUES(checked_ms),0)), '+
        'total_lost=total_lost+VALUES(losses)-IF(boot_ms=VALUES(boot_ms),losses,0), '+
        'losses=VALUES(losses),boot_ms=VALUES(boot_ms),checked_ms=VALUES(checked_ms),active=VALUES(active)',
        [stream,started,now,fault,Number(active),started,losses,losses]);
    } catch (err) { fail(); throw err; }
    finally { busy=false; }
  }
  return {beat,fail,snapshot:()=>({started,losses,fault})};
}
module.exports={storage,monitor,close};
