-- What the scanner knew or would have said about a symbol an agent bought in
-- the free universe. Additive: one nullable column.
ALTER TABLE "agent_decisions" ADD COLUMN "scanner_view" JSONB;
