import { describe, expect, it } from "vitest";
import { tradePnlVnd } from "./trade-pnl-vnd";

describe("tradePnlVnd — kVND (app convention) vs legacy VND rows", () => {
  it("kVND row: 20.20 → 19.00 × 1,000 cp, fees 30 kVND ⇒ −1,230,000 ₫", () => {
    expect(tradePnlVnd({ entryPrice: 20.2, realizedPnl: -1230 })).toBe(-1_230_000);
  });

  it("production HHV row entered in VND: entry 12,900, P&L −4,517,415 stays −4,517,415 ₫", () => {
    expect(tradePnlVnd({ entryPrice: 12900, realizedPnl: -4_517_415 })).toBe(-4_517_415);
  });

  it("E2E fixture row in VND: entry 30,000, P&L 75,000 stays 75,000 ₫", () => {
    expect(tradePnlVnd({ entryPrice: 30000, realizedPnl: 75_000 })).toBe(75_000);
  });

  it("boundary: 999.9 is kVND, 1,000 is VND", () => {
    expect(tradePnlVnd({ entryPrice: 999.9, realizedPnl: 1 })).toBe(1000);
    expect(tradePnlVnd({ entryPrice: 1000, realizedPnl: 1 })).toBe(1);
  });

  it("missing P&L or invalid entry ⇒ null", () => {
    expect(tradePnlVnd({ entryPrice: 20, realizedPnl: null })).toBeNull();
    expect(tradePnlVnd({ entryPrice: 0, realizedPnl: 5 })).toBeNull();
    expect(tradePnlVnd({ entryPrice: Number.NaN, realizedPnl: 5 })).toBeNull();
  });
});
