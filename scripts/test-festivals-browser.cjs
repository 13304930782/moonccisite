const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium } = require('playwright');
const { catalog, defaults, validate, evaluate } = require('../server/src/lib/festivals');

(async () => {
  const { preview } = await import('vite');
  const server = await preview({ preview: { host: '127.0.0.1', port: 4997, strictPort: true }, logLevel: 'error' });
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
    let now = Date.parse('2026-11-02T12:00:00+08:00');
    let config = defaults(), failSave = false;
    const errors = [], writes = [], requests = [];
    async function makePage(role) {
      const context = await browser.newContext({locale:'zh-CN', viewport: { width: 1280, height: 1000 }, reducedMotion: 'reduce' });
      const page = await context.newPage();
      page.on('pageerror', error => errors.push(error.message));
      await page.route('https://status.mooncci.site/**', route => route.fulfill({ contentType: 'text/html', body: `<p style="margin:0;color:${new URL(route.request().url()).searchParams.get('theme') === 'dark' ? '#eee' : '#222'}">All services are online</p>` }));
      await page.route('**/api/**', async route => {
        const request = route.request(), path = new URL(request.url()).pathname;
        requests.push({ role, path, method: request.method() });
        let body = { items: [], total: 0 };
        if (path === '/api/auth/session' || path === '/api/account') {
          body = { user: { id: 1, username: 'Test admin', email: 'test@example.invalid', role, status: 'active', version: 1 } };
        } else if (path === '/api/settings/site') {
          body = { brand: {}, hero: {}, footer: {}, weather: { enabled: false } };
        } else if (path === '/api/now') {
          body = { content: '圣诞快乐！愿这个冬天有暖灯，也有好消息。', updated_at: '2026-12-20' };
        } else if (path.startsWith('/api/settings/festivals')) {
          if (path !== '/api/settings/festivals/active' && !['owner', 'admin'].includes(role)) {
            return route.fulfill({ status: 403, json: { message: '需要管理员权限' } });
          }
          if (path === '/api/settings/festivals/preview') {
            const input = request.postDataJSON(), at = Date.parse(input.at);
            const draft = input.config ? validate(input.config, now, false) : structuredClone(config);
            if (input.festivalId) {
              assert.ok(catalog.some(item => item.id === input.festivalId && item.implemented));
              draft.mode = 'manual';
              draft.manual = { id: input.festivalId, expiresAt: new Date(at + 86400000).toISOString() };
            }
            body = evaluate(draft, at);
          } else if (path === '/api/settings/festivals/active') {
            const { modules, ...state } = evaluate(config, now);
            body = state;
          } else {
            if (request.method() === 'PUT') {
              writes.push(request.postDataJSON());
              if (failSave) return route.fulfill({ status: 500, json: { message: '测试保存失败' } });
              config = validate(request.postDataJSON(), now);
            }
            body = { config, catalog, state: evaluate(config, now) };
          }
        } else if (path === '/api/publishing/config' || path === '/api/engagement/config') body = { enabled: true };
        else if (path === '/api/engagement/notifications/unread') body = { unread: 0 };
        else if (path === '/api/admin/stats') body = { posts: 0, users: 1, comments: 0, bannedWords: 0 };
        else if (path === '/api/posts' && new URL(request.url()).searchParams.get('format') === 'paged') body = { items: [], total: 0, page: 1, pageSize: 12 };
        else if (['/api/posts', '/api/categories', '/api/tags'].includes(path)) body = [];
        await route.fulfill({ json: body });
      });
      return page;
    }
    const page = await makePage('owner');
    const go = path => page.goto(`http://127.0.0.1:4997${path}`);
    const row = () => page.getByRole('button', { name: '编辑万圣节排期', exact: true });
    const save = () => page.getByRole('button', { name: '保存节日设置', exact: true });
    const noOverflow = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'horizontal overflow');
    const theme = async mode => {
      if (await page.evaluate(() => document.documentElement.dataset.moonTheme) !== mode) {
        await page.locator('button[aria-label="切换深色主题"]:visible,button[aria-label="切换浅色主题"]:visible,button[aria-label="切换外观"]:visible').first().click();
        await page.waitForFunction(value => document.documentElement.dataset.moonTheme === value, mode);
      }
    };
    const noTheme = async () => {
      await page.waitForFunction(() => !document.documentElement.classList.contains('halloween') && !document.querySelector('[data-halloween]'));
      assert.equal(await page.getByRole('complementary', { name: '节日预览' }).count(), 0);
    };
    await fs.mkdir('.cache/festivals-qa', { recursive: true });

    await go('/admin/festivals');
    await row().waitFor();
    assert.ok(await page.locator('.admin-sidebar').getByRole('link', { name: '节日动效', exact: true }).isVisible());
    assert.equal(await page.getByRole('radio', { name: '自动', exact: true }).getAttribute('aria-checked'), 'true');
    await page.getByRole('radio', { name: '全部关闭', exact: true }).click();
    await save().waitFor();
    await page.getByRole('button', { name: '放弃', exact: true }).click();
    assert.equal(await page.getByRole('radio', { name: '自动', exact: true }).getAttribute('aria-checked'), 'true');
    await row().click();
    assert.ok(await page.getByRole('dialog').getByRole('checkbox', { name: /其他页面轻装饰/ }).isDisabled());
    await page.getByRole('dialog').getByLabel('优先级（越大越优先）', { exact: true }).fill('123');
    await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
    failSave = true;
    await save().click();
    await page.getByRole('alert').filter({ hasText: '尚未确认操作结果' }).waitFor();
    await row().click();
    assert.equal(await page.getByRole('dialog').getByLabel('优先级（越大越优先）', { exact: true }).inputValue(), '123');
    await page.getByRole('button', { name: '关闭编辑排期', exact: true }).click();
    failSave = false;
    await save().click();
    await page.getByText('已保存', { exact: true }).waitFor();
    assert.equal(config.modules.halloween.priority, 123);
    assert.equal(writes.length, 2);
    await page.reload();
    await row().click();
    assert.equal(await page.getByRole('dialog').getByLabel('优先级（越大越优先）', { exact: true }).inputValue(), '123');
    await page.getByRole('button', { name: '关闭编辑排期', exact: true }).click();

    for (const width of [375, 768, 1024, 1280]) for (const mode of ['light', 'dark']) {
      await page.setViewportSize({ width, height: 1000 });
      await theme(mode);
      await page.locator('.admin-main').evaluate(element => { element.scrollTop = 0; });
      await noOverflow();
      await page.screenshot({ path: `.cache/festivals-qa/admin-${width}-${mode}.png`, fullPage: true });
    }

    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.getByLabel('模拟时间（上海）', { exact: true }).fill('2026-10-31T12:00');
    await page.getByRole('button', { name: '打开预览', exact: true }).click();
    await page.getByRole('complementary', { name: '节日预览' }).waitFor();
    await page.locator('.hw-scene').waitFor().catch(async error => {
      await page.screenshot({ path: '.cache/festivals-qa/preview-failure.png', fullPage: true });
      console.error(await page.evaluate(() => ({ htmlClass: document.documentElement.className, theme: [...document.querySelectorAll('[data-halloween]')].map(e => e.outerHTML.slice(0, 250)), session: sessionStorage.getItem('mooncci-festival-preview') })), requests.filter(item => item.path.includes('festivals')).slice(-5), errors);
      throw error;
    });
    assert.equal(writes.length, 2, 'preview must not persist configuration');
    assert.ok(await page.evaluate(() => document.documentElement.classList.contains('halloween')));
    await page.getByRole('button', { name: '关闭节日装饰', exact: true }).click();
    await page.locator('.hw-scene').waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => localStorage.getItem('mooncci-halloween')), 'off');
    await page.reload();
    await page.getByRole('button', { name: '开启节日装饰', exact: true }).waitFor();
    assert.equal(await page.locator('.hw-scene').count(), 0);
    await page.getByRole('button', { name: '开启节日装饰', exact: true }).click();
    await page.locator('.hw-scene').waitFor();

    for (const width of [375, 768, 1024, 1280]) for (const mode of ['light', 'dark']) {
      await page.setViewportSize({ width, height: 1000 });
      await theme(mode);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await noOverflow();
      const together = await page.locator('.now-panel .markdown-body p').first().evaluate(p => {
        const range = document.createRange();
        range.setStart(p.firstChild, p.textContent.length - 3);
        range.setEnd(p.firstChild, p.textContent.length);
        return range.getClientRects().length === 1;
      });
      assert.ok(together, '消息。 should stay on the same line');
      const controls = await page.locator('.festival-controls').boundingBox();
      const status = await page.locator('.footer-status').boundingBox();
      assert.ok(controls && status && (controls.y + controls.height <= status.y || status.y + status.height <= controls.y), 'festival controls overlap service status');
      await page.screenshot({ path: `.cache/festivals-qa/home-footer-${width}-${mode}.png` });
    }
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.getByRole('navigation', { name: '主导航', exact: true }).getByRole('link', { name: '文章', exact: true }).click();
    await page.waitForURL('**/articles');
    await noTheme();
    await page.locator('.site-header .site-brand').click();
    await page.locator('.hw-scene').waitFor();
    await page.locator('.header-account summary').click();
    await page.getByRole('link', { name: '控制台', exact: true }).click();
    await page.waitForURL('**/admin');
    await noTheme();

    await go('/admin/festivals');
    await page.getByRole('button', { name: '编辑圣诞节排期', exact: true }).click();
    const drawer = page.getByRole('dialog');
    for (const name of ['站标圣诞帽与彩灯', '首页雪景小屋', '雪宝桌宠', '其他公开页面装饰']) {
      assert.ok(await drawer.getByRole('checkbox', { name }).isChecked());
    }
    await drawer.getByRole('checkbox', { name: '雪宝桌宠' }).uncheck();
    await drawer.getByRole('button', { name: '保存', exact: true }).click();
    await save().click();
    await page.getByText('已保存', { exact: true }).waitFor();
    assert.equal(config.modules.christmas.options.hat, false);
    await page.getByRole('combobox', { name: '预览主题' }).click();
    await page.getByRole('option', { name: '圣诞节', exact: true }).click();
    await page.getByRole('button', { name: '打开预览', exact: true }).click();
    await page.locator('.christmas-home').waitFor({ state: 'attached' });
    assert.equal(await page.locator('.christmas-logo').count(), 1);
    assert.equal(await page.locator('.olaf').count(), 0);
    const lights = page.getByRole('button', { name: '点击彩灯下雪' });
    await lights.click();
    const snow = page.locator('.christmas-snow');
    await snow.waitFor();
    assert.equal(await snow.evaluate(el => getComputedStyle(el).pointerEvents), 'none');
    assert.equal(await snow.evaluate(el => getComputedStyle(el, '::before').animationName), 'none');
    await lights.press('Enter');
    await snow.waitFor({ state: 'detached' });
    await lights.press('Space');
    const golem = page.getByRole('button', { name: '摘戴南瓜头' });
    await golem.click();
    assert.equal(await golem.getAttribute('aria-pressed'), 'true');
    assert.equal(writes.length, 3);
    await go('/articles');
    await page.locator('.site-header .site-brand').waitFor();
    assert.equal(await page.locator('.winter-ball, .snow-golem, .christmas-snow').count(), 0);
    await noTheme();
    assert.equal(await page.locator('.christmas-logo').count(), 0);

    // Return to the same tab's private preview with motion and the companion enabled.
    config.modules.christmas.options.hat = true;
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await go('/');
    const olaf = page.locator('.olaf');
    await olaf.waitFor({ timeout: 6000 });
    for (let i = 0; i < 3; i++) await lights.click();
    const helper = page.locator('.winter-ball.splat > b');
    await helper.waitFor({ state: 'attached', timeout: 19000 });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.olaf')).opacity === '0');
    assert.equal(await helper.evaluate(el => getComputedStyle(el.parentElement, '::before').animationName), 'wipe-glass');
    await helper.waitFor({ state: 'detached', timeout: 7500 });
    assert.equal(await olaf.evaluate(el => getComputedStyle(el).opacity), '1');
    assert.equal(writes.length, 3);

    const admin = await makePage('admin');
    await admin.goto('http://127.0.0.1:4997/admin/festivals');
    await admin.getByRole('button', { name: '编辑万圣节排期', exact: true }).waitFor();
    assert.ok(await admin.locator('.admin-sidebar').getByRole('link', { name: '节日动效', exact: true }).isVisible());
    const editor = await makePage('editor');
    await editor.goto('http://127.0.0.1:4997/admin');
    await editor.locator('.admin-sidebar').waitFor();
    assert.equal(await editor.getByRole('link', { name: '节日动效', exact: true }).count(), 0);
    await editor.goto('http://127.0.0.1:4997/admin/festivals');
    await editor.getByRole('heading', { name: '当前账号无法访问此页面', exact: true }).waitFor();
    assert.equal(requests.filter(item => item.role === 'editor' && item.path.startsWith('/api/settings/festivals')).length, 0);
    assert.equal(requests.filter(item => item.role === 'admin' && /festivals\/(active|preview)$/.test(item.path) && item.method === 'GET').length, 0);
    now = Date.parse('2026-12-20T12:00:00+08:00');
    config = defaults();
    for (const width of [1280, 390]) {
      const slow = await makePage('user');
      await slow.setViewportSize({width, height:900});
      let unblock;
      const gate = new Promise(resolve => { unblock = resolve; });
      await slow.route('**/Decorations-*.css', async route => { await gate; await route.continue(); });
      await slow.goto('http://127.0.0.1:4997/', {waitUntil:'domcontentloaded'});
      await slow.locator('.now-panel .markdown-body').waitFor();
      const positions = () => slow.evaluate(async () => {
        await document.fonts.ready;
        return ['.home-main h1', '.home-updates h2'].map(s => document.querySelector(s).getBoundingClientRect().top);
      });
      const before = await positions();
      await slow.waitForTimeout(650);
      assert.equal(await slow.locator('.weather-companion-mount:visible').count(), 0);
      unblock();
      await slow.locator('.olaf').waitFor({timeout:6000});
      assert.deepEqual(await positions(), before);
      await slow.close();
    }
    const failed = await makePage('user');
    await failed.route('**/api/settings/festivals/active', route => route.abort());
    await failed.goto('http://127.0.0.1:4997/');
    await failed.locator('.weather-companion-mount').waitFor({timeout:4000});
    await failed.close();
    const fast = await makePage('user');
    await fast.emulateMedia({reducedMotion:'no-preference'});
    const loaded = [];
    fast.on('request', r => loaded.push(new URL(r.url()).pathname));
    let releaseCatalog;
    const hold = new Promise(resolve => { releaseCatalog = resolve; });
    await fast.route('**/zh-compact-*.json', async route => { await hold; await route.continue(); });
    await fast.route('**/olaf-nose-*.webp', route => route.abort());
    const early = fast.waitForRequest('**/olaf-idle-*.webp', {timeout:6000});
    await fast.goto('http://127.0.0.1:4997/',{waitUntil:'commit'});
    try { await early; } finally { releaseCatalog(); }
    await fast.locator('.olaf.poses-ready').waitFor({timeout:6000});
    await fast.waitForFunction(() => getComputedStyle(document.querySelector('.olaf')).backgroundImage.includes('olaf-dance-'),null,{timeout:8000});
    assert.equal(loaded.filter(path => path.endsWith('/festivals/active')).length,1);
    assert.ok(!loaded.some(path => /olaf-(display|shake|throw)-/.test(path)));
    const original = await fast.locator('.olaf').elementHandle();
    await fast.getByRole('navigation', { name: '主导航', exact: true }).getByRole('link', { name: '文章', exact: true }).click();
    await fast.locator('.winter-margins').waitFor({state:'attached'});
    assert.equal(await fast.locator('.christmas-home').count(), 0);
    assert.ok(await original.evaluate(node => node.isConnected));
    await fast.locator('.site-header .site-brand').click();
    await fast.locator('.christmas-home').waitFor({state:'attached'});
    assert.equal(await fast.locator('.winter-margins').count(), 0);
    assert.ok(await original.evaluate(node => node.isConnected));
    assert.equal(loaded.filter(path => path.endsWith('/festivals/active')).length,1);
    await fast.close();
    const visitor = await makePage('user');
    await visitor.goto('http://127.0.0.1:4997/');
    const card = visitor.getByRole('dialog', { name: '祝你圣诞快乐！' });
    await visitor.locator('.christmas-lights').waitFor();
    assert.equal(await card.count(), 0);
    await visitor.locator('.header-account summary').click();
    assert.equal(await card.count(), 0);
    await visitor.locator('.header-account summary').click();
    await visitor.locator('.home-main h1').click();
    await card.waitFor({timeout:8000});
    assert.match(await card.innerText(), /12月1日至12月26日/);
    await card.getByText('收下祝福').click();
    await visitor.reload();
    await visitor.locator('.christmas-lights').waitFor();
    assert.equal(await card.count(), 0);
    await visitor.locator('.home-main h1').click();
    assert.equal(await card.count(), 0);
    assert.equal(await visitor.locator('.festival-controls').count(), 0);
    await visitor.locator('.header-account summary').click();
    const menu = visitor.locator('.header-account .nav-popover');
    await menu.waitFor();
    assert.ok(await menu.evaluate(el => {
      const box = el.getBoundingClientRect();
      const y = document.querySelector('.christmas-lights').getBoundingClientRect().top + 18;
      return el.contains(document.elementFromPoint(box.x + 20, y));
    }));
    await visitor.locator('.header-account summary').click();
    await visitor.setViewportSize({width: 375, height: 720});
    await visitor.locator('.christmas-link').click();
    await card.getByText('关闭圣诞庆祝').click();
    await visitor.goto('http://127.0.0.1:4997/articles');
    await visitor.getByText('开启圣诞庆祝').waitFor();
    assert.equal(await visitor.locator('.christmas-lights').count(), 0);
    await visitor.getByText('开启圣诞庆祝').click();
    await visitor.locator('.christmas-lights').waitFor();
    await visitor.locator('.winter-charm').waitFor();
    assert.equal(await visitor.locator('.winter-margins svg:visible').count(), 0);
    await visitor.setViewportSize({width:1440,height:900});
    for (const [path, ornaments] of [['updates',['cocoa','scarf']],['projects',['gift','train']]]) {
      await visitor.goto('http://127.0.0.1:4997/'+path);
      await visitor.locator('.winter-margins svg').first().waitFor();
      await visitor.waitForFunction(() => [...document.querySelectorAll('.winter-margins svg > use:last-child')].every(el => el.getBBox().width > 0));
      assert.deepEqual(await visitor.locator('.winter-margins svg > use:last-child').evaluateAll(nodes => nodes.map(el => el.href.baseVal.split('#')[1])), ornaments);
      const offset = await visitor.locator('.christmas-link').evaluate(button => {
        const top = el => { const r = new Range(); r.selectNodeContents(el); return r.getBoundingClientRect().top; };
        return top(button) - top(button.closest('nav').querySelector('a'));
      });
      assert.ok(Math.abs(offset) < 1, 'Christmas footer text must align with neighboring links');
    }
    assert.deepEqual(errors, []);
    console.log('PASS: owner/admin entry, editor denial, edit/discard/save/reload, failed save retention, private home preview, off preference, navigation cleanup, footer separation and 4 widths in light/dark.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.httpServer.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
