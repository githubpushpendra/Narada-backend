const router = require('express').Router();
const { z } = require('zod');
const pool = require('../db');
const auth = require('../middleware/auth');
const upload = require('../utils/upload');
const { httpError, notify, POST_SELECT, NOT_BLOCKED } = require('../utils/helpers');

router.use(auth);

// Create a post (text and/or one image/video)
router.post('/', upload.single('media'), async (req, res) => {
  const { body } = z.object({ body: z.string().max(500).optional().default('') }).parse(req.body);
  const text = body.trim();
  if (!text && !req.file) throw httpError(400, 'Add some text or a photo or video');
  const mediaUrl = req.file ? `/uploads/${req.file.filename}` : null;
  const mediaType = req.file ? (req.file.mimetype.startsWith('video') ? 'video' : 'image') : null;
  const { rows } = await pool.query(
    'INSERT INTO posts (user_id, body, media_url, media_type) VALUES ($1, $2, $3, $4) RETURNING id',
    [req.user.id, text, mediaUrl, mediaType]
  );
  const { rows: post } = await pool.query(`${POST_SELECT} WHERE p.id = $2`, [req.user.id, rows[0].id]);
  res.status(201).json({ post: post[0] });
});

// Home feed: my posts + people I follow, newest first, minus blocked users
router.get('/feed', async (req, res) => {
  const cursor = req.query.cursor || null;
  const { rows } = await pool.query(
    `${POST_SELECT}
     WHERE (p.user_id = $1 OR p.user_id IN (SELECT followee_id FROM follows WHERE follower_id = $1))
       AND ${NOT_BLOCKED}
       AND ($2::timestamptz IS NULL OR p.created_at < $2)
     ORDER BY p.created_at DESC LIMIT 20`,
    [req.user.id, cursor]
  );
  res.json({ posts: rows, nextCursor: rows.length === 20 ? rows[19].created_at : null });
});

router.get('/:id', async (req, res) => {
  const { rows } = await pool.query(`${POST_SELECT} WHERE p.id = $2 AND ${NOT_BLOCKED}`, [req.user.id, req.params.id]);
  if (!rows[0]) throw httpError(404, 'Post not found');
  res.json({ post: rows[0] });
});

router.delete('/:id', async (req, res) => {
  const { rowCount } = await pool.query('DELETE FROM posts WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
  if (!rowCount) throw httpError(404, 'Post not found');
  res.status(204).end();
});

// Likes
router.post('/:id/like', async (req, res) => {
  const { rows: p } = await pool.query(`SELECT p.user_id FROM posts p WHERE p.id = $2 AND ${NOT_BLOCKED}`, [req.user.id, req.params.id]);
  if (!p[0]) throw httpError(404, 'Post not found');
  const { rowCount } = await pool.query(
    'INSERT INTO likes (user_id, post_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [req.user.id, req.params.id]);
  if (rowCount) await notify({ userId: p[0].user_id, actorId: req.user.id, type: 'like', postId: req.params.id });
  res.status(204).end();
});

router.delete('/:id/like', async (req, res) => {
  await pool.query('DELETE FROM likes WHERE user_id = $1 AND post_id = $2', [req.user.id, req.params.id]);
  res.status(204).end();
});

// Comments
router.get('/:id/comments', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT c.id, c.body, c.created_at, u.id AS author_id, u.username, u.display_name, u.avatar_url
     FROM comments c JOIN users u ON u.id = c.user_id
     WHERE c.post_id = $2
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_id = $1 AND b.blocked_id = c.user_id)
            OR (b.blocker_id = c.user_id AND b.blocked_id = $1))
     ORDER BY c.created_at ASC LIMIT 200`,
    [req.user.id, req.params.id]
  );
  res.json({ comments: rows });
});

router.post('/:id/comments', async (req, res) => {
  const { body } = z.object({ body: z.string().trim().min(1, 'Write a comment').max(300) }).parse(req.body);
  const { rows: p } = await pool.query(`SELECT p.user_id FROM posts p WHERE p.id = $2 AND ${NOT_BLOCKED}`, [req.user.id, req.params.id]);
  if (!p[0]) throw httpError(404, 'Post not found');
  const { rows } = await pool.query(
    `WITH c AS (INSERT INTO comments (post_id, user_id, body) VALUES ($1, $2, $3) RETURNING *)
     SELECT c.id, c.body, c.created_at, u.id AS author_id, u.username, u.display_name, u.avatar_url
     FROM c JOIN users u ON u.id = c.user_id`,
    [req.params.id, req.user.id, body]
  );
  await notify({ userId: p[0].user_id, actorId: req.user.id, type: 'comment', postId: req.params.id });
  res.status(201).json({ comment: rows[0] });
});

module.exports = router;
