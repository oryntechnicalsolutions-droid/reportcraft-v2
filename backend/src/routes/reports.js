const express = require('express');
const db = require('../db');

const router = express.Router();

function publicReport(row) {
  return {
    id: row.id,
    title: row.title,
    blocks: row.content?.blocks || [],
    sources: row.content?.sources || [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

router.get('/', async (req, res, next) => {
  try {
    const { rows } = await db.query(
      'SELECT * FROM reports WHERE user_id = $1 ORDER BY updated_at DESC',
      [req.user.id]
    );
    res.json({ data: rows.map(publicReport), error: null });
  } catch (err) { next(err); }
});

// Upsert: if `id` is provided and belongs to this user, update; otherwise create.
router.post('/', async (req, res, next) => {
  try {
    const { id, title, blocks, sources } = req.body;
    const content = JSON.stringify({ blocks: blocks || [], sources: sources || [] });

    if (id) {
      const { rows } = await db.query(
        `UPDATE reports SET title = $1, content = $2, updated_at = now()
         WHERE id = $3 AND user_id = $4 RETURNING *`,
        [title || 'Untitled report', content, id, req.user.id]
      );
      if (rows[0]) return res.json({ data: publicReport(rows[0]), error: null });
      // id was provided but didn't match this user's report — fall through to create instead
    }

    const { rows } = await db.query(
      `INSERT INTO reports (user_id, title, content) VALUES ($1, $2, $3) RETURNING *`,
      [req.user.id, title || 'Untitled report', content]
    );
    res.json({ data: publicReport(rows[0]), error: null });
  } catch (err) { next(err); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    await db.query('DELETE FROM reports WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    res.json({ data: true, error: null });
  } catch (err) { next(err); }
});

module.exports = router;
