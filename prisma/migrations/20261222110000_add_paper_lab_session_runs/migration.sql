-- Paper Lab session ledger and a per-position "last marked" session.
-- ADDITIVE ONLY: one new enum, one new standalone table, one new nullable
-- column. No existing row is rewritten, no existing column, index or enum value
-- is changed, and nothing is backfilled.

-- CreateEnum
CREATE TYPE "PaperLabSessionRunStatus" AS ENUM ('STARTED', 'COMPLETED', 'SKIPPED');

-- CreateTable
CREATE TABLE "paper_lab_session_runs" (
    "session_date" DATE NOT NULL,
    "status" "PaperLabSessionRunStatus" NOT NULL,
    "reason" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),
    "summary_json" JSONB,
    "context_schema_version" TEXT,

    CONSTRAINT "paper_lab_session_runs_pkey" PRIMARY KEY ("session_date")
);

-- AlterTable
ALTER TABLE "paper_positions" ADD COLUMN "last_marked_session" DATE;
