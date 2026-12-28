const pool = require('../db');

const httpError = (status, message) => Object.assign(new Error(message), { status });

// True if either user has blocked the other.
async function isBlockedEitherWay(a, b) {
  const { rowCount } = await pool.query(
    `SELECT 1 FROM blocks
     WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)`,
    [a, b]
  );
  return rowCount > 0;
}

async function notify({ userId, actorId, type, postId = null }) {
  if (userId === actorId) return;
  await pool.query(
    `INSERT INTO notifications (user_id, actor_id, type, post_id) VALUES ($1, $2, $3, $4)`,
    [userId, actorId, type, postId]
  );
}

// Shared SELECT for posts. $1 must be the viewer's user id.
const POST_SELECT = `
  SELECT p.id, p.body, p.media_url, p.media_type, p.created_at,
         u.id AS author_id, u.username, u.display_name, u.avatar_url,
         (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id)::int AS like_count,
         (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id)::int AS comment_count,
         EXISTS (SELECT 1 FROM likes l WHERE l.post_id = p.id AND l.user_id = $1) AS liked_by_me
  FROM posts p
  JOIN users u ON u.id = p.user_id`;

const NOT_BLOCKED = `
  NOT EXISTS (
    SELECT 1 FROM blocks b
    WHERE (b.blocker_id = $1 AND b.blocked_id = p.user_id)
       OR (b.blocker_id = p.user_id AND b.blocked_id = $1)
  )`;

module.exports = { httpError, isBlockedEitherWay, notify, POST_SELECT, NOT_BLOCKED };
