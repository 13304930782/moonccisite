import {useEffect, useRef, useState} from 'react';
import {Info, ChevronRight, RefreshCw, X} from 'lucide-react';
import {api} from '../lib/api';
import {useAuth} from '../context/AuthContext';
import {useI18n} from '../i18n';
import {AdminPagination} from '../components/AdminPagination';
import {AdminError, AdminEmpty, AdminLoading, AdminNotice} from '../components/admin/AdminState';
import '../../styles/analytics.css';
import '../../styles/admin-period.css';
import '../../styles/admin-access-security.css';

const endpoint='/admin/access-security';
const tabs={overview:'概览',requests:'请求明细',logins:'登录安全',limits:'限流记录',sources:'回源识别'};
type View=keyof typeof tabs;
const origins={esa:'ESA 可信回源',gateway:'旧网关',direct:'源站直连',unverified:'校验未通过'};
const results={success:'登录成功',failed:'登录失败',locked:'账号锁定',disabled:'账号禁用',error:'处理异常'};
const paths=['/','/assets/*','/api/health','/api/auth/login','/api/auth/*','/api/admin/*','/api/uploads/*','/api/posts/*','/api/comments/*','/api/*','/article/*','/admin/*','other'];
const labels:Record<number,string>={400:'请求无效',401:'未认证',403:'禁止访问',404:'资源不存在',408:'请求超时',429:'请求过多',499:'客户端中断',500:'内部错误',502:'网关错误',503:'服务不可用',504:'网关超时'};
const metrics=['全部请求','4xx','5xx','429'];
const zone=28800000,day=86400000;
const date=(ms:number)=>new Date(ms+zone).toISOString().slice(0,10);
const clock=(ms:number,full=false)=>new Date(ms+zone).toISOString().slice(11,full?19:16);
const fmt=(n:number)=>n.toLocaleString('en-US');
const duration=(n:number|null)=>n==null?'—':fmt(n)+' ms';
type Row={id:string;at_ms:number;route:string;status:number;duration_ms:number;ip:string|null;source:keyof typeof origins;policy:string|null;provider:string;user_id:number|null;result:keyof typeof results};
type Summary={health:{since:number|null;checked:number|null;available:boolean;partial:boolean;fault:number|null;lost:number};archived?:boolean;backlog:number;start:number;end:number;step:number;imported:number|null;rejected:number;counts:{bucket:number;status:number;n:number}[];
  groups:{n:number;source:keyof typeof origins;result:keyof typeof results;identified:number}[];
  timing:{p50:number|null;p95:number|null;max:number|null;slow:number};slow:Row[];rows:Row[];total:number};
const defaults={page:1,status:'',ip:'',route:'',source:'',sort:'new',slow:'0',result:''};
type Filters=typeof defaults;
type Change=(patch:Partial<Filters>)=>void;

