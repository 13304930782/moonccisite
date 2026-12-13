const { storage } = require('../services/securityStorage');
const { isIP } = require('node:net');
const { authRequired, adminOnly, ownerOnly } = require('../middleware/auth');
const { enabled, results } = require('../services/securityEvents');
const { routes, sources } = require('../jobs/accessSecurity');
const router = require('../lib/asyncRouter')();
const day = 86400000, zone = 8 * 3600000;
const windowSQL = 'at_ms >= ? AND at_ms < ?';
const bad = res => res.status(400).json({message:'统计参数无效。'});

router.use((_req,res,next)=>{
  res.set('Cache-Control','private, no-store');
  res.vary('Cookie'); res.vary('Authorization');
  next();
});
router.use(authRequired, adminOnly, (req,res,next)=>{
  if (req.service) return res.sendStatus(403);
  return enabled() ? next() : res.status(404).json({message:'访问与安全尚未启用。'});
});
router.use(require('express-rate-limit')({windowMs:60000,limit:40,standardHeaders:true,legacyHeaders:false,message:{message:'统计查询频繁，请稍后重试。'}}));

function mask(ip) {
  if (!ip) return null;
  if (ip.includes(':')) return ip.split(':').slice(0,2).join(':')+':****';
  return ip.split('.').slice(0,2).join('.')+'.*.*';
}
async function page(c, login, where, params, sort, number) {
  const table = login ? 'security_logins' : 'security_requests';
  const [[{total}]] = await c.query('SELECT COUNT(*) AS total FROM '+table+' WHERE '+where,params);
  const fields = login ? 'CAST(id AS CHAR) id,user_id,provider,result' :
    'HEX(id) id,route,status,duration_ms,source,policy';
  const order = sort==='slow' ? 'duration_ms DESC,at_ms DESC,id DESC' : 'at_ms DESC,id DESC';
  const [rows] = await c.query('SELECT '+fields+',at_ms,INET6_NTOA(ip) ip FROM '+table+
    ' WHERE '+where+' ORDER BY '+order+' LIMIT 50 OFFSET ?', [...params, (number-1)*50]);
  return {total,rows:rows.map(r=>({...r,ip:mask(r.ip)}))};
}
async function overview(c, range, step, archived) {
  const [counts] = archived
    ? await c.query('SELECT (at_ms-?) DIV ? bucket,status,CAST(SUM(n) AS UNSIGNED) n FROM security_buckets WHERE '+
      windowSQL+' GROUP BY bucket,status',[range[0],step,...range])
    : await c.query('SELECT (at_ms-?) DIV ? bucket,status,COUNT(*) n FROM security_requests WHERE '+
      windowSQL+' GROUP BY bucket,status',[range[0],step,...range]);
  if(archived)return {counts,archived:true};
  const [durations] = await c.query('SELECT duration_ms ms, COUNT(*) n FROM security_requests WHERE '+
    windowSQL+' GROUP BY duration_ms ORDER BY duration_ms',range);
  const total=durations.reduce((sum,row)=>sum+row.n,0);
  function percentile(fraction) {
    let rank=Math.ceil(total*fraction);
    return durations.find(row=>(rank-=row.n)<=0)?.ms ?? null;
  }
  const [slow] = await c.query('SELECT at_ms,route,status,duration_ms FROM security_requests WHERE '+
    windowSQL+' AND duration_ms>=1000 ORDER BY duration_ms DESC,at_ms DESC LIMIT 3',range);
  return {counts,slow,timing:{p50:percentile(.5),p95:percentile(.95),max:durations.at(-1)?.ms??null,
    slow:durations.reduce((sum,r)=>sum+(r.ms>=1000?r.n:0),0)}};
}
async function query(req,res){
  const ip=req.method==='POST'?req.body?.ip:'';
  if(ip && req.user.role!=='owner')return res.sendStatus(403);
  if((req.method==='POST' && (req.get('X-Requested-With')!=='XMLHttpRequest'||typeof ip!=='string'||!isIP(ip)))||'ip' in req.query)return bad(res);
  const {view='overview', hours='0', page:rawPage='1', route='', source='', sort='new', status='', slow='0', result='', date='', end=''}=req.query;
  if (Object.values(req.query).some(v=>typeof v!=='string') ||
      !['overview','requests','logins','limits','sources'].includes(view) ||
      !['0','1','6','24','168'].includes(hours) || !/^[1-9]\d{0,4}$/.test(rawPage) ||
      (status && !/^(?:[1-5]\d\d|[45]xx)$/.test(status)) ||
      !['new','slow'].includes(sort) || !['0','1'].includes(slow) ||
      (route&&!routes.includes(route)) || (source&&!sources.includes(source)) || (result&&!results.includes(result))) return bad(res);
  const login=view==='logins';
  if(ip && !['requests','limits','logins'].includes(view)) return bad(res);
  if (login && req.user.role!=='owner') return res.sendStatus(403);
  const now=Date.now(), today=Math.floor((now+zone)/day)*day-zone;
  const anchor=date ? Date.parse(date+'T00:00:00+08:00') : today;
  const history=login?29:view==='overview'?89:6;
  if (date && (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(anchor) ||
      new Date(anchor+zone).toISOString().slice(0,10)!==date || anchor>today || anchor<today-history*day)) return bad(res);
  const until=end?Number(end):Math.min(now,anchor+day);
  if (!Number.isSafeInteger(until)||until<=anchor||until>Math.min(now,anchor+day)) return bad(res);
  const start=hours==='0'?anchor:until-Number(hours)*3600000;
  const archived=view==='overview' && anchor<today-6*day;
  if(archived && (hours!=='0'||until!==anchor+day))return bad(res);
  if(!archived && start<now-(login?30:7)*day-3600000)return bad(res);
  const step=({'1':300000,'6':900000,'0':3600000,'24':3600000,'168':21600000})[hours];
  const range=[start,until];
  const data={start,end:until,step,view};
  const c=await storage('report').getConnection();
  try {
    await c.query('START TRANSACTION READ ONLY');
    const [[state]] = await c.query('SELECT MAX(IF(slot=0,updated_ms,NULL)) updated_ms, SUM(rejected) rejected, SUM(backlog) backlog FROM security_import');
    data.backlog=Number(state.backlog||0);
    data.imported=state?.updated_ms??null;
    data.rejected=Number(state.rejected||0);
    const [[producer]]=await c.execute('SELECT * FROM security_health WHERE stream=?',[login?'login':'requests']);
    const local=login ? require('../services/securityEvents').status.snapshot() : null;
    const fault=Math.max(producer?.fault_ms||0,local?.fault||0);
    data.health={
      since:producer?.since_ms||null, checked:producer?.checked_ms||null,
      available:Boolean(producer?.active && now-producer.checked_ms<=120000 && (login || data.imported)),
      fault:fault||null,
      lost:login ? Number(producer?.total_lost||0)+Math.max(0,local.losses-(producer?.boot_ms===local.started?producer.losses:0)) : 0
    };
    if (!login) {
      const [[latest]]=await c.query('SELECT MAX(at_ms) last_ms FROM security_requests');
      data.health.latest=latest.last_ms;
      if(!latest.last_ms || now-latest.last_ms>300000) data.health.available=false;
    }
    data.health.partial=!data.health.available || start<producer?.since_ms ||
      (fault>=start && fault<until) || (!login && data.backlog>0);
    if(view==='overview') Object.assign(data,await overview(c,range,step,archived));
    if(view==='sources'){
      const [groups]=await c.query('SELECT source,COUNT(*) n,COUNT(ip) identified FROM security_requests WHERE '+windowSQL+' GROUP BY source',range);
      data.groups=groups;
    }
    if(view==='limits'){
      const [counts]=await c.query('SELECT (at_ms-?) DIV ? bucket,status,COUNT(*) n FROM security_requests WHERE '+
        windowSQL+' AND status=429'+(ip?' AND ip=INET6_ATON(?)':'')+' GROUP BY bucket,status',[start,step,...range,...(ip?[ip]:[])]);
      data.counts=counts;
    }
    if (login || view==='limits' || view==='requests'){
      let where=windowSQL;
      const params=[...range];
      if(ip){where+=' AND ip=INET6_ATON(?)';params.push(ip);}
      if(login) {
        const [groups]=await c.query('SELECT result,COUNT(*) n FROM security_logins WHERE '+where+' GROUP BY result',params);
        data.groups=groups;
        if(result){where+=' AND result=?';params.push(result);}
      } else if(view==='limits') where+=' AND status=429';
      else {
        if(status.endsWith('xx')){
          where+=' AND status BETWEEN ? AND ?';
          const low=Number(status[0])*100;params.push(low,low+99);
        }else if(status){where+=' AND status=?';params.push(Number(status));}
        if(route){where+=' AND route=?';params.push(route);}
        if(source){where+=' AND source=?';params.push(source);}
        if(slow==='1')where+=' AND duration_ms>=1000';
      }
      Object.assign(data,await page(c,login,where,params,login?'new':sort,Number(rawPage)));
    }
    await c.commit();
    res.json(data);
  } catch(error){await c.rollback();throw error;}
  finally{c.release();}
}
router.get('/',query);
router.post('/filter',query);

// Clear addresses are never preloaded. Use a same-origin POST so IDs stay out of URL logs.
router.post('/address',ownerOnly,async(req,res)=>{
  const {kind,id}=req.body||{};
  if(req.get('X-Requested-With')!=='XMLHttpRequest')return res.sendStatus(403);
  if (typeof id!=='string'|| !(kind==='login'?/^[1-9]\d{0,18}$/.test(id):kind==='request'&&/^[a-fA-F0-9]{32}$/.test(id)))return bad(res);
  const target=kind==='login'?'security_logins WHERE id=?':'security_requests WHERE id=UNHEX(?)';
  const [[row]]=await storage('report').query('SELECT INET6_NTOA(ip) ip FROM '+target+' AND at_ms>=?',[id,Date.now()-(kind==='login'?30:7)*day]);
  if(!row?.ip)return res.status(404).json({message:'没有可用地址。'});
  res.json({ip:row.ip});
});
module.exports=router;
