const express = require('express');
const db = require('../db');

const router = express.Router();

router.get('/packages', async (req, res, next) => {
  try {
    const { rows } = await db.query('SELECT * FROM credit_packages WHERE is_enterprise = false ORDER BY reports ASC');
    res.json({
      data: rows.map(r => ({ id: r.id, label: r.label, reports: r.reports, price: Number(r.price), currency: r.currency, badge: r.badge })),
      error: null,
    });
  } catch (err) { next(err); }
});

router.get('/transactions', async (req, res, next) => {
  try {
    const { rows } = await db.query(
      'SELECT * FROM transactions WHERE user_id = $1 ORDER BY created_at DESC',
      [req.user.id]
    );
    res.json({ data: rows, error: null });
  } catch (err) { next(err); }
});

module.exports = router;