function distribution(data:Summary){
  const bins=Array.from({length:Math.ceil((data.end-data.start)/data.step)},(_,i)=>({
    a:data.start+i*data.step,b:Math.min(data.start+(i+1)*data.step,data.end),v:[0,0,0,0]
  }));
  const codes=new Map<number,number>();
  for(const {bucket,status,n} of data.counts){
    const v=bins[bucket].v;
    v[0]+=n;
    if(status>=400){
      v[status>=500?2:1]+=n;
      codes.set(status,(codes.get(status)||0)+n);
    }
    if(status===429)v[3]+=n;
  }
  return {bins,totals:metrics.map((_,i)=>bins.reduce((sum,b)=>sum+b.v[i],0)),errors:[...codes].sort((a,b)=>b[1]-a[1])};
}
type Series=ReturnType<typeof distribution>;
function Trend({series,limits=false}:{series:Series;limits?:boolean}){
  const {t}=useI18n();
  const [kind,setKind]=useState(limits?3:0);
  const [hover,set]=useState(-1);
  const values=series.bins.map(b=>b.v[kind]);
  const max=Math.max(...values);
  const unit=10**Math.max(0,Math.floor(Math.log10(max||1))-1);
  const cap=Math.max(3,Math.ceil(max/(unit*3))*unit*3);
  const which=hover<0||hover>=values.length?values.indexOf(max):hover;
  const bin=series.bins[which];
  const labelTime=(ms:number)=>date(series.bins[0].a)!==date(series.bins.at(-1)!.b-1)?date(ms).slice(5)+' '+clock(ms):clock(ms);
  const period=labelTime(bin.a)+'–'+labelTime(bin.b);
  return <section className="trend">
    <div className="line"><h2>{limits?t('限流趋势'):t('请求趋势')}</h2>{!limits&&<select aria-label={t('趋势指标')} value={kind} onChange={e=>{set(-1);setKind(+e.target.value);}}>{metrics.map((v,i)=><option key={v} value={i}>{t(v)}</option>)}</select>}</div>
    {max>0?<><div className="legend">{hover<0?t('峰值'):t('时段')}　{period}　<b>{t('{n} 次',{n:fmt(values[which])})}</b></div>
    <div className="graph" role="group" aria-label={t('请求趋势')}>
      {[3,2,1,0].map(i=><div key={i} className="gridline" style={{top:(3-i)*100/3+'%'}}><span>{fmt(cap*i/3)}</span></div>)}
      <div className="columns" aria-hidden="true">{series.bins.map((b,i)=><div key={b.a} className={which===i?'picked':''}><span style={{height:100*values[i]/cap+'%',minHeight:values[i]?2:0}}/></div>)}</div>
      <input className="scrub" type="range" min={0} max={values.length-1} value={which} aria-label={t('选择趋势时段')} aria-valuetext={period+' '+values[which]} onChange={e=>set(+e.currentTarget.value)} onPointerMove={e=>{
        const rect=e.currentTarget.getBoundingClientRect();
        set(Math.max(0,Math.min(values.length-1,Math.floor((e.clientX-rect.left)*values.length/rect.width))));
      }} onPointerLeave={e=>{if(e.pointerType==='mouse'&&document.activeElement!==e.currentTarget)set(-1);}} onBlur={()=>set(-1)}/>
      <div className="axis">{Array.from({length:Math.min(4,values.length)+1},(_,i)=>{
        const k=Math.round(i*values.length/Math.min(4,values.length));
        return <span style={{left:k/values.length*100+'%'}} key={i}>{(series.bins.length>24?date(series.bins[k]?.a??series.bins.at(-1)!.b).slice(5):clock(series.bins[k]?.a??series.bins.at(-1)!.b))}</span>;
      })}</div>
    </div></>:<AdminEmpty title={t('所选时段未观察到此类响应')}/>}
  </section>;
}
function Address({row,login}:{row:Row;login:boolean}){
  const {t}=useI18n();
  const {user}=useAuth();
  const [ip,set]=useState(''),[busy,wait]=useState(false),[error,fail]=useState(false);
  const controller=useRef<AbortController|null>(null);
  useEffect(()=>()=>controller.current?.abort(),[]);
  useEffect(()=>{if(ip){const timer=setTimeout(()=>set(''),15000);return()=>clearTimeout(timer);}},[ip]);
  if(!row.ip)return <span className="faint">{t('未识别')}</span>;
  if(user?.role!=='owner')return <span>{row.ip}</span>;
  async function reveal(){
    if(ip){set('');return;}
    const request=new AbortController();
    controller.current=request;
    wait(true);fail(false);
    try{
      const data=await api(endpoint+'/address',{method:'POST',readOnly:true,cache:'no-store',signal:request.signal,body:JSON.stringify({kind:login?'login':'request',id:row.id})});
      set(data.ip);
    }catch{fail(true);}finally{wait(false);}
  }
  return <button className="address" type="button" onClick={reveal} disabled={busy} title={ip?t('隐藏 IP'):t('查看 IP，15 秒后隐藏')}>{busy?'…':ip||row.ip}{error?' · '+t('重试'):''}</button>;
}
function Rows({rows,login=false,limits=false,brief=false}:{rows:Row[];login?:boolean;limits?:boolean;brief?:boolean}){
  const {t}=useI18n();
  const ipLabel=t(login?'应用识别 IP':'访客 IP');
  return <table className="list"><thead><tr><th>{t('时间')}</th><th>{t(login?'账号编号':'请求路径')}</th><th>{t(login?'登录方式':'状态码')}</th>{!brief&&<th>{ipLabel}</th>}<th>{t(login?'结果':limits?'响应策略':'响应耗时')}</th></tr></thead>
  <tbody>{rows.map((r,i)=><tr className={login?'event':''} key={r.id||i}>
    <td>{date(r.at_ms).slice(5)} {clock(r.at_ms,true)}</td>
    <td>{login?(r.user_id?'#'+r.user_id:'—'):r.route==='other'?t('其他路径'):r.route}
      {!brief&&!login&&<small> {t(origins[r.source])}</small>}</td>
    <td data-label={login?'':'HTTP'} className={r.status>=400?'bad':''}>{login?(r.provider==='password'?t('密码'):r.provider):r.status}</td>
    {!brief&&<td data-label={ipLabel}><Address row={r} login={login}/></td>}
    <td>{login?t(results[r.result]):limits?(r.policy&&r.policy!=='unknown'?t('{n} 次 / {seconds} 秒',{n:r.policy.split('/')[0],seconds:r.policy.split('/')[1]}):t('未标明')):duration(r.duration_ms)}</td>
  </tr>)}</tbody></table>;
}
function Overview({data,open}:{data:Summary;open:Change}){
  const {t}=useI18n();
  const series=distribution(data),{totals,errors}=series;
  if(!totals[0])return <AdminEmpty title={t('此时段没有请求样本')}/>;
  const timing=data.timing;
  return <><div className="analytics-metrics">{['源站请求','客户端错误 4xx','服务端错误 5xx','限流响应 429'].map((label,i)=><button key={label} disabled={data.archived} onClick={()=>open({status:['','4xx','5xx','429'][i]})}><span className="muted">{t(label)}</span><strong>{fmt(totals[i])}</strong></button>)}</div>
    <div className="overview"><Trend series={series}/><section className="codes"><h2>{t('异常状态码')}</h2>
      <div className="legend">{t('4xx 与 5xx 共 {n} 次',{n:fmt(totals[1]+totals[2])})}</div>
      {errors.map(([code,n])=><button className="code" key={code} disabled={data.archived} onClick={()=>open({status:String(code)})}><b className={code>=500?'bad':''}>{code}</b><span>{t(labels[code]||'其他')}</span><i><em style={{width:n/errors[0][1]*100+'%'}}/></i><strong>{fmt(n)}</strong></button>)}
    </section></div>
    {data.archived?<p className="note">{t('仅保留汇总，无法查看历史请求明细和耗时。')}</p>:<section className="timing"><div className="line"><h2>{t('响应耗时')}</h2><button className="text-link" onClick={()=>open({sort:'slow'})}>{t('查看明细')}<ChevronRight size={16}/></button></div>
    <p className="sub">{t('主站 Nginx 总耗时，样本 {n} 条',{n:fmt(totals[0])})}</p>
    <div className="durations">{[['P50',duration(timing.p50)],['P95',duration(timing.p95)],['最长耗时',duration(timing.max)],['慢请求 ≥ 1 秒',t('{n} 次',{n:fmt(timing.slow)})]].map(([label,value])=><div key={label}><span>{t(label)}</span><strong>{value}</strong></div>)}</div>
    {!!data.slow.length&&<><h3>{t('最慢的请求')}</h3><Rows rows={data.slow} brief/></>}</section>}</>;
}
function Records({view,data,f,change}:{view:View;data:Summary;f:Filters;change:Change}){
  const {t}=useI18n();
  const login=view==='logins',limits=view==='limits';
  const {user}=useAuth();
  return <section className="part">
    <h2>{t(tabs[view])} · {!data.total&&data.health.partial?'—':fmt(data.total)}</h2>
    <p className="sub">{t(login?'只记录密码登录与第三方认证结果，未识别账号显示为横线。':limits?'429 已计入 4xx。响应策略来自上游限流响应头，未标明时不推断触发规则。':'路径按公开类别归并。IP 默认脱敏，无法确认的边缘节点地址不作为访客 IP。')}</p>
    {user?.role==='owner'&&<form className="filters" onSubmit={event=>{event.preventDefault();change({ip:String(new FormData(event.currentTarget).get('ip')||'').trim()});}}>
      <input type="search" name="ip" aria-label={t('精确 IP')} placeholder={t('精确 IP')} defaultValue={f.ip} maxLength={45} autoComplete="off"/>
      <button type="submit">{t('筛选')}</button>{f.ip&&<button type="button" onClick={()=>change({ip:''})}>{t('清除')}</button>}
    </form>}
    {limits&&<Trend series={distribution(data)} limits/>}
    {login&&<div className="filters"><select aria-label={t('登录结果')} value={f.result} onChange={e=>change({result:e.target.value})}>
      <option value="">{t('全部结果')}</option>
      {Object.entries(results).map(([key,label])=><option key={key} value={key}>{t(label)} ({data.groups.find(g=>g.result===key)?.n??(data.health.partial?'—':0)})</option>)}
    </select></div>}
    {view==='requests'&&<div className="filters">
      <select aria-label={t('状态码')} value={f.status} onChange={e=>change({status:e.target.value})}>
        <option value="">{t('全部状态码')}</option>
        {[...new Set(['4xx','5xx','200','204','206','301','302','304',...Object.keys(labels),f.status])].filter(Boolean).map(v=><option key={v}>{v}</option>)}
      </select>
      <select aria-label={t('请求路径')} value={f.route} onChange={e=>change({route:e.target.value})}><option value="">{t('全部路径')}</option>{paths.map(p=><option key={p} value={p}>{p==='other'?t('其他路径'):p}</option>)}</select>
      <select aria-label={t('回源类型')} value={f.source} onChange={e=>change({source:e.target.value})}><option value="">{t('全部来源')}</option>{Object.entries(origins).map(([k,v])=><option value={k} key={k}>{t(v)}</option>)}</select>
      <select aria-label={t('排序')} value={f.sort} onChange={e=>change({sort:e.target.value})}><option value="slow">{t('耗时最长')}</option><option value="new">{t('时间最新')}</option></select>
      <label><input type="checkbox" checked={f.slow==='1'} onChange={e=>change({slow:e.target.checked?'1':'0'})}/>{t('只看慢请求 ≥ 1 秒')}</label></div>}
    {data.rows.length?<Rows rows={data.rows} login={login} limits={limits}/>:!limits&&<AdminEmpty title={t(data.health.partial?'未查到记录，采集不完整，无法确认事件数。':'没有符合条件的记录')}/>}
    {data.total>50&&<AdminPagination label={t('记录分页')} page={f.page} total={data.total} disabled={false} onPage={page=>change({page})}/>}
  </section>;
}
function Guide({close}:{close:()=>void}){
  const {t}=useI18n(),dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{dialog.current?.showModal();},[]);
  return <dialog ref={dialog} onClose={close} aria-label={t('统计口径')}>
    <div className="line"><h2>{t('统计口径')}</h2><button aria-label={t('关闭')} onClick={()=>dialog.current?.close()}><X size={19}/></button></div>
    <h3>{t('源站请求')}</h3><p>{t('北京时间，按主站 HTTPS 请求结束时间统计，含探测和静态资源。邮件配置、带凭证的电量 RSS、未到源站的 ESA 请求不计入。采集前无法补算。')}</p>
    <h3>{t('响应耗时')}</h3><p>{t('按 Nginx 总耗时升序取最近秩分位数，含向客户端发送响应的时间。慢请求阈值为 1 秒。')}</p>
    <h3>{t('回源识别')}</h3><p>{t('ESA 可信回源要求地址和本站凭证同时通过。直连仅指非 ESA、非旧网关对端。访客 IP 识别与回源校验分别统计。')}</p>
    <h3>{t('登录安全')}</h3><p>{t('登录事件记录应用识别的来源，可能为回退地址。锁定表示登录返回锁定状态。未完成注册、账号绑定和无有效状态的回调不计入。')}</p>
    <h3>{t('数据保留')}</h3><p>{t('请求保留 7 天，登录事件保留 30 天，汇总保留 90 天。最早一天可能不完整。仅站长可查看登录事件和单条完整 IP。')}</p>
  </dialog>;
}
function Security({owner}:{owner:boolean}){
  const {t}=useI18n();
  const [view,setView]=useState<View>('overview'),[guide,show]=useState(false),[hours,range]=useState(0);
  const [auto,setAuto]=useState(false);
  const [stamp,setStamp]=useState(''),[f,filters]=useState(defaults),[version,refresh]=useState(0);
  const [response,setResponse]=useState<{key:string;loaded:number;data?:Summary;error?:string}>();
  const pin=useRef<number|undefined>(undefined);
  const {ip,...publicFilters}=f;
  const query=new URLSearchParams({view,hours:String(hours),date:stamp,...publicFilters,page:String(f.page)}).toString();
  const key=query+'#'+version;
  const data=response?.key===key?response.data:undefined;
  const error=response?.key===key?response.error:undefined;
  useEffect(()=>{
    const c=new AbortController();
    const pinned=pin.current;
    api(endpoint+(ip?'/filter':'')+'?'+query+(pinned?'&end='+pinned:''),{
      signal:c.signal,cache:'no-store',...(ip?{method:'POST',readOnly:true,body:JSON.stringify({ip})}:{})
    }).then(r=>{
      if(!c.signal.aborted){pin.current=r.end;setResponse({key,loaded:Date.now(),data:r});}
    }).catch(e=>{if(!c.signal.aborted)setResponse({key,loaded:Date.now(),error:e.message||t('读取统计失败')});});
    return()=>c.abort();
  },[key,query,ip,t]);
  const reload=()=>{pin.current=undefined;filters({...f,page:1});refresh(v=>v+1);};
  useEffect(()=>{
    if(!auto||stamp||f.page!==1||guide)return;
    const timer=setInterval(()=>{
      if(document.visibilityState==='visible'&&!document.activeElement?.closest('.filters')){
        pin.current=undefined;
        refresh(v=>v+1);
      }
    },60000);
    return()=>clearInterval(timer);
  },[auto,stamp,guide,key,f.page]);
  const change:Change=patch=>{
    if(patch.ip!==undefined)refresh(v=>v+1);
    filters({...f,page:1,...patch});
    if(patch.page)document.querySelector('.admin-main')?.scrollTo({top:0});
  };
  const go=(target:View,patch:Partial<Filters>={})=>{
    if(!stamp&&pin.current&&date(pin.current)!==date(Date.now()))pin.current=undefined;
    if(stamp&&stamp<date(Date.now()-(target==='logins'?29:target==='overview'?89:6)*day)){setStamp('');pin.current=undefined;}
    setView(target);filters({...defaults,...patch});
    document.querySelector('.admin-main')?.scrollTo({top:0});
  };
  const identified=data?.groups?.reduce((sum,g)=>sum+Number(g.identified||0),0)??0;
  const seen=data?.groups?.reduce((sum,g)=>sum+Number(g.n),0)??0;
  const showRange=data?(date(data.start)!==date(data.end-1)?date(data.start).slice(5)+' ':'')+clock(data.start)+'–'+(date(data.start)!==date(data.end-1)?date(data.end-1).slice(5)+' ':'')+(clock(data.end)==='00:00'&&date(data.end-1)!==date(data.end)?'24:00':clock(data.end)):'';
  const health=data?.health;
  const missing=data&&view!=='logins'&&!data.imported;
  return <article className="admin-page access-security">
    <header className="heading"><div><div className="line"><h1 className="admin-title">{t('访问与安全')}</h1>
      <button className="help" onClick={()=>show(true)}><Info size={17}/>{t('统计口径')}</button></div>
      <div className="sub"><input type="date" aria-label={t('统计日期')} className="date" value={stamp||date(data?data.end-1:Date.now())}
        min={date(Date.now()-(view==='logins'?29:view==='overview'?89:6)*day)} max={date(Date.now())} onChange={e=>{setStamp(e.target.value);range(0);reload();}}/>
        <span>{showRange} · {t('北京时间')}</span></div></div>
      <div className="tools"><div className="analytics-range admin-period-selector" aria-label={t('时间范围')}>
        {[1,6,0,24,168].map((v,i)=><button key={v} aria-pressed={v===hours} onClick={()=>{range(v);setStamp('');reload();}}>{t(['近 1 小时','近 6 小时','当日','近 24 小时','近 7 天'][i])}</button>)}
      </div><button type="button" className="icon-button" aria-label={t('刷新')} onClick={reload}><RefreshCw size={17}/></button></div>
    </header>
    <div className="updated"><span>{data&&t('更新于 {time}',{time:clock(response!.loaded,true)})}</span>
      <label><input type="checkbox" checked={auto} onChange={e=>setAuto(e.target.checked)}/>{t(auto&&(stamp||f.page!==1)?'自动刷新已暂停':'每分钟刷新')}</label></div>
    {guide&&<Guide close={()=>show(false)}/>}
    <nav className="views" aria-label={t('安全视图')}>{(Object.keys(tabs) as View[]).filter(v=>owner||v!=='logins').map(v=>
      <button key={v} onClick={()=>go(v)} aria-current={view===v?'page':undefined}>{t(tabs[v])}</button>)}</nav>
    {error?<><AdminError message={error} onRetry={reload}/>{ip&&<button className="text-link" onClick={()=>change({ip:''})}>{t('清除')}</button>}</>:!data?<AdminLoading/>:missing?<AdminEmpty title={t('请求采集尚未就绪')} hint={t('请检查专用日志和后台任务。')}/>:<>
      {health&&!health.available?<AdminNotice>{t(view==='logins'?'登录采集未就绪或已中断，只显示已记录的事件。':'采集异常或近 5 分钟没有新请求，数据可能不完整。')}</AdminNotice>:
        health?.partial&&<AdminNotice>{t('查询时段可能未完整覆盖，统计仅含已采集样本。')}</AdminNotice>}
      {health?.fault&&<AdminNotice>{t('最近采集异常')} · {date(health.fault)} {clock(health.fault,true)}</AdminNotice>}
      {health&&health.lost>0&&<AdminNotice>{t('累计未确认写入的登录事件 {n} 条',{n:fmt(health.lost)})}</AdminNotice>}
      {view==='logins'&&health?.checked&&<p className="note">{t('采集检查时间')} · {date(health.checked)} {clock(health.checked,true)}</p>}
      {view!=='logins'&&data.backlog>0&&<AdminNotice>{t('部分请求仍在导入，稍后刷新查看。')}</AdminNotice>}
      {view==='overview'?<Overview data={data} open={patch=>go('requests',patch)}/>:view==='sources'?<section className="part">
        <h2>{t('回源识别')}</h2>
        {!!seen&&<div className="durations">
          <div><span>{t('ESA 可信回源')}</span><strong>{fmt(data.groups.find(g=>g.source==='esa')?.n??0)}</strong></div>
          <div><span>{t('校验未通过')}</span><strong>{fmt(data.groups.find(g=>g.source==='unverified')?.n??0)}</strong></div>
          <div><span>{t('已识别 IP')}</span><strong>{fmt(identified)}</strong></div>
          <div><span>{t('IP 未识别或回退')}</span><strong>{fmt(seen-identified)}</strong></div>
        </div>}
        <p className="sub">{t('已识别 IP 的请求数 / 该来源请求总数。点击数量查看明细。')}</p>
        {data.groups.length?<div className="availability">{Object.entries(origins).map(([source,label])=>{
          const group=data.groups.find(g=>g.source===source);
          return <div key={source}><b>{t(label)}</b><button onClick={()=>go('requests',{source})}>{fmt(group?.identified||0)} / {fmt(group?.n||0)}　›</button></div>;
        })}</div>:<AdminEmpty title={t('此时段没有请求样本')}/>}
      </section>:<Records view={view} data={data} f={f} change={change}/>}
      {view!=='logins'&&data.imported&&<p className="note">{t('采集检查时间')} · {date(data.imported)} {clock(data.imported,true)} {data.rejected>0&&t('累计跳过 {n} 条异常记录',{n:fmt(data.rejected)})}</p>}
    </>}
  </article>;
}
export default function AdminAccessSecurityPage(){
  const {user}=useAuth();
  if(!user||!['owner','admin'].includes(user.role))return null;
  return <Security key={user.id+user.role} owner={user.role==='owner'}/>;
}
