require('dotenv').config();
const express = require('express');
const session = require('express-session');
const cors = require('cors');

const { attachUser, requireAuth, requireAdmin } = require('./middleware/auth');
const authRoutes = require('./routes/auth');
const usageRoutes = require('./routes/usage');
const reportRoutes = require('./routes/reports');
const paymentRoutes = require('./routes/payments');
const adminRoutes = require('./routes/admin');
const enterpriseRoutes = require('./routes/enterprise');
const miscRoutes = require('./routes/misc');

const app = express();

app.use(cors({ origin: process.env.FRONTEND_ORIGIN || 'http://localhost:8000', credentials: true }));

// Stripe's webhook needs the raw, unparsed body to verify the signature, so
// that one route must be registered with express.raw() BEFORE express.json()
// runs globally — otherwise the body would already be parsed into an object
// and signature verification would fail.
app.use('/api/pay/stripe/webhook', express.raw({ type: 'application/json' }));

app.use(express.json());

app.use(session({
  secret: process.env.SESSION_SECRET || 'dev-secret-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
  },
}));

app.use(attachUser);

app.get('/api/health', (req, res) => res.json({ data: { ok: true }, error: null }));

app.use('/api/auth', authRoutes);
app.use('/api/usage', requireAuth, usageRoutes);
app.use('/api/reports', requireAuth, reportRoutes);
// Stripe's webhook and M-Pesa's callback are called by the payment provider's
// servers, not a logged-in browser session, so those two specific paths must
// stay public. Every other /api/pay/* route (stripe, mpesa, bank — the ones a
// user's browser calls to start a payment) needs req.user, so we guard those
// explicitly rather than putting requireAuth on the whole router.
app.use(['/api/pay/stripe', '/api/pay/mpesa', '/api/pay/bank'], (req, res, next) => {
  // Only guard the exact initiation paths, not their sub-paths like /stripe/webhook or /mpesa/callback.
  if (req.path === '/' || req.path === '') return requireAuth(req, res, next);
  next();
});
app.use('/api/pay', paymentRoutes);
app.use('/api/admin', requireAdmin, adminRoutes);

// /api/enterprise/inquire is intentionally public (a prospective customer
// filling out a contact form won't have an account yet). Everything else
// under /api/enterprise needs auth, so we guard those specific sub-paths
// before mounting the router, rather than after.
app.use('/api/enterprise/team', requireAuth);
app.use('/api/enterprise', enterpriseRoutes);

app.use('/api/transactions', requireAuth);
app.use('/api', miscRoutes); // /api/packages stays public; /api/transactions guarded above

app.use((req, res) => {
  res.status(404).json({ data: null, error: 'Not found.' });
});

app.use((err, req, res, next) => {
  console.error('[error]', err);
  res.status(500).json({ data: null, error: 'Something went wrong on our end. Please try again.' });
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`Reportcraft API listening on http://localhost:${PORT}`);
});
