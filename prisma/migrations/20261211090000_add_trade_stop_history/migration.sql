-- Immutable stop history (#22). ADDITIVE ONLY: two nullable columns on "trades",
-- one new append-only table with its index and FK. Nothing is dropped, renamed or
-- retyped; existing rows keep NULL and fall back to the current stop for R.
-- AlterTable
ALTER TABLE "trades" ADD COLUMN     "initial_stop_loss" DOUBLE PRECISION,
ADD COLUMN     "stop_loosened_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "trade_stop_changes" (
    "id" TEXT NOT NULL,
    "trade_id" TEXT NOT NULL,
    "from_price" DOUBLE PRECISION,
    "to_price" DOUBLE PRECISION NOT NULL,
    "changed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT,
    "is_loosening" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "trade_stop_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "trade_stop_changes_trade_id_changed_at_idx" ON "trade_stop_changes"("trade_id", "changed_at");

-- AddForeignKey
ALTER TABLE "trade_stop_changes" ADD CONSTRAINT "trade_stop_changes_trade_id_fkey" FOREIGN KEY ("trade_id") REFERENCES "trades"("id") ON DELETE CASCADE ON UPDATE CASCADE;

