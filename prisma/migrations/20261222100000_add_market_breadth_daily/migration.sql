-- Market breadth record, one row per session. ADDITIVE ONLY: one new standalone
-- table. No existing table, column, index or enum is touched.
-- CreateTable
CREATE TABLE "market_breadth_daily" (
    "session_date" DATE NOT NULL,
    "traded_n" INTEGER NOT NULL,
    "supplied_n" INTEGER NOT NULL,
    "regime" TEXT,
    "index_close" DOUBLE PRECISION NOT NULL,
    "index_ma50" DOUBLE PRECISION,
    "index_ma200" DOUBLE PRECISION,
    "above_ma50_pct" DOUBLE PRECISION,
    "above_ma50_n" INTEGER,
    "above_ma200_pct" DOUBLE PRECISION,
    "above_ma200_n" INTEGER,
    "year_highs" INTEGER,
    "year_lows" INTEGER,
    "year_extremes_n" INTEGER,
    "limit_down_count" INTEGER NOT NULL,
    "limit_down_run2" INTEGER NOT NULL,
    "limit_down_n" INTEGER NOT NULL,
    "limit_down_unknown_band" INTEGER NOT NULL,
    "relative" JSONB NOT NULL,
    "engine_version" TEXT NOT NULL,
    "computed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "market_breadth_daily_pkey" PRIMARY KEY ("session_date")
);
