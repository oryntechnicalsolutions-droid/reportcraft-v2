const express = require('express');
const axios = require('axios');
const db = require('../db');

const router = express.Router();

// Stripe is only initialized if a key is present, so the server can still
// boot/run in demo mode without crashing if you haven't set up Stripe yet.
const stripe = process.env.STRIPE_SECRET_KEY
  ? require('stripe')(process.env.STRIPE_SECRET_KEY)
  : null;

async function getPackage(packageId) {
  const { rows } = await db.query('SELECT * FROM credit_packages WHERE id = $1', [packageId]);
  return rows[0] || null;
}

async function grantCredits(user, amount, client = db) {
  if (user.teamId) {
    await client.query('UPDATE teams SET credits = credits + $1 WHERE id = $2', [amount, user.teamId]);
  } else {
    await client.query('UPDATE users SET credits = credits + $1 WHERE id = $2', [amount, user.id]);
  }
}

// ---------------- STRIPE ----------------
// Real flow: create a Checkout Session, redirect the user to Stripe's hosted
// page, then Stripe calls our webhook (below) on success — credits are
// granted from the webhook, NOT from this endpoint, since the webhook is the
// only step guaranteed to fire exactly when payment is confirmed.
router.post('/stripe', async (req, res, next) => {
  try {
    if (!stripe) return res.status(503).json({ data: null, error: 'Stripe is not configured on this server yet.' });
    const pkg = await getPackage(req.body.packageId);
    if (!pkg) return res.status(400).json({ data: null, error: 'Invalid package.' });

    const txRes = await db.query(
      `INSERT INTO transactions (user_id, team_id, method, package_id, amount, currency, status)
       VALUES ($1, $2, 'stripe', $3, $4, $5, 'pending') RETURNING id`,
      [req.user.id, req.user.teamId, pkg.id, pkg.price, pkg.currency]
    );

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      payment_method_types: ['card'],
      line_items: [{
        price_data: {
          currency: pkg.currency.toLowerCase(),
          product_data: { name: `${pkg.label} — ${pkg.reports} report credits` },
          unit_amount: Math.round(pkg.price * 100),
        },
        quantity: 1,
      }],
      success_url: `${process.env.FRONTEND_ORIGIN}/#/billing?stripe=success`,
      cancel_url: `${process.env.FRONTEND_ORIGIN}/#/billing?stripe=cancelled`,
      metadata: { transactionId: txRes.rows[0].id, userId: req.user.id, packageId: pkg.id },
    });

    res.json({ data: { checkoutUrl: session.url }, error: null });
  } catch (err) { next(err); }
});

// Stripe calls this URL directly (configured in the Stripe dashboard), not the frontend.
// Mounted with express.raw() in server.js so signature verification works.
router.post('/stripe/webhook', async (req, res) => {
  if (!stripe) return res.status(503).end();
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error('[stripe webhook] signature verification failed', err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    const { transactionId, userId, packageId } = session.metadata;
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      const txRes = await client.query(`SELECT * FROM transactions WHERE id = $1 AND status = 'pending' FOR UPDATE`, [transactionId]);
      if (txRes.rows[0]) {
        const pkg = await getPackage(packageId);
        const userRes = await client.query('SELECT id, team_id AS "teamId" FROM users WHERE id = $1', [userId]);
        await client.query(`UPDATE transactions SET status = 'approved', approved_at = now() WHERE id = $1`, [transactionId]);
        await grantCredits(userRes.rows[0], pkg.reports, client);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      console.error('[stripe webhook] failed to apply credits', err);
    } finally {
      client.release();
    }
  }

  res.json({ received: true });
});

