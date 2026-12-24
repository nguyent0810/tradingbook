-- A stop or target exit that its session did not allow is kept on the position
-- and retried on the following sessions. Additive: two nullable columns.
ALTER TABLE "paper_positions" ADD COLUMN "pending_exit_reason" "PaperExitReason",
ADD COLUMN "pending_exit_since" DATE;
