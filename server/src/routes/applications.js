const db = require('../db');
const rateLimit = require('express-rate-limit');
const { authRequired, isEditorLike } = require('../middleware/auth');

const router = require('../lib/asyncRouter')();

router.use(authRequired);

router.get('/me', async (req, res) => {
  const [rows] = await db.query(
    `
    SELECT *
    FROM editor_applications
    WHERE user_id = ?
    ORDER BY created_at DESC, id DESC
    LIMIT 1
    `,
    [req.user.id]
  );

  res.json(rows[0] || null);
});

router.post('/', rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 6,
  keyGenerator: req => String(req.user.id),
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: '请求过于频繁，请稍后再试。' },
}), async (req, res) => {
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (!reason) return res.status(400).json({ message: '请填写申请理由' });
  if (Buffer.byteLength(reason, 'utf8') > 65535) {
    return res.status(400).json({ message: '申请理由过长，请缩短后重试。' });
  }

  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    // Serialize applications from the same user without changing existing records.
    const [[user]] = await connection.query('SELECT role, status FROM users WHERE id=? FOR UPDATE', [req.user.id]);
    if (!user || user.status !== 'active') {
      await connection.rollback();
      return res.status(403).json({ message: '无权限。' });
    }
    if (isEditorLike(user)) {
      await connection.rollback();
      return res.status(400).json({ message: '你已经拥有写文章权限' });
    }
    if (user.role !== 'user') {
      await connection.rollback();
      return res.status(403).json({ message: '无权限。' });
    }

    const [[pending]] = await connection.query(
      "SELECT id FROM editor_applications WHERE user_id=? AND status='pending' LIMIT 1",
      [req.user.id],
    );
    if (pending) {
      await connection.rollback();
      return res.status(400).json({ message: '你已经提交过申请，请等待管理员审核' });
    }

    await connection.query(
      "INSERT INTO editor_applications (user_id, reason, status) VALUES (?, ?, 'pending')",
      [req.user.id, reason],
    );
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  res.json({ message: '申请已提交，请等待管理员审核' });
});

module.exports = router;
