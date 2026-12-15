-- Capital ledger (#32, ADR 0006). ADDITIVE ONLY: one new enum and one new append-only
-- table with its index and FKs, plus a one-time INSERT that backfills the ledger.
-- Nothing is dropped, renamed or retyped; "user_trading_settings"."account_equity_vnd"
-- stays (position sizing still reads it) but the risk locks stop reading it.

-- AlterEnum: audit row written when a capital CORRECTION voids a recorded hard cap.
-- Not used in this migration, so ADD VALUE is safe inside the migration transaction.
ALTER TYPE "RiskLockEventKind" ADD VALUE 'HARD_CAP_VOIDED';

-- CreateEnum
CREATE TYPE "CapitalEventKind" AS ENUM ('INITIAL', 'DEPOSIT', 'WITHDRAWAL', 'CORRECTION');

-- CreateTable
CREATE TABLE "capital_events" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "kind" "CapitalEventKind" NOT NULL,
    "amount_vnd" DOUBLE PRECISION NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "corrects_event_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "capital_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "capital_events_user_id_occurred_at_idx" ON "capital_events"("user_id", "occurred_at");

-- AddForeignKey
ALTER TABLE "capital_events" ADD CONSTRAINT "capital_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capital_events" ADD CONSTRAINT "capital_events_corrects_event_id_fkey" FOREIGN KEY ("corrects_event_id") REFERENCES "capital_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: one INITIAL deposit per settings row that has a positive capital, equal to
-- the current "account_equity_vnd" (the value the locks used as net deposits until now).
--
-- Dated at the EARLIER of (a) the user's earliest trade - min over entry_date and
-- created_at, so a back-dated entry still counts - and (b) the settings row's
-- created_at. The replay applies capital at its occurred_at, so the opening deposit
-- must sit at or before every trade: dating it at the settings row alone would leave
-- trades logged before the row existed (Settings shipped 2026-07, trades go back to
-- 2026-04) closing against zero capital, which fails closed and would change lock
-- state on deploy. Taking the earlier of the two reproduces exactly what the old code
-- computed (that value applied as the opening deposit before all history), so the
-- migration changes no lock state. Users with no trades get the row's created_at.
-- Rows with NULL or non-positive capital get no event (the env fallback still applies).
--
-- created_at is the settings row's updated_at (when that capital was last entered), not
-- CURRENT_TIMESTAMP: a correction may only target an event recorded in the last 24 hours,
-- and the backfilled opening deposit must not become correctable just because of deploy.
INSERT INTO "capital_events" ("id", "user_id", "kind", "amount_vnd", "occurred_at", "reason", "created_at")
SELECT
    'capinit_' || s."id",
    s."user_id",
    'INITIAL',
    s."account_equity_vnd",
    LEAST(
        s."created_at",
        COALESCE(
            (SELECT MIN(LEAST(t."entry_date", t."created_at")) FROM "trades" t WHERE t."user_id" = s."user_id"),
            s."created_at"
        )
    ),
    'Vốn nạp ban đầu, chuyển từ vốn tài khoản trong Cài đặt khi bật sổ nạp/rút vốn (#32).',
    s."updated_at"
FROM "user_trading_settings" s
WHERE s."account_equity_vnd" IS NOT NULL AND s."account_equity_vnd" > 0;
