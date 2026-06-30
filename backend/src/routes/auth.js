const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');

const router = express.Router();

function publicUser(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    isAdmin: row.is_admin,
    plan: row.plan,
    teamId: row.team_id,
    credits: row.credits,
    createdAt: row.created_at,
  };
}

router.post('/signup', async (req, res, next) => {
  try {
    const { name, email, password } = req.body;
    if (!email || !email.includes('@')) return res.status(400).json({ data: null, error: 'Enter a valid email address.' });
    if (!password || password.length < 6) return res.status(400).json({ data: null, error: 'Password must be at least 6 characters.' });

    const existing = await db.query('SELECT id FROM users WHERE email = $1', [email.toLowerCase()]);
    if (existing.rows.length) return res.status(409).json({ data: null, error: 'An account with this email already exists.' });

    // First-ever user becomes admin — convenience for bootstrapping a fresh deployment.
    const countRes = await db.query('SELECT COUNT(*)::int AS n FROM users');
    const isFirstUser = countRes.rows[0].n === 0;

    const passwordHash = await bcrypt.hash(password, 10);
    const insert = await db.query(
      `INSERT INTO users (name, email, password_hash, is_admin)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, email, is_admin, plan, team_id, credits, created_at`,
      [name || email.split('@')[0], email.toLowerCase(), passwordHash, isFirstUser]
    );

    req.session.userId = insert.rows[0].id;
    res.json({ data: publicUser(insert.rows[0]), error: null });
  } catch (err) { next(err); }
});

router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const { rows } = await db.query('SELECT * FROM users WHERE email = $1', [(email || '').toLowerCase()]);
    const user = rows[0];
    if (!user) return res.status(401).json({ data: null, error: 'Incorrect email or password.' });

    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.status(401).json({ data: null, error: 'Incorrect email or password.' });

    req.session.userId = user.id;
    res.json({ data: publicUser(user), error: null });
  } catch (err) { next(err); }
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.json({ data: true, error: null }));
});

router.get('/me', (req, res) => {
  res.json({ data: req.user || null, error: null });
});

module.exports = router;
