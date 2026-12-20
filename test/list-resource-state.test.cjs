const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const React = require('react');
const { act, create } = require('react-test-renderer');
const ts = require('typescript');
const { fixture } = require('./helpers/i18n.cjs');

test('only reuse previous public rows during a pending list transition in the same locale and generation', () => {
  let locale = 'zh-CN', generation = 0;
  const compiled = ts.transpileModule(fs.readFileSync('src/app/components/ListResourceState.tsx', 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function('require', 'exports', compiled)(name => {
    if (name.endsWith('/LocaleContext')) return { useLocale: () => ({ contentLocale: locale }) };
    if (name.endsWith('/publicSnapshots')) return { snapshotGeneration: () => generation };
    if (name.endsWith('/ContentUI')) return {
      ResourceState: ({ resource, children, loadingContent }) => resource.error || (resource.data ? children : loadingContent),
    };
    return fixture(name) || require(name);
  }, exports);

  let tree;
  const placeholder = {};
  function show(data = null, error = '') {
    const node = React.createElement(exports.ListResourceState, {
      resource: { data, error, loading: !data && !error }, loadingContent: 'skeleton',
    }, data?.items[0] || 'empty');
    act(() => {
      if (tree) tree.update(node);
      else tree = create(node, { createNodeMock: () => placeholder });
    });
    return tree.toJSON();
  }
  assert.equal(show(), 'skeleton');
  assert.equal(show({items:['first']}), 'first');
  assert.deepEqual(show()[0].children, ['first']);
  assert.equal(placeholder.inert, true);
  assert.equal(show({items:['second']}), 'second');
  locale = 'en';
  assert.equal(show(), 'skeleton');
  show({items:['third']});
  generation++;
  assert.equal(show(), 'skeleton');
  show({items:['fourth']});
  assert.equal(show(null, 'forbidden'), 'forbidden');
  assert.equal(show(), 'skeleton');
  show({items:[]});
  assert.equal(show(), 'skeleton');
  act(() => tree.unmount());
});
