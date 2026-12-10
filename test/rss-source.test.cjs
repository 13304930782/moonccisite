const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const React = require('react');
const { act, create } = require('react-test-renderer');
const ts = require('typescript');
const { JSDOM } = require('jsdom');
const { fixture } = require('./helpers/i18n.cjs');

const compiled = ts.transpileModule(fs.readFileSync('src/app/pages/RssPage.tsx', 'utf8'), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function loadPage(contentLocale) {
  const compiledModule = { exports: {} };
  const load = name => {
    if (name.endsWith('/LocaleContext')) return { useLocale: () => ({ contentLocale }) };
    if (name.endsWith('/ContentUI')) return { PageHeading: 'header', SitePage: 'main' };
    if (name.endsWith('/feedback')) return { notify: {} };
    if (name.endsWith('.css')) return {};
    return fixture(name) || require(name);
  };
  new Function('require', 'module', 'exports', compiled)(load, compiledModule, compiledModule.exports);
  return compiledModule.exports.default;
}

test('RSS preview and displayed canonical address refer to the selected feed language', async () => {
  const { window } = new JSDOM();
  const previous = { window: global.window, DOMParser: global.DOMParser, fetch: global.fetch };
  global.window = { scrollTo() {} };
  global.DOMParser = window.DOMParser;
  const requests = [];
  global.fetch = async path => {
    requests.push(path);
    return {
      ok: true,
      text: async () => '<rss xmlns:atom="http://www.w3.org/2005/Atom"><channel>' +
        '<atom:link rel="self" href="https://blog.example.test' + path + '" /></channel></rss>',
    };
  };
  let root;
  try {
    for (const [contentLocale, feedPath] of [['zh-CN', '/api/feed.xml'], ['en', '/api/feed.xml?locale=en']]) {
      const Page = loadPage(contentLocale);
      await act(async () => { root = create(React.createElement(Page)); });
      assert.equal(requests.at(-1), feedPath);
      assert.equal(root.root.findByType('input').props.value, 'https://blog.example.test' + feedPath);
      assert.ok(root.root.findAllByType('a').some(link => link.props.href === feedPath));
      await act(async () => root.unmount());
      root = undefined;
    }
  } finally {
    await act(async () => root?.unmount());
    Object.assign(global, previous);
    window.close();
  }
});
