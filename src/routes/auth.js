const router = require('express').Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const pool = require('../db');
const auth = require('../middleware/auth');
const { httpError } = require('../utils/helpers');

const registerSchema = z.object({
  username: z.string().regex(/^[a-z0-9_]{3,20}$/, 'Username must be 3-20 characters: lowercase letters, numbers, underscores'),
  email: z.string().email('Enter a valid email'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  displayName: z.string().max(50).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const sign = (id) => jwt.sign({ sub: id }, process.env.JWT_SECRET, { expiresIn: '30d' });
const publicUser = (u) => ({
  id: u.id, username: u.username, email: u.email,
  display_name: u.display_name, bio: u.bio, avatar_url: u.avatar_url,
});

router.post('/register', async (req, res) => {
  const { username, email, password, displayName } = registerSchema.parse(req.body);
  const hash = await bcrypt.hash(password, 12);
  try {
    const { rows } = await pool.query(
      `INSERT INTO users (username, email, password_hash, display_name)
       VALUES ($1, lower($2), $3, $4) RETURNING *`,
      [username, email, hash, displayName || username]
    );
    res.status(201).json({ token: sign(rows[0].id), user: publicUser(rows[0]) });
  } catch (e) {
    if (e.code === '23505') throw httpError(409, 'Username or email is already taken');
    throw e;
  }
});

router.post('/login', async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);
  const { rows } = await pool.query('SELECT * FROM users WHERE email = lower($1)', [email]);
  const user = rows[0];
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    throw httpError(401, 'Incorrect email or password');
  }
  res.json({ token: sign(user.id), user: publicUser(user) });
});

router.get('/me', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
  if (!rows[0]) throw httpError(401, 'Account no longer exists');
  res.json({ user: publicUser(rows[0]) });
});

module.exports = router;
