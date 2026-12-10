import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { verifyLive } from './verify-live.mjs';

const candidate = resolve(process.argv[2]);
const lab = await mkdtemp(join(resolve(process.argv[3]), 'paired-activation-'));
const baseline = join(lab, 'baseline');
const runtime = join(lab, 'runtime');
const apiPort = 32171;
const apiOrigin = 'http://127.0.0.1:' + apiPort;
const dbSettings = {
  DB_HOST: '127.0.0.1', DB_PORT: '33079', DB_USER: 'root', DB_PASSWORD: '',
  DB_NAME: 'mooncci_qa_audit_v2', MAIL_ENABLED: 'false', ELECTRICITY_ENABLED: 'false',
  NEWSLETTER_DELIVERY_ENABLED: 'false', GITHUB_SYNC_ENABLED: 'false', ENGAGEMENT_ENABLED: 'false',
  HOST: '127.0.0.1', PORT: String(apiPort), SITE_URL: 'https://moooncci.cn',
  JWT_SECRET: 'isolated-paired-release-fixture-only', MOONCCI_RUNTIME_DIR: runtime,
};

await cp(candidate, baseline, { recursive: true, errorOnExist: true, force: false });
const changes = [
  ['dist/index.html', '</head>', '<meta name="release-fixture" content="baseline"></head>'],
  ['server/src/index.js', 'const app = express();', "const app = express();\napp.use((_req, res, next) => { res.set('X-Release-Fixture', 'baseline'); next(); });"],
];
let baselineHashes = await readFile(join(baseline, 'SHA256SUMS'), 'utf8');
for (const [file, from, to] of changes) {
  const target = join(baseline, file);
  const original = await readFile(target, 'utf8');
  const patched = original.replace(from, to);
  assert.notEqual(original, patched);
  await writeFile(target, patched);
  const hash = createHash('sha256').update(patched).digest('hex');
  baselineHashes = baselineHashes.split('\n').map(line => line.endsWith('  ' + file) ? hash + '  ' + file : line).join('\n');
}
await writeFile(join(baseline, 'SHA256SUMS'), baselineHashes);

let staticRoot = baseline;
const backendPaths = new Map([
  ['/', '/'], ['/articles', '/articles'], ['/en/articles', '/en/articles'],
  ['/api/health', '/api/health'], ['/api/auth/me', '/api/auth/me'],
  ['/api/admin/users', '/api/admin/users?page=1&pageSize=1'],
  ['/api/posts', '/api/posts?format=paged&page=1&pageSize=1'],
]);
const gateway = createServer(async (req, res) => {
  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.end();
    return;
  }
  const path = new URL(req.url, apiOrigin).pathname;
  if (path === '/index.html' || /^\/assets\/[a-zA-Z0-9_./-]+\.(js|css)$/.test(path)) {
    try {
      const asset = await readFile(join(staticRoot, 'dist', path.slice(1)));
      res.setHeader('Content-Type', path.endsWith('.js') ? 'application/javascript' :
        path.endsWith('.css') ? 'text/css' : 'text/html');
      res.end(asset);
    } catch {
      res.statusCode = 404;
      res.end();
    }
    return;
  }
  const upstreamPath = backendPaths.get(path);
  if (!upstreamPath) {
    res.statusCode = 404;
    res.end();
    return;
  }
  const upstream = request({ hostname: '127.0.0.1', port: apiPort, path: upstreamPath }, reply => {
    res.writeHead(reply.statusCode, reply.headers);
    reply.pipe(res);
  });
  upstream.on('error', () => { res.statusCode = 502; res.end(); });
  upstream.end();
});

const children = new Set();
function start(root, name) {
  const child = spawn(process.execPath, ['src/' + name + '.js'], {
    cwd: join(root, 'server'),
    env: { ...process.env, ...dbSettings, SEO_HTML_TEMPLATE: join(root, 'dist/index.html') },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  const exited = once(child, 'exit');
  const processHandle = { child, exited };
  children.add(processHandle);
  return processHandle;
}

async function stop(handle) {
  const { child, exited } = handle;
  const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
  try {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    return await exited;
  } finally {
    clearTimeout(timer);
    children.delete(handle);
  }
}
async function waitUntil(handle, probe) {
  for (let i = 0; i < 120; i++) {
    assert.equal(handle.child.exitCode, null, 'Archived process exited during startup');
    if (await probe().catch(() => false)) return;
    await delay(100);
  }
  assert.fail('Archived process did not become ready');
}
let pair = null;
async function switchTo(root) {
  if (pair) {
    const [workerExit] = await stop(pair.worker);
    assert.equal(workerExit, 0, 'Worker did not shut down and release its lease');
    await stop(pair.api);
  }
  const previous = await readFile(join(runtime, 'worker.json'), 'utf8').catch(() => '');
  const api = start(root, 'index');
  await waitUntil(api, async () => (await fetch(apiOrigin + '/api/health', { signal: AbortSignal.timeout(500) })).ok);
  const worker = start(root, 'worker');
  await waitUntil(worker, async () => {
    const state = await readFile(join(runtime, 'worker.json'), 'utf8');
    return state !== previous && JSON.parse(state).stopped === false;
  });
  pair = { api, worker };
  staticRoot = root;
}
async function healthy(origin, root) {
  const checks = await verifyLive(origin, root, { pairedSsr: true });
  assert.deepEqual(checks.filter(item => !item.ok), []);
  const health = await fetch(origin + '/api/health');
  assert.equal(health.headers.get('x-release-fixture'), root === baseline ? 'baseline' : null);
  await health.body.cancel();
  const response = await fetch(origin + '/api/posts?format=paged&page=1&pageSize=1');
  assert.equal(response.status, 200);
  assert.ok(Array.isArray((await response.json()).items));
}
function checkBytes(root) {
  execFileSync('sha256sum', ['--quiet', '--strict', '-c', 'SHA256SUMS'], { cwd: root, stdio: 'inherit' });
}

try {
  gateway.listen(0, '127.0.0.1');
  await once(gateway, 'listening');
  const origin = 'http://127.0.0.1:' + gateway.address().port;
  await switchTo(baseline);
  assert.equal((await fetch(origin + '/api/not-in-the-rehearsal')).status, 404);
  await healthy(origin, baseline);
  await switchTo(candidate);
  staticRoot = baseline;
  const mixed = await verifyLive(origin, candidate, { pairedSsr: true });
  assert.deepEqual(mixed.filter(item => !item.ok).map(item => item.label), ['静态入口版本']);
  await switchTo(baseline);
  await healthy(origin, baseline);
  checkBytes(baseline);
  await switchTo(candidate);
  await healthy(origin, candidate);
  checkBytes(candidate);
  await switchTo(baseline);
  await healthy(origin, baseline);
  checkBytes(baseline);
  console.log('Linux archive activation, real Express/MySQL/SSR, worker lease, mixed-release fault and two complete snapshot restores passed.');
} finally {
  await Promise.all([...children].map(stop));
  gateway.closeAllConnections();
  await new Promise(resolveClose => gateway.close(resolveClose));
}
