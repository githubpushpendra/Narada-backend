const router = require('express').Router();
const { z } = require('zod');
const pool = require('../db');
const auth = require('../middleware/auth');
const upload = require('../utils/upload');
const { httpError, isBlockedEitherWay, notify, POST_SELECT, NOT_BLOCKED } = require('../utils/helpers');

router.use(auth);

// Search users by username or display name
router.get('/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json({ users: [] });
  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.display_name, u.avatar_url
     FROM users u
     WHERE (u.username ILIKE $2 OR u.display_name ILIKE $2)
       AND u.id <> $1
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_id = $1 AND b.blocked_id = u.id)
            OR (b.blocker_id = u.id AND b.blocked_id = $1))
     ORDER BY u.username LIMIT 20`,
    [req.user.id, `%${q.replace(/[%_]/g, '')}%`]
  );
  res.json({ users: rows });
});

// Update my profile
router.patch('/me', upload.single('avatar'), async (req, res) => {
  const body = z.object({
    displayName: z.string().max(50).optional(),
    bio: z.string().max(160).optional(),
  }).parse(req.body);
  const avatar = req.file ? `/uploads/${req.file.filename}` : null;
  const { rows } = await pool.query(
    `UPDATE users SET
       display_name = COALESCE($2, display_name),
       bio = COALESCE($3, bio),
       avatar_url = COALESCE($4, avatar_url)
     WHERE id = $1
     RETURNING id, username, email, display_name, bio, avatar_url`,
    [req.user.id, body.displayName ?? null, body.bio ?? null, avatar]
  );
  res.json({ user: rows[0] });
});

// View a profile by username
router.get('/:username', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.display_name, u.bio, u.avatar_url, u.created_at,
       (SELECT COUNT(*) FROM follows WHERE followee_id = u.id)::int AS follower_count,
       (SELECT COUNT(*) FROM follows WHERE follower_id = u.id)::int AS following_count,
       (SELECT COUNT(*) FROM posts WHERE user_id = u.id)::int AS post_count,
       EXISTS (SELECT 1 FROM follows WHERE follower_id = $2 AND followee_id = u.id) AS is_following,
       EXISTS (SELECT 1 FROM blocks WHERE blocker_id = $2 AND blocked_id = u.id) AS is_blocked
     FROM users u WHERE u.username = $1`,
    [req.params.username, req.user.id]
  );
  const user = rows[0];
  if (!user) throw httpError(404, 'User not found');
  // If they blocked me, pretend the profile doesn't exist
  const { rowCount } = await pool.query(
    'SELECT 1 FROM blocks WHERE blocker_id = $1 AND blocked_id = $2', [user.id, req.user.id]);
  if (rowCount) throw httpError(404, 'User not found');
  res.json({ user });
});

// A user's posts
router.get('/:username/posts', async (req, res) => {
  const { rows: u } = await pool.query('SELECT id FROM users WHERE username = $1', [req.params.username]);
  if (!u[0]) throw httpError(404, 'User not found');
  if (u[0].id !== req.user.id && (await isBlockedEitherWay(req.user.id, u[0].id))) {
    throw httpError(404, 'User not found');
  }
  const cursor = req.query.cursor || null;
  const { rows } = await pool.query(
    `${POST_SELECT}
     WHERE p.user_id = $2 AND ($3::timestamptz IS NULL OR p.created_at < $3)
     ORDER BY p.created_at DESC LIMIT 20`,
    [req.user.id, u[0].id, cursor]
  );
  res.json({ posts: rows, nextCursor: rows.length === 20 ? rows[19].created_at : null });
});

router.post('/:id/follow', async (req, res) => {
  const target = req.params.id;
  if (target === req.user.id) throw httpError(400, "You can't follow yourself");
  const { rowCount: exists } = await pool.query('SELECT 1 FROM users WHERE id = $1', [target]);
  if (!exists) throw httpError(404, 'User not found');
  if (await isBlockedEitherWay(req.user.id, target)) throw httpError(403, "You can't follow this user");
  const { rowCount } = await pool.query(
    'INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
    [req.user.id, target]
  );
  if (rowCount) await notify({ userId: target, actorId: req.user.id, type: 'follow' });
  res.status(204).end();
});

router.delete('/:id/follow', async (req, res) => {
  await pool.query('DELETE FROM follows WHERE follower_id = $1 AND followee_id = $2', [req.user.id, req.params.id]);
  res.status(204).end();
});

router.post('/:id/block', async (req, res) => {
  const target = req.params.id;
  if (target === req.user.id) throw httpError(400, "You can't block yourself");
  await pool.query('INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [req.user.id, target]);
  // Blocking removes follows in both directions
  await pool.query(
    `DELETE FROM follows
     WHERE (follower_id = $1 AND followee_id = $2) OR (follower_id = $2 AND followee_id = $1)`,
    [req.user.id, target]
  );
  res.status(204).end();
});

router.delete('/:id/block', async (req, res) => {
  await pool.query('DELETE FROM blocks WHERE blocker_id = $1 AND blocked_id = $2', [req.user.id, req.params.id]);
  res.status(204).end();
});

module.exports = router;
