// Apply only this reviewed additive migration. Do not replay or rewrite legacy SQL.
const { readFileSync }=require('node:fs');
const { createHash }=require('node:crypto');
const path=require('node:path');
const filename='202612130001_access_security.sql';
const sql=readFileSync(path.join(__dirname,'../database/migrations',filename),'utf8').trim();
const checksum=createHash('sha256').update(sql).digest('hex');
const tables=['security_requests','security_logins','security_import','security_buckets','security_health'];

async function migrate(c,apply=false) {
  const [[lock]]=await c.query("SELECT GET_LOCK('mooncci_schema_migrations',5) acquired");
  if(lock.acquired!==1) throw Error('Migration lock unavailable');
  try {
    const [history]=await c.execute('SELECT checksum FROM schema_migrations WHERE filename=?',[filename]);
    const [existing]=await c.query('SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN (?)',[tables]);
    if(history.length){
      if(history[0].checksum!==checksum || existing.length!==tables.length) throw Error('Migration checksum or table inventory mismatch');
      return 'already applied';
    }
    if(existing.length) throw Error('Table collision or interrupted DDL. Review before continuing.');
    if(!apply) return 'pending';
    await c.query('SET SESSION lock_wait_timeout=5');
    // DDL autocommits. Reject partial state on a subsequent attempt.
    for(const statement of sql.split(';').map(s=>s.trim()).filter(Boolean)) await c.query(statement);
    await c.execute('INSERT INTO schema_migrations(filename,checksum) VALUES(?,?)',[filename,checksum]);
    return 'applied';
  } finally { await c.query("SELECT RELEASE_LOCK('mooncci_schema_migrations')"); }
}
if(require.main===module) {
  require('dotenv').config({path:path.resolve(__dirname,'../.env')});
  const {DB_HOST,DB_PORT,DB_NAME,DB_USER,DB_PASSWORD}=process.env;
  async function main(){
    const flag=process.argv[2];
    if(!DB_NAME || !DB_USER || !['--dry-run','--apply'].includes(flag)) throw Error('Expected database and mode');
    const c=await require('mysql2/promise').createConnection({database:DB_NAME,host:DB_HOST||'127.0.0.1',port:Number(DB_PORT||3306),user:DB_USER,password:DB_PASSWORD});
    try { console.log(filename,checksum,await migrate(c,flag==='--apply')); }
    finally { await c.end(); }
  }
  main().catch(e=>{console.error('Scoped migration stopped',e.code||e.message);process.exitCode=1;});
}
module.exports={migrate};
