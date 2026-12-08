-- Dashboard/setups performance. Additive only: one new table, one new index.
--
-- 1. rs_near_miss_snapshots: the full-market RS near-miss scan, precomputed once per
--    session by the daily-scan cron. Pages read it instead of scanning every active
--    symbol's bars on each render, and fall back to the live scan when no row matches.
CREATE TABLE "rs_near_miss_snapshots" (
  "id" TEXT NOT NULL,
  "session_date" DATE NOT NULL,
  "computed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "format_version" INTEGER NOT NULL,
  "early_entry_enabled" BOOLEAN NOT NULL,
  "tradability_passed_count" INTEGER NOT NULL,
  "payload" JSONB NOT NULL,
  CONSTRAINT "rs_near_miss_snapshots_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "rs_near_miss_snapshots_session_date_key" ON "rs_near_miss_snapshots"("session_date");

-- 2. Market-wide MAX(date) over stock_daily_bars runs on every dashboard render; the
--    existing (symbol_id, date) indexes cannot answer it without visiting every symbol.
CREATE INDEX "stock_daily_bars_date_idx" ON "stock_daily_bars"("date");
