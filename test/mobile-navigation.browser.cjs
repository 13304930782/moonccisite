// Run after npm run build. Local fixtures only. Set BROWSER=webkit for Playwright WebKit.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium, webkit } = require('playwright');

const scenarios = [
  [393, 852, 'zh-CN', 'dark', 'admin', '管理员'],
  [390, 844, 'zh-CN', 'light', 'owner', '站长'],
  [375, 667, 'en-US', 'dark', 'user', 'Member'],
  [430, 932, 'en-US', 'light', 'editor', 'Editor'],
  [320, 568, 'zh-CN', 'dark', 'teacher', '教师'],
  [844, 390, 'en-US', 'light', null],
  [360, 740, 'zh-CN', 'light', null],
];

async function check(browser, [width, height, locale, theme, role, label]) {
  const en = locale === 'en-US';
  const prefix = en ? '/en' : '';
  const user = role && { id: 42, username: width === 320 ? 'long-name-'.repeat(5) : 'mooncci', role };
  const reduced = width === 320;
  const publishing = !reduced;
  const page = await browser.newPage({
    viewport: { width, height }, locale, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
    reducedMotion: reduced ? 'reduce' : 'no-preference',
  });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on('pageerror', e => { console.error(width, e.message); errors.push(e.message); });
  await page.addInitScript(value => {
    if (window === window.top && location.hostname === 'local.test') localStorage.setItem('mooncci-theme', value);
  }, theme);
  let loggedOut = false;
  let profileRequests = 0;
  const avatar = '/api/uploads/avatars/account.png';
  const image = process.env.PREVIEW_AVATAR
    ? { path: process.env.PREVIEW_AVATAR, contentType: 'image/png' }
    : { path: 'dist/favicon.ico', contentType: 'image/x-icon' };
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'local.test') return route.abort();
    const p = url.pathname;
    if (p.startsWith('/api/image-variants/') || p === '/api/uploads/logo.png') return route.fulfill(image);
    if (p === avatar) return width === 320 ? route.abort() : route.fulfill(image);
    if (p === '/api/account') {
      profileRequests++;
      return route.fulfill({ json: { user: { ...user, avatar_url: width === 375 ? '' : avatar } } });
    }
    if (p === '/api/auth/logout') loggedOut = true;
    if (p.startsWith('/api/')) {
      const data = {
        '/api/auth/session': { user: loggedOut ? null : user },
        '/api/publishing/config': { enabled: publishing },
        '/api/settings/site': { brand: { logo_url: '/api/uploads/logo.png' }, hero: {}, footer: {} },
        '/api/posts': { items: [], total: 0, page: 1, pageSize: 12 },
        '/api/posts/meta/categories': [], '/api/posts/meta/tags': [],
      };
      return route.fulfill({ json: data[p] || {} });
    }
    const file = path.join('dist', p);
    return route.fulfill({ path: fs.existsSync(file) && fs.statSync(file).isFile() ? file : 'dist/index.html' });
  });
  await page.goto('https://local.test' + prefix + '/articles');
  const menu = page.locator('.mobile-menu-button');
  const panel = page.locator('.m-panel');
  await menu.waitFor();
  if (user) await page.locator('.header-account summary').waitFor({ state: 'attached' });
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => {
    document.body.style.minHeight = '2000px';
    window.scrollTo(0, 80);
  });
  await page.waitForFunction(() => window.scrollY === 80);
  assert.equal(profileRequests, 0);
  await page.touchscreen.tap(width - 30, 32);
  await panel.waitFor();
  assert.equal(await page.evaluate(() => scrollY), 80);
  assert.equal(await panel.locator('.m-content').evaluate(el => getComputedStyle(el).animationName),
    reduced ? 'none' : 'menu-content-in');
  const frames = await panel.evaluate(async el => {
    const samples = [];
    for (let i = 0; i < 14; i++) {
      await new Promise(requestAnimationFrame);
      const box = el.getBoundingClientRect();
      samples.push([box.top, box.bottom, getComputedStyle(el).backgroundColor, getComputedStyle(el).opacity]);
    }
    return samples;
  });
  assert.equal(new Set(frames.map(frame => JSON.stringify(frame))).size, 1);
  assert.deepEqual(frames[0], [64, height, theme === 'dark' ? 'rgb(32, 32, 32)' : 'rgb(255, 255, 255)', '1']);
  assert.equal(await panel.evaluate(el => el.scrollWidth === el.clientWidth), true);
  assert.equal(await panel.locator('h2').first().textContent(), en ? 'Navigation' : '导航');
  const expected = [prefix + '/articles', prefix + '/updates', prefix + '/projects', '/electricity', 'https://cuegroveapp.com'];
  if (user) {
    assert.equal(profileRequests, 1);
    const portrait = panel.locator('.m-account-heading img');
    const source = width === 375 || width === 320 ? '/api/uploads/logo.png' : avatar;
    await page.waitForFunction(src => {
      const img = document.querySelector('.m-account-heading img');
      return img?.getAttribute('src') === src && img.naturalWidth > 0;
    }, source);
    assert.equal(await portrait.evaluate(img => getComputedStyle(img).borderRadius), '50%');
    const name = await panel.locator('bdi').boundingBox();
    const photo = await portrait.boundingBox();
    assert.ok(name.x > photo.x + photo.width);
    assert.ok((await panel.locator('small').boundingBox()).y > name.y);
    assert.equal(await panel.locator('bdi').textContent(), user.username);
    assert.equal(await panel.locator('small').textContent(), label);
    expected.push(['admin', 'owner', 'editor'].includes(role) ? '/admin' : '/admin/editor-apply', '/account/settings');
    if (publishing) expected.push('/account/submissions');
  } else {
    assert.equal(profileRequests, 0);
    expected.push('/login');
  }
  assert.deepEqual(await panel.locator('a').evaluateAll(links => links.map(a => a.getAttribute('href'))), expected);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, width + '.png') });
  if (browser.browserType() === chromium && width === 393) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, bottom: 34 } });
    assert.equal((await panel.boundingBox()).y, 111);
    assert.equal((await panel.boundingBox()).height, height - 111);
    assert.equal(await panel.locator('.m-content').evaluate(el => getComputedStyle(el).paddingBottom), '34px');
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: {} });
    await cdp.detach();
  }
  await page.setViewportSize({ width, height: 360 });
  assert.equal(await page.evaluate(() => scrollY), 80);
  await page.mouse.move(140, 260);
  await page.mouse.wheel(0, 950);
  await page.waitForFunction(() => document.querySelector('.m-panel').scrollTop > 0);
  assert.equal(await page.evaluate(() => scrollY), 80);
  assert.equal((await menu.boundingBox()).y, 10);
  assert.equal((await panel.boundingBox()).height, 296);
  await page.setViewportSize({ width, height });
  await panel.locator('.language-trigger').tap();
  await page.locator('.language-menu').waitFor();
  assert.equal(await page.locator('[role=menuitemradio]').count(), 3);
  await page.keyboard.press('Escape');
  await page.locator('.language-menu').waitFor({ state: 'hidden' });
  await panel.waitFor();
  assert.equal(await page.evaluate(() => scrollY), 80);
  await page.touchscreen.tap(width - 74, 32);
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('dark')), theme === 'light');
  await page.touchscreen.tap(width - 30, 32);
  await panel.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => scrollY), 80);
  await page.touchscreen.tap(width - 30, 32);
  await panel.waitFor();
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  await page.touchscreen.tap(width - 30, 32);
  await page.locator('.header-actions > button').first().tap();
  await page.locator('#header-query').waitFor();
  await page.touchscreen.tap(width - 30, 32);
  if (user) {
    await panel.locator('.m-signout button').tap();
    await panel.locator('.m-login').waitFor();
    assert.ok(loggedOut);
  }
  await panel.locator('a').nth(1).tap();
  await page.waitForURL('**' + prefix + '/updates');
  await panel.waitFor({ state: 'detached' });
  if (width === 393 || width === 430) {
    await menu.tap();
    await panel.locator('.language-trigger').tap();
    await page.locator('[role=menuitemradio]').nth(en ? 0 : 1).tap();
    await page.waitForURL(url => url.pathname === (en ? '/updates' : '/en/updates'));
    await page.waitForLoadState('networkidle');
    if (!(await panel.isVisible())) await menu.tap();
    await panel.getByRole('heading', { name: en ? '导航' : 'Navigation', exact: true }).waitFor();
    await page.locator('.site-header .site-brand').tap();
    await panel.waitFor({ state: 'detached' });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('.desktop-nav').waitFor();
  assert.equal(await menu.isVisible(), false);
  assert.deepEqual(errors, []);
  console.log('PASS', width, height, locale, theme, role);
  await page.close();
}

(async () => {
  const browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch({ executablePath: process.env.BROWSER_PATH });
  try {
    const results = await Promise.allSettled(scenarios.map(scenario => check(browser, scenario)));
    results.forEach((result, i) => {
      if (result.status === 'rejected') {
        console.error(scenarios[i][0], result.reason);
        process.exitCode = 1;
      }
    });
  } finally { await browser.close(); }
})();
