-- Gain or loss on a fraction of a share paid in cash at a corporate action, in
-- the rare case where it cannot be taken off the cost of the remaining shares.
-- Additive: one column with a default, no existing row changes meaning.
ALTER TABLE "paper_positions" ADD COLUMN "fraction_realized_vnd" BIGINT NOT NULL DEFAULT 0;
