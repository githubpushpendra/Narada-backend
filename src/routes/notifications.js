const router = require('express').Router();
const pool = require('../db');
const auth = require('../middleware/auth');

router.use(auth);

router.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT n.id, n.type, n.post_id, n.is_read, n.created_at,
            u.id AS actor_id, u.username, u.display_name, u.avatar_url
     FROM notifications n JOIN users u ON u.id = n.actor_id
     WHERE n.user_id = $1
       AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = $1 AND b.blocked_id = n.actor_id)
     ORDER BY n.created_at DESC LIMIT 50`,
    [req.user.id]
  );
  res.json({ notifications: rows });
});

router.get('/unread-count', async (req, res) => {
  const { rows } = await pool.query(
    'SELECT COUNT(*)::int AS count FROM notifications WHERE user_id = $1 AND NOT is_read', [req.user.id]);
  res.json({ count: rows[0].count });
});

router.post('/read', async (req, res) => {
  await pool.query('UPDATE notifications SET is_read = true WHERE user_id = $1 AND NOT is_read', [req.user.id]);
  res.status(204).end();
});

module.exports = router;
