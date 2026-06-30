const express = require('express');
const db = require('../db');
const { requireTeamOwner } = require('../middleware/auth');

const router = express.Router();

// ---------------- Custom package inquiry (no self-serve custom pricing) ----------------
// Enterprise credit amounts are negotiated, not selected from a fixed list,
// so this just logs the request for a human (you) to follow up on — it does
// NOT create a transaction or grant credits by itself.
router.post('/inquire', async (req, res, next) => {
  try {
    const { companyName, contactEmail, estimatedReports, message } = req.body;
    if (!companyName || !contactEmail) {
      return res.status(400).json({ data: null, error: 'Company name and contact email are required.' });
    }
    const { rows } = await db.query(
      `INSERT INTO enterprise_inquiries (user_id, company_name, contact_email, estimated_reports, message)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [req.user?.id || null, companyName, contactEmail, estimatedReports || null, message || '']
    );
    res.json({ data: rows[0], error: null });
  } catch (err) { next(err); }
});

// ---------------- Team ----------------
router.get('/team', async (req, res, next) => {
  try {
    if (!req.user.teamId) return res.json({ data: null, error: null });
    const teamRes = await db.query('SELECT * FROM teams WHERE id = $1', [req.user.teamId]);
    const membersRes = await db.query(
      `SELECT id, name, email, is_admin AS "isAdmin", created_at AS "createdAt"
       FROM users WHERE team_id = $1 ORDER BY created_at ASC`,
      [req.user.teamId]
    );
    res.json({
      data: {
        team: { id: teamRes.rows[0].id, name: teamRes.rows[0].name, credits: teamRes.rows[0].credits, ownerId: teamRes.rows[0].owner_id },
        members: membersRes.rows,
      },
      error: null,
    });
  } catch (err) { next(err); }
});

// Invite a member by email. If that email doesn't have an account yet, this
// just fails with a clear message — a real implementation would send an
// email invite that creates the account on signup. Kept simple here since
// transactional email setup is its own infrastructure decision (Postmark,
// SES, Resend, etc.) that depends on what you choose later.
router.post('/team/invite', requireTeamOwner, async (req, res, next) => {
  try {
    const { email } = req.body;
    const userRes = await db.query('SELECT id, team_id FROM users WHERE email = $1', [(email || '').toLowerCase()]);
    if (!userRes.rows[0]) {
      return res.status(404).json({ data: null, error: 'No Reportcraft account found for that email yet. Ask them to sign up first, then invite them.' });
    }
    if (userRes.rows[0].team_id) {
      return res.status(409).json({ data: null, error: 'That user already belongs to a team.' });
    }
    await db.query('UPDATE users SET team_id = $1, plan = $2 WHERE id = $3', [req.user.teamId, 'enterprise', userRes.rows[0].id]);
    res.json({ data: { userId: userRes.rows[0].id, email }, error: null });
  } catch (err) { next(err); }
});

router.delete('/team/members/:userId', requireTeamOwner, async (req, res, next) => {
  try {
    await db.query('UPDATE users SET team_id = NULL, plan = $1 WHERE id = $2 AND team_id = $3', ['free', req.params.userId, req.user.teamId]);
    res.json({ data: true, error: null });
  } catch (err) { next(err); }
});

// ---------------- Branding ----------------
router.get('/team/branding', async (req, res, next) => {
  try {
    if (!req.user.teamId) return res.json({ data: null, error: null });
    const { rows } = await db.query('SELECT * FROM team_branding WHERE team_id = $1', [req.user.teamId]);
    res.json({ data: rows[0] || null, error: null });
  } catch (err) { next(err); }
});

router.post('/team/branding', requireTeamOwner, async (req, res, next) => {
  try {
    const { logoUrl, colors, fontFamily } = req.body;
    const { rows } = await db.query(
      `INSERT INTO team_branding (team_id, logo_url, color_primary, color_secondary, color_accent, font_family, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT (team_id) DO UPDATE SET
         logo_url = EXCLUDED.logo_url,
         color_primary = EXCLUDED.color_primary,
         color_secondary = EXCLUDED.color_secondary,
         color_accent = EXCLUDED.color_accent,
         font_family = EXCLUDED.font_family,
         updated_at = now()
       RETURNING *`,
      [req.user.teamId, logoUrl || null, colors?.primary || '#1B1D23', colors?.secondary || '#4A5FE8', colors?.accent || '#1F9D6B', fontFamily || 'Inter']
    );
    res.json({ data: rows[0], error: null });
  } catch (err) { next(err); }
});

module.exports = router;
