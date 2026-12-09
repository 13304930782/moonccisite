const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const ts = require('typescript');
const { fixture } = require('./helpers/i18n.cjs');

function render(page, { locale, identifier, raw, label }) {
  const module = { exports: {} };
  const compiled = ts.transpileModule(fs.readFileSync('src/app/pages/' + page + '.tsx', 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const requests = [];
  const load = name => {
    if (name === 'react-router-dom') return { useParams: () => ({ [identifier]: raw }) };
    if (name.endsWith('/LocaleContext')) return { useLocale: () => ({ contentLocale: locale }) };
    if (name.endsWith('/ContentUI')) return {
      SitePage: 'main',
      PageHeading: ({ title }) => React.createElement('h1', null, title),
      ResourceState: ({ children }) => children,
      useResource: (path, enabled = true) => {
        requests.push({ path, enabled });
        return { data: enabled ? [{ [identifier]: raw, display_name: label, count: 1 }] : null };
      },
    };
    if (name.endsWith('/PostResults')) return { PostResults: ({ path }) => React.createElement('div', { 'data-path': path }) };
    if (name.endsWith('/LocaleLink')) return {
      Link: ({ to, children }) => React.createElement('a', { href: '/en' + to }, children),
    };
    if (name.endsWith('.css')) return {};
    return fixture(name) || require(name);
  };
  new Function('require', 'module', 'exports', compiled)(load, module, module.exports);
  return { html: renderToStaticMarkup(React.createElement(module.exports.default)), requests };
}

for (const [list, detail, identifier, route, endpoint] of [
  ['CategoriesPage', 'CategoryPage', 'category', '/category/', 'categories'],
  ['TagsPage', 'TagPage', 'tag', '/tag/', 'tags'],
]) {
  test(list + ' and ' + detail + ' use the translated label while keeping the original route and filter', () => {
    const config = { locale: 'en', identifier, raw: '开发', label: 'Development' };
    const raw = encodeURIComponent(config.raw);
    const index = render(list, config);
    assert.ok(index.html.includes('<h3>Development ↗</h3>'));
    assert.ok(index.html.includes('href="/en' + route + raw + '"'));

    const target = render(detail, config);
    assert.ok(target.html.includes('<h1>Development</h1>'));
    assert.ok(target.html.includes('data-path="/posts?' + identifier + '=' + raw + '"'));
    assert.deepEqual(target.requests, [{ path: '/posts/meta/' + endpoint, enabled: true }]);

    const fallback = render(detail, { ...config, label: '' });
    assert.ok(fallback.html.includes('<h1>开发</h1>'));
    const chinese = render(detail, { ...config, locale: 'zh-CN' });
    assert.ok(chinese.html.includes('<h1>开发</h1>'));
    assert.deepEqual(chinese.requests, [{ path: '/posts/meta/' + endpoint, enabled: false }]);
  });
}
