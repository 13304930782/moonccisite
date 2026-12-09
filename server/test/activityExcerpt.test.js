const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { test } = require('node:test');

test('activity feed removes GitHub release images before clipping the excerpt', async () => {
  const file = require.resolve('../src/repositories/activityRepository');
  const localRequire = createRequire(file);
  const release = {
    type: 'release', title: 'PromptDock', path: '/projects/promptdock?release=38#release-38',
    excerpt: `Preview\n\n<img width="2160"\n alt="A > B" src="https://example.invalid/${'x'.repeat(500)}" />\n\nChanges`,
  };
  const db = { query: async sql => sql.startsWith('SELECT COUNT') ? [[{ total: 1 }]] : [[release]] };
  const module = { exports: {} };
  new Function('require', 'module', 'exports', readFileSync(file, 'utf8'))(
    name => name === '../platformDb' ? db : localRequire(name), module, module.exports,
  );

  const { items: [item] } = await module.exports.activity({ scope: 'home' });
  assert.match(item.excerpt, /^Preview\s+Changes$/);
  assert.equal(item.path, release.path);
});
