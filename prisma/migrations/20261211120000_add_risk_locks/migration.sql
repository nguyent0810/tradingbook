-- Risk locks (#29, ADR 0005). ADDITIVE ONLY: one new enum and two new append-only
-- tables with their indexes and FKs to "users". Nothing is dropped, renamed or retyped.
-- CreateEnum
CREATE TYPE "RiskLockEventKind" AS ENUM ('KILL_SWITCH_ENGAGED', 'KILL_SWITCH_RELEASED', 'HARD_CAP_REACHED');

-- CreateTable
CREATE TABLE "risk_lock_events" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "kind" "RiskLockEventKind" NOT NULL,
    "reason" TEXT,
    "detail" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "risk_lock_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "halt_reviews" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "cause" TEXT NOT NULL,
    "adjustment" TEXT NOT NULL,
    "locked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "halt_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "risk_lock_events_user_id_created_at_idx" ON "risk_lock_events"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "halt_reviews_user_id_created_at_idx" ON "halt_reviews"("user_id", "created_at");

-- AddForeignKey
ALTER TABLE "risk_lock_events" ADD CONSTRAINT "risk_lock_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "halt_reviews" ADD CONSTRAINT "halt_reviews_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

