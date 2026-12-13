const { clientIp } = require('../lib/clientIp');
const {storage,monitor}=require('./securityStorage');
const status=monitor('login');

const enabled = () => process.env.ACCESS_SECURITY_ENABLED === 'true';
const providers = new Set(['password','google','github','qq','wechat','gitee','microsoft']);
const results = ['success','failed','locked','disabled','error'];
// Login events are rare and independent of the request log. Never delay a login on audit I/O.
let pending = 0;
let warnedAt = 0;
let timer;
function start() {
  if (!enabled() || timer) return;
  const beat=()=>status.beat(storage('login')).catch(warn);
  timer=setInterval(beat,30000);
  timer.unref();
  void beat();
}
function stop() { clearInterval(timer); timer=null; }
function drop() { status.fail(1); warn(); }
function warn() {
  if (Date.now() - warnedAt > 60000) {
    warnedAt = Date.now();
    console.warn('[access-security] login_event_unavailable');
  }
}
function login(req, provider, result, userId = null) {
  if (!enabled() || !providers.has(provider) || !results.includes(result)) return;
  start();
  if (pending >= 16) return drop();
  const values = [Date.now(), Number.isSafeInteger(userId) ? userId : null, provider, result, clientIp(req)];
  pending++;
  Promise.resolve().then(() => storage('login').execute(
    'INSERT INTO security_logins(at_ms,user_id,provider,result,ip) VALUES (?,?,?,?,INET6_ATON(?))', values
  )).catch(drop).finally(() => { pending--; });
}
module.exports = { login, enabled, results, start, stop, status };
