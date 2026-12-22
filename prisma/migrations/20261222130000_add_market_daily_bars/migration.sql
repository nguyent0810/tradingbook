-- Whole-market daily bars for Paper Lab (VNDirect finfo). Additive: one new
-- table, nothing existing is altered. Keyed by ticker, no foreign key to
-- stock_symbols.
CREATE TABLE "market_daily_bars" (
    "symbol" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "floor" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "open" DOUBLE PRECISION NOT NULL,
    "high" DOUBLE PRECISION NOT NULL,
    "low" DOUBLE PRECISION NOT NULL,
    "close" DOUBLE PRECISION NOT NULL,
    "basic_price" DOUBLE PRECISION NOT NULL,
    "ceiling_price" DOUBLE PRECISION NOT NULL,
    "floor_price" DOUBLE PRECISION NOT NULL,
    "ad_open" DOUBLE PRECISION NOT NULL,
    "ad_high" DOUBLE PRECISION NOT NULL,
    "ad_low" DOUBLE PRECISION NOT NULL,
    "ad_close" DOUBLE PRECISION NOT NULL,
    "adjusted_as_of" DATE NOT NULL,
    "nm_volume" DOUBLE PRECISION NOT NULL,
    "nm_value" DOUBLE PRECISION NOT NULL,
    "pt_volume" DOUBLE PRECISION NOT NULL,
    "pt_value" DOUBLE PRECISION NOT NULL,
    "source" TEXT NOT NULL,
    "captured_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "market_daily_bars_pkey" PRIMARY KEY ("symbol","date")
);

CREATE INDEX "market_daily_bars_date_idx" ON "market_daily_bars"("date");
