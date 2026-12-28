const router = require('express').Router();
const { z } = require('zod');
const pool = require('../db');
const auth = require('../middleware/auth');

router.use(auth);

router.post('/', async (req, res) => {
  const data = z.object({
    targetType: z.enum(['post', 'comment', 'user']),
    targetId: z.string().uuid(),
    reason: z.string().trim().min(3, 'Tell us what is wrong').max(500),
  }).parse(req.body);
  await pool.query(
    'INSERT INTO reports (reporter_id, target_type, target_id, reason) VALUES ($1, $2, $3, $4)',
    [req.user.id, data.targetType, data.targetId, data.reason]
  );
  res.status(201).json({ ok: true });
});

module.exports = router;
