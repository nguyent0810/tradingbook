-- A second capture method for foreign_trade_daily: VNDirect finfo.
-- ADDITIVE ONLY: one new value on an existing enum. No row is rewritten; the
-- existing value, the column default and every existing row are unchanged.

-- AlterEnum
ALTER TYPE "ForeignCaptureMethod" ADD VALUE 'VNDIRECT_FINFO_EOD';
