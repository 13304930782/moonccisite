const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');

test('engagement mutations acknowledge only committed writes', async (t) => {
  process.env.ENGAGEMENT_ENABLED = 'true';
  process.env.ACCOUNT_OPERATIONS_ENABLED = 'false';
  process.env.JWT_SECRET = 'engagement-transaction-test-fixture';
  const db = require('../src/db');
  const user = { id: 1, email: 'reader@example.test', status: 'active' };
  let failCommit = true;
  let commits = 0;
  let rollbacks = 0;
  let releases = 0;
  t.mock.method(db, 'query', async () => [[user]]);
  t.mock.method(db, 'getConnection', async () => ({
    async beginTransaction() {},
    async query(sql) {
      if (sql.startsWith('SELECT * FROM engagement_preferences')) {
        return [[{ history_enabled: 1, history_epoch: 2, comment_email: 0, reply_email: 0 }]];
      }
      if (sql.startsWith('SELECT id FROM posts')) return [[{ id: 2 }]];
      if (sql.startsWith('SELECT revision')) return [[]];
      return [{ affectedRows: 1 }];
    },
    async commit() {
      commits++;
      if (failCommit) throw new Error('simulated commit failure');
    },
    async rollback() { rollbacks++; },
    release() { releases++; },
  }));

  const app = express();
  app.use(express.json());
  app.use('/engagement', require('../src/routes/engagement'));
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await db.end();
  });

  const headers = {
    'Content-Type': 'application/json',
    Cookie: `mooncci_token=${jwt.sign({ id: user.id }, process.env.JWT_SECRET)}`,
  };
  const mutations = [
    ['PUT', '/preferences', { history_enabled: true }, { ok: true }],
    ['PUT', '/history/2', { progress: 0.5, revision: 0, epoch: 2 }, { revision: 1 }],
    ['DELETE', '/history/2', undefined, { ok: true }],
  ];
  for (const [method, path, input, output] of mutations) {
    const request = () => fetch(`http://127.0.0.1:${server.address().port}/engagement${path}`, {
      method, headers, body: JSON.stringify(input), signal: AbortSignal.timeout(5000),
    });
    failCommit = true;
    const failed = await request();
    assert.equal(failed.status, 500);
    assert.deepEqual(await failed.json(), { message: '操作失败，请稍后重试。' });

    failCommit = false;
    const succeeded = await request();
    assert.equal(succeeded.status, 200);
    assert.deepEqual(await succeeded.json(), output);
  }
  assert.equal(commits, 6);
  assert.equal(rollbacks, 3);
  assert.equal(releases, 6);
});
