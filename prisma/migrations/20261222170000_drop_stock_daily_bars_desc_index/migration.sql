-- Index only. No row of any table is read, written or rewritten.
-- This file must stay ONE statement: sent alone it runs outside a transaction
-- block, which DROP INDEX CONCURRENTLY requires. See docs/trading/stock-daily-bars-index.md.
DROP INDEX CONCURRENTLY IF EXISTS "stock_daily_bars_symbol_id_date_idx";
