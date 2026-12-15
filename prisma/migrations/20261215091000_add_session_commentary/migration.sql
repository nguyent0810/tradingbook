-- Session commentary (#31). ADDITIVE ONLY: one new enum and two new standalone
-- tables with one index. Nothing existing is dropped, renamed or retyped.
-- CreateEnum
CREATE TYPE "SessionCommentarySource" AS ENUM ('ai', 'algorithm');

-- CreateTable
CREATE TABLE "session_commentaries" (
    "session_date" DATE NOT NULL,
    "text" TEXT NOT NULL,
    "source" "SessionCommentarySource" NOT NULL,
    "generated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "model" TEXT,
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "fallback_reason" TEXT,
    "input_json" JSONB NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "session_commentaries_pkey" PRIMARY KEY ("session_date")
);

-- CreateTable
CREATE TABLE "session_commentary_ai_calls" (
    "id" TEXT NOT NULL,
    "session_date" DATE NOT NULL,
    "called_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "model" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "http_status" INTEGER,
    "request_id" TEXT,
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,

    CONSTRAINT "session_commentary_ai_calls_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "session_commentary_ai_calls_called_at_idx" ON "session_commentary_ai_calls"("called_at");
