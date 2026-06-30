const db = require('../db');

// Attaches req.user if a valid session exists. Does NOT block the request —
// use requireAuth / requireAdmin below for that.
async function attachUser(req, res, next) {
  try {
    const userId = req.session?.userId;
    if (!userId) { req.user = null; return next(); }
    const { rows } = await db.query(
      `SELECT id, name, email, is_admin AS "isAdmin", plan, team_id AS "teamId", credits, created_at AS "createdAt"
       FROM users WHERE id = $1`,
      [userId]
    );
    req.user = rows[0] || null;
    next();
  } catch (err) {
    next(err);
  }
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ data: null, error: 'Not authenticated.' });
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ data: null, error: 'Not authenticated.' });
  if (!req.user.isAdmin) return res.status(403).json({ data: null, error: 'Admin access required.' });
  next();
}

// For team-owner-only actions (invite members, set branding)
async function requireTeamOwner(req, res, next) {
  try {
    if (!req.user) return res.status(401).json({ data: null, error: 'Not authenticated.' });
    if (!req.user.teamId) return res.status(403).json({ data: null, error: 'You are not part of a team.' });
    const { rows } = await db.query('SELECT owner_id FROM teams WHERE id = $1', [req.user.teamId]);
    if (!rows[0] || rows[0].owner_id !== req.user.id) {
      return res.status(403).json({ data: null, error: 'Only the team owner can do this.' });
    }
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = { attachUser, requireAuth, requireAdmin, requireTeamOwner };
