const express = require('express');
const db = require('../db');

const router = express.Router();

async function getPackage(packageId) {
  const { rows } = await db.query('SELECT * FROM credit_packages WHERE id = $1', [packageId]);
  return rows[0] || null;
}

async function grantCredits(user, amount, client) {
  if (user.team_id) {
    await client.query('UPDATE teams SET credits = credits + $1 WHERE id = $2', [amount, user.team_id]);
  } else {
    await client.query('UPDATE users SET credits = credits + $1 WHERE id = $2', [amount, user.id]);
  }
}

router.get('/transactions/pending', async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT t.*, u.email AS user_email
       FROM transactions t JOIN users u ON u.id = t.user_id
       WHERE t.status = 'pending' AND t.method = 'bank'
       ORDER BY t.created_at DESC`
    );
    res.json({ data: rows, error: null });
  } catch (err) { next(err); }
});

router.post('/transactions/:id/approve', async (req, res, next) => {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const txRes = await client.query(`SELECT * FROM transactions WHERE id = $1 AND status = 'pending' FOR UPDATE`, [req.params.id]);
    const tx = txRes.rows[0];
    if (!tx) { await client.query('ROLLBACK'); return res.status(404).json({ data: null, error: 'Transaction not found or already processed.' }); }

    const userRes = await client.query('SELECT id, team_id FROM users WHERE id = $1', [tx.user_id]);
    const reportsToGrant = tx.custom_reports || (await getPackage(tx.package_id))?.reports || 0;

    await client.query(`UPDATE transactions SET status = 'approved', approved_at = now() WHERE id = $1`, [tx.id]);
    await grantCredits(userRes.rows[0], reportsToGrant, client);
    await client.query('COMMIT');

    res.json({ data: { ...tx, status: 'approved' }, error: null });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    client.release();
  }
});

router.post('/transactions/:id/reject', async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `UPDATE transactions SET status = 'rejected', rejected_at = now(), reject_reason = $2
       WHERE id = $1 AND status = 'pending' RETURNING *`,
      [req.params.id, req.body.reason || 'Could not verify this transfer.']
    );
    if (!rows[0]) return res.status(404).json({ data: null, error: 'Transaction not found or already processed.' });
    res.json({ data: rows[0], error: null });
  } catch (err) { next(err); }
});

module.exports = router;