// ---------------- M-PESA ----------------
// Real flow: trigger an STK push to the user's phone via Safaricom's Daraja
// API (or an aggregator like IntaSend/Pesapal/Flutterwave, which wraps Daraja
// with a simpler REST API). Safaricom calls our callback URL when the user
// completes or cancels the prompt — credits are granted there, mirroring Stripe.
router.post('/mpesa', async (req, res, next) => {
  try {
    const { packageId, phoneNumber } = req.body;
    const pkg = await getPackage(packageId);
    if (!pkg) return res.status(400).json({ data: null, error: 'Invalid package.' });
    if (!/^(?:\+?254|0)7\d{8}$/.test((phoneNumber || '').trim())) {
      return res.status(400).json({ data: null, error: 'Enter a valid M-Pesa phone number (e.g. 07XXXXXXXX).' });
    }

    const txRes = await db.query(
      `INSERT INTO transactions (user_id, team_id, method, package_id, amount, currency, phone_number, status)
       VALUES ($1, $2, 'mpesa', $3, $4, $5, $6, 'pending') RETURNING id`,
      [req.user.id, req.user.teamId, pkg.id, pkg.price, pkg.currency, phoneNumber.trim()]
    );

    if (!process.env.MPESA_CONSUMER_KEY) {
      return res.status(503).json({ data: null, error: 'M-Pesa is not configured on this server yet.' });
    }

    // --- Daraja STK push (sandbox/production decided by MPESA_ENV) ---
    const base = process.env.MPESA_ENV === 'production'
      ? 'https://api.safaricom.co.ke'
      : 'https://sandbox.safaricom.co.ke';

    const authRes = await axios.get(`${base}/oauth/v1/generate?grant_type=client_credentials`, {
      auth: { username: process.env.MPESA_CONSUMER_KEY, password: process.env.MPESA_CONSUMER_SECRET },
    });
    const accessToken = authRes.data.access_token;

    const timestamp = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14);
    const password = Buffer.from(`${process.env.MPESA_SHORTCODE}${process.env.MPESA_PASSKEY}${timestamp}`).toString('base64');

    await axios.post(`${base}/mpesa/stkpush/v1/processrequest`, {
      BusinessShortCode: process.env.MPESA_SHORTCODE,
      Password: password,
      Timestamp: timestamp,
      TransactionType: 'CustomerPayBillOnline',
      Amount: Math.round(pkg.price), // M-Pesa expects whole-unit amounts; convert currency upstream if needed
      PartyA: phoneNumber.trim(),
      PartyB: process.env.MPESA_SHORTCODE,
      PhoneNumber: phoneNumber.trim(),
      CallBackURL: process.env.MPESA_CALLBACK_URL,
      AccountReference: txRes.rows[0].id,
      TransactionDesc: `${pkg.reports} report credits`,
    }, { headers: { Authorization: `Bearer ${accessToken}` } });

    res.json({ data: { pending: true, transactionId: txRes.rows[0].id }, error: null });
  } catch (err) { next(err); }
});

// Safaricom calls this with the payment result.
router.post('/mpesa/callback', async (req, res) => {
  try {
    const body = req.body?.Body?.stkCallback;
    const transactionId = body?.CallbackMetadata?.Item?.find(i => i.Name === 'AccountReference')?.Value
      || body?.MerchantRequestID; // fallback depending on how AccountReference round-trips
    const success = body?.ResultCode === 0;

    if (transactionId) {
      const client = await db.pool.connect();
      try {
        await client.query('BEGIN');
        const txRes = await client.query(`SELECT * FROM transactions WHERE id = $1 AND status = 'pending' FOR UPDATE`, [transactionId]);
        if (txRes.rows[0]) {
          if (success) {
            const pkg = await getPackage(txRes.rows[0].package_id);
            const userRes = await client.query('SELECT id, team_id AS "teamId" FROM users WHERE id = $1', [txRes.rows[0].user_id]);
            await client.query(`UPDATE transactions SET status = 'approved', approved_at = now() WHERE id = $1`, [transactionId]);
            await grantCredits(userRes.rows[0], pkg.reports, client);
          } else {
            await client.query(`UPDATE transactions SET status = 'rejected', rejected_at = now(), reject_reason = $2 WHERE id = $1`, [transactionId, body?.ResultDesc || 'Payment not completed']);
          }
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('[mpesa callback] failed to apply result', err);
      } finally {
        client.release();
      }
    }
    res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  } catch (err) {
    console.error('[mpesa callback] error', err);
    res.json({ ResultCode: 0, ResultDesc: 'Accepted' }); // Safaricom expects 200 regardless to stop retries
  }
});

// ---------------- BANK TRANSFER ----------------
// No automated confirmation exists for bank transfers, so this just records
// the claim as 'pending' for a human admin to verify and approve manually.
router.post('/bank', async (req, res, next) => {
  try {
    const { packageId, reference, note } = req.body;
    const pkg = await getPackage(packageId);
    if (!pkg) return res.status(400).json({ data: null, error: 'Invalid package.' });
    if (!reference || reference.trim().length < 3) return res.status(400).json({ data: null, error: 'Enter the transfer reference number.' });

    const { rows } = await db.query(
      `INSERT INTO transactions (user_id, team_id, method, package_id, amount, currency, reference, note, status)
       VALUES ($1, $2, 'bank', $3, $4, $5, $6, $7, 'pending') RETURNING *`,
      [req.user.id, req.user.teamId, pkg.id, pkg.price, pkg.currency, reference.trim(), note || '']
    );
    res.json({ data: rows[0], error: null });
  } catch (err) { next(err); }
});

module.exports = router;
