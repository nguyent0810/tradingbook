-- The last session a position's quantity and price levels were rescaled for a
-- corporate action (split, bonus shares, dividend). Stops a resumed session
-- from applying the same action twice. Additive: one nullable column.
ALTER TABLE "paper_positions" ADD COLUMN "corporate_action_session" DATE;
