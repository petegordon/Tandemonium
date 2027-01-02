-- Gameplay analytics for the Tandem Carnival games (worker/carnival.js). One row per visit.
-- The id is random for each visit. No account, name or IP address is kept.
-- Kept for 24 months (worker/retention.js).
--
-- Additive, and safe in either order with the worker (until it is applied, visits are not kept).
--
-- Apply with:
--   npx wrangler d1 execute tandemonium-leaderboard --remote --file worker/migrations/0026_carnival_visits.sql
-- (No semicolons inside statements or comments below: the test loader splits on them.)

CREATE TABLE IF NOT EXISTS carnival_visits (
  id TEXT PRIMARY KEY,
  game TEXT NOT NULL,
  place TEXT NOT NULL,
  device TEXT NOT NULL,
  country TEXT,
  signed_in INTEGER NOT NULL DEFAULT 0,
  ours INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  last_at TEXT NOT NULL,
  seconds INTEGER NOT NULL DEFAULT 0,
  games INTEGER NOT NULL DEFAULT 0,
  finished INTEGER NOT NULL DEFAULT 0,
  people INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_carnival_visits_started ON carnival_visits (started_at);
