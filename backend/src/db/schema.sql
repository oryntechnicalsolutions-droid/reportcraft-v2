-- ============================================================
-- REPORTCRAFT DATABASE SCHEMA (PostgreSQL)
-- Run with: psql $DATABASE_URL -f src/db/schema.sql
-- or via: npm run db:migrate
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ---------------- Teams (enterprise) ----------------
CREATE TABLE IF NOT EXISTS teams (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name        TEXT NOT NULL,
  owner_id    UUID, -- set after users table exists; FK added below
  credits     INTEGER NOT NULL DEFAULT 0, -- shared pool for the whole team
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------- Users ----------------
CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  is_admin      BOOLEAN NOT NULL DEFAULT false,
  plan          TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free','enterprise')),
  team_id       UUID REFERENCES teams(id) ON DELETE SET NULL,
  credits       INTEGER NOT NULL DEFAULT 0, -- personal credits; ignored if team_id set (uses team pool)
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE teams
  ADD CONSTRAINT teams_owner_fk FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE SET NULL;

-- ---------------- Team branding (enterprise) ----------------
CREATE TABLE IF NOT EXISTS team_branding (
  team_id       UUID PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
  logo_url      TEXT,
  color_primary   TEXT DEFAULT '#1B1D23',
  color_secondary TEXT DEFAULT '#4A5FE8',
  color_accent    TEXT DEFAULT '#1F9D6B',
  font_family   TEXT DEFAULT 'Inter',
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------- Monthly free-tier usage tracking ----------------
CREATE TABLE IF NOT EXISTS usage_monthly (
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month_key   TEXT NOT NULL, -- e.g. '2026-06'
  free_used   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, month_key)
);

-- ---------------- Reports ----------------
CREATE TABLE IF NOT EXISTS reports (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       TEXT NOT NULL DEFAULT 'Untitled report',
  content     JSONB NOT NULL DEFAULT '{"blocks":[],"sources":[]}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reports_user ON reports(user_id);

-- ---------------- Credit packages (fixed tiers; enterprise custom ones are quoted manually) ----------------
CREATE TABLE IF NOT EXISTS credit_packages (
  id        TEXT PRIMARY KEY,
  label     TEXT NOT NULL,
  reports   INTEGER NOT NULL,
  price     NUMERIC(10,2) NOT NULL,
  currency  TEXT NOT NULL DEFAULT 'USD',
  badge     TEXT,
  is_enterprise BOOLEAN NOT NULL DEFAULT false
);

INSERT INTO credit_packages (id, label, reports, price, currency, badge, is_enterprise) VALUES
  ('pack_5',  'Starter', 5,  9,  'USD', NULL, false),
  ('pack_20', 'Studio',  20, 29, 'USD', 'Most popular', false),
  ('pack_50', 'Team',    50, 59, 'USD', NULL, false)
ON CONFLICT (id) DO NOTHING;

-- ---------------- Transactions ----------------
CREATE TABLE IF NOT EXISTS transactions (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  team_id       UUID REFERENCES teams(id) ON DELETE SET NULL,
  method        TEXT NOT NULL CHECK (method IN ('stripe','mpesa','bank')),
  package_id    TEXT REFERENCES credit_packages(id),
  custom_reports INTEGER, -- used for enterprise custom packages instead of package_id
  amount        NUMERIC(10,2) NOT NULL,
  currency      TEXT NOT NULL DEFAULT 'USD',
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reference     TEXT,       -- bank transfer reference, or provider transaction id
  note          TEXT,
  phone_number  TEXT,       -- mpesa
  reject_reason TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_at   TIMESTAMPTZ,
  rejected_at   TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_transactions_status_method ON transactions(status, method);

-- ---------------- Enterprise inquiries (custom package requests) ----------------
CREATE TABLE IF NOT EXISTS enterprise_inquiries (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id         UUID REFERENCES users(id) ON DELETE SET NULL,
  company_name    TEXT NOT NULL,
  contact_email   TEXT NOT NULL,
  estimated_reports INTEGER,
  message         TEXT,
  status          TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','closed')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
