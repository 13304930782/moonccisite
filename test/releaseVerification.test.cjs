const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { mkdtemp, mkdir, writeFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

test('live verification detects HTML API fallback, stale cache, broken assets and missing cache protection using GET only', async t => {
  const { verifyLive } = await import('../scripts/verify-live.mjs');
  const root = await mkdtemp(join(tmpdir(), 'mooncci-live-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'dist/assets'), { recursive: true });
  const indexHtml = '<html><script type="module" src="/assets/app.js"></script></html>';
  await writeFile(join(root, 'dist/index.html'), indexHtml);
  await writeFile(join(root, 'dist/assets/app.js'), 'export default 1;');
  await writeFile(join(root, 'dist/assets/shared.js'), 'export default 2;');
  await writeFile(join(root, 'dist/assets/app.css'), 'body{}');
  await writeFile(join(root, 'dist/asset-manifest.json'), JSON.stringify({
    'index.html': { isEntry: true, file: 'assets/app.js', css: ['assets/app.css'], imports: ['shared'] },
    shared: { file: 'assets/shared.js' },
  }));
  let mode = 'ok';
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push({ method: req.method, cookie: req.headers.cookie, auth: req.headers.authorization });
    const path = new URL(req.url, 'http://localhost').pathname;
    res.setHeader('Cache-Control', mode === 'cache' ? 'public, max-age=600' : 'private, no-store');
    if (mode === 'timeout' && path === '/') return;
    if (path.startsWith('/api') && mode !== 'html') {
      res.setHeader('Content-Type', 'application/json');
      res.statusCode = path === '/api/health' ? 200 : 401;
      res.end(path === '/api/health' ? '{"ok":true}' : '{"message":"Unauthorized"}');
    } else if (path.endsWith('.js') && mode !== 'asset') {
      res.setHeader('Content-Type', 'text/javascript');
      res.end(path.includes('shared') ? 'export default 2;' : 'export default 1;');
    } else if (path.endsWith('.css')) {
      res.setHeader('Content-Type', 'text/css'); res.end('body{}');
    } else if (path === '/index.html') {
      res.setHeader('Content-Type', 'text/html');
      res.end(mode === 'stale' ? '<html>old release</html>' : indexHtml);
    } else {
      res.setHeader('Content-Type', 'text/html');
      res.end(mode === 'stale-home'
        ? '<html><script type="module" src="/assets/previous.js"></script></html>'
        : indexHtml.replace('</html>', '<article>Server-rendered content</article></html>'));
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const valid = await verifyLive(origin, root);
  assert.equal(valid.length, 8);
  assert.ok(valid.every(check => check.ok));
  for (mode of ['html', 'stale', 'stale-home', 'asset', 'cache', 'timeout']) {
    const result = await verifyLive(origin, root, { timeout: mode === 'timeout' ? 100 : 5000 });
    assert.ok(result.some(check => !check.ok), mode);
    assert.equal(result.length, 8, 'one failure must not suppress remaining diagnostics');
  }
  assert.ok(requests.every(req => req.method === 'GET' && !req.cookie && !req.auth));
  await assert.rejects(verifyLive(`${origin}/subpath`, root));
});

test('paired SSR verification rejects a static fallback, stale presentation and corrupted route files', async t => {
  const { verifyLive } = await import('../scripts/verify-live.mjs');
  const root = await mkdtemp(join(tmpdir(), 'mooncci-paired-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'dist/assets'), { recursive: true });
  await mkdir(join(root, 'server/runtime'), { recursive: true });
  const indexHtml = '<html><script type="module" src="/assets/app.js"></script></html>';
  const homeCss = 'body{color:blue}';
  const staticFiles = {
    '/index.html': indexHtml,
    '/assets/app.js': 'export default 1;',
    '/assets/articles.js': 'export default 2;',
    '/assets/articles.css': 'main{display:block}',
  };
  await Promise.all(Object.entries(staticFiles).map(([path, data]) => writeFile(join(root, 'dist' + path), data)));
  await writeFile(join(root, 'dist/asset-manifest.json'), JSON.stringify({ 'index.html': { isEntry: true, file: 'assets/app.js' } }));
  await writeFile(join(root, 'server/runtime/styles.json'), JSON.stringify({
    ArticlesPage: { js: ['/assets/app.js', '/assets/articles.js'], css: ['/assets/articles.css'] },
  }));
  await writeFile(join(root, 'server/runtime/home.css'), homeCss);
  let mode = 'ok';
  t.mock.method(globalThis, 'fetch', async target => {
    const { pathname } = new URL(target);
    const type = pathname.endsWith('.js') ? 'text/javascript' : pathname.endsWith('.css') ? 'text/css' : 'text/html';
    const response = text => new Response(text, { headers: { 'content-type': type } });
    if (pathname === '/api/health') return Response.json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
    if (pathname.startsWith('/api/')) return Response.json({}, { status: 401, headers: { 'cache-control': 'no-store' } });
    if (staticFiles[pathname]) {
      return response(mode === 'asset' && pathname === '/assets/articles.js' ? 'stale' : staticFiles[pathname]);
    }
    if (mode === 'spa') return response(indexHtml);
    const locale = pathname.startsWith('/en/') && mode !== 'locale' ? 'en' : 'zh-CN';
    const seed = JSON.stringify({ status: 200, url: pathname, locale, resources: {} });
    const presentation = pathname === '/'
      ? `<style id="mooncci-home-css">${mode === 'css' ? 'stale' : homeCss}</style>`
      : '<link rel="stylesheet" href="/assets/articles.css"><link rel="modulepreload" href="' +
        (mode === 'preload' ? '/assets/old.js' : '/assets/articles.js') + '">';
    return response(indexHtml.replace('</html>', presentation +
      '<script id="mooncci-document-data" type="application/json">' + seed + '</script></html>'));
  });
  const verify = () => verifyLive('https://local.invalid', root, { pairedSsr: true });
  assert.deepEqual((await verify()).filter(check => !check.ok), []);
  for (const [fault, label] of [
    ['spa', '配套 SSR /'],
    ['css', '配套 SSR /'],
    ['locale', '配套 SSR /en/articles'],
    ['preload', '配套 SSR /articles'],
    ['asset', '路由资源 assets/articles.js'],
  ]) {
    mode = fault;
    assert.ok((await verify()).some(check => check.label === label && !check.ok), fault);
  }
});
