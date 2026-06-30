const express = require('express');
const db = require('../db');

const router = express.Router();

const FREE_REPORTS_PER_MONTH = 1;

function monthKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

// Returns the credit balance this user actually draws from: their own
// `credits` column normally, or their team's shared pool if they're on a team.
async function getEffectiveCredits(user, client = db) {
  if (user.teamId) {
    const { rows } = await client.query('SELECT credits FROM teams WHERE id = $1', [user.teamId]);
    return rows[0]?.credits ?? 0;
  }
  return user.credits;
}

router.get('/', async (req, res, next) => {
  try {
    const key = monthKey();
    const { rows } = await db.query(
      'SELECT free_used FROM usage_monthly WHERE user_id = $1 AND month_key = $2',
      [req.user.id, key]
    );
    const freeUsed = rows[0]?.free_used || 0;
    const credits = await getEffectiveCredits(req.user);

    res.json({
      data: {
        credits,
        freeUsed,
        freeRemaining: Math.max(0, FREE_REPORTS_PER_MONTH - freeUsed),
        freeLimit: FREE_REPORTS_PER_MONTH,
      },
      error: null,
    });
  } catch (err) { next(err); }
});

// Atomically consumes one report allowance: free slot first, then a credit
// (personal or team pool). Done inside a transaction with row locking so two
// concurrent requests (e.g. two browser tabs, or two teammates exporting at
// once) can't both succeed when only one allowance unit remains.
router.post('/consume', async (req, res, next) => {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const key = monthKey();

    const usageRes = await client.query(
      `SELECT free_used FROM usage_monthly WHERE user_id = $1 AND month_key = $2 FOR UPDATE`,
      [req.user.id, key]
    );

    let freeUsed = usageRes.rows[0]?.free_used ?? null;
    if (freeUsed === null) {
      await client.query(
        `INSERT INTO usage_monthly (user_id, month_key, free_used) VALUES ($1, $2, 0)`,
        [req.user.id, key]
      );
      freeUsed = 0;
    }

    if (freeUsed < FREE_REPORTS_PER_MONTH) {
      await client.query(
        `UPDATE usage_monthly SET free_used = free_used + 1 WHERE user_id = $1 AND month_key = $2`,
        [req.user.id, key]
      );
      await client.query('COMMIT');
      const remaining = await getEffectiveCredits(req.user, client);
      return res.json({ data: { source: 'free', creditsRemaining: remaining }, error: null });
    }

    // No free slot left this month — spend a credit, from the team pool if applicable.
    if (req.user.teamId) {
      const teamRes = await client.query('SELECT credits FROM teams WHERE id = $1 FOR UPDATE', [req.user.teamId]);
      const teamCredits = teamRes.rows[0]?.credits ?? 0;
      if (teamCredits <= 0) {
        await client.query('ROLLBACK');
        return res.status(402).json({ data: null, error: 'NO_ALLOWANCE' });
      }
      await client.query('UPDATE teams SET credits = credits - 1 WHERE id = $1', [req.user.teamId]);
      await client.query('COMMIT');
      return res.json({ data: { source: 'credit', creditsRemaining: teamCredits - 1 }, error: null });
    } else {
      const userRes = await client.query('SELECT credits FROM users WHERE id = $1 FOR UPDATE', [req.user.id]);
      const personalCredits = userRes.rows[0]?.credits ?? 0;
      if (personalCredits <= 0) {
        await client.query('ROLLBACK');
        return res.status(402).json({ data: null, error: 'NO_ALLOWANCE' });
      }
      await client.query('UPDATE users SET credits = credits - 1 WHERE id = $1', [req.user.id]);
      await client.query('COMMIT');
      return res.json({ data: { source: 'credit', creditsRemaining: personalCredits - 1 }, error: null });
    }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    client.release();
  }
});

module.exports = router;
