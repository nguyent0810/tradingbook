import { describe, expect, it } from "vitest";
import { POSITION_SIZING_DEFAULTS } from "@/lib/position-sizing";
import {
  BINDING_CAP_COPY,
  MAX_POSITIONS_PER_SECTOR,
  bindingCapName,
  evaluateLogCaps,
} from "./risk-caps";

const EQUITY = 1_000_000_000; // 1 tỷ ₫
const asOf = new Date("2026-06-10T03:00:00Z");
// HOSE, entry 100 / stop 95 kVND: worst case ≈ 12,04 kVND/cp, so 1.000 cp ≈ 1,2% vốn.
const newTrade = (quantity: number, symbol = "HPG") => ({
  symbol,
  exchange: "HOSE",
  entryKvnd: 100,
  stopKvnd: 95,
  quantity,
});
const open = (symbol: string, stopKvnd: number | null = 95, quantity = 1000) => ({
  symbol,
  entryKvnd: 100,
  stopKvnd,
  quantity,
  exchange: "HOSE",
});
// Test sector map: not the production heuristic.
const sectorOf = (s: string) => ({ AAA: "x", BBB: "x", CCC: "x", DDD: "y" })[s] ?? null;

describe("hard cap: Tổng rủi ro mở (ADR 0005)", () => {
  it("allows a total under 3% without any warning on risk", () => {
    const v = evaluateLogCaps({ equityVnd: EQUITY, openTrades: [open("AAA")], newTrade: newTrade(1000, "DDD"), asOf, sectorOf });
    expect(v.blocks).toEqual([]);
    expect(v.warnings).toEqual([]);
  });

  it("keeps the 3% warning in front of the cap", () => {
    const v = evaluateLogCaps({ equityVnd: EQUITY, openTrades: [open("AAA")], newTrade: newTrade(2500, "DDD"), asOf, sectorOf });
    expect(v.blocks).toEqual([]);
    expect(v.warnings.join(" ")).toContain("cảnh báo 3%");
  });

  it("rejects a trade that takes open risk above 5% of equity", () => {
    const v = evaluateLogCaps({ equityVnd: EQUITY, openTrades: [open("AAA", 95, 2000)], newTrade: newTrade(3000, "DDD"), asOf, sectorOf });
    expect(v.openRisk.totalPct).toBeGreaterThan(5);
    expect(v.blocks.map((b) => b.cap)).toEqual(["open_risk"]);
  });

  it("an open trade with no stop is unknown risk and blocks", () => {
    const v = evaluateLogCaps({ equityVnd: EQUITY, openTrades: [open("AAA", null)], newTrade: newTrade(100, "DDD"), asOf, sectorOf });
    expect(v.openRisk.tradesWithoutStop).toBe(1);
    expect(v.blocks[0]?.cap).toBe("open_risk");
    expect(v.blocks[0]?.message).toContain("chưa biết");
  });
});

describe("hard cap: positions per sector (ADR 0005)", () => {
  it("rejects the third open position in a sector", () => {
    expect(MAX_POSITIONS_PER_SECTOR).toBe(2);
    const v = evaluateLogCaps({ equityVnd: EQUITY, openTrades: [open("AAA"), open("BBB")], newTrade: newTrade(100, "CCC"), asOf, sectorOf });
    expect(v.blocks.map((b) => b.cap)).toEqual(["sector"]);
  });

  it("allows the second position in a sector", () => {
    const v = evaluateLogCaps({ equityVnd: EQUITY, openTrades: [open("AAA"), open("DDD")], newTrade: newTrade(100, "BBB"), asOf, sectorOf });
    expect(v.blocks).toEqual([]);
  });

  it("an unknown sector warns, naming the unchecked cap, and does not block", () => {
    const v = evaluateLogCaps({ equityVnd: EQUITY, openTrades: [open("AAA"), open("BBB")], newTrade: newTrade(100, "ZZZ"), asOf, sectorOf });
    expect(v.blocks).toEqual([]);
    expect(v.warnings.join(" ")).toMatch(/ZZZ.*CHƯA được kiểm tra/);
  });

  it("uses the production sector map by default (two banks then a third)", () => {
    const v = evaluateLogCaps({ equityVnd: EQUITY, openTrades: [open("ACB"), open("VCB")], newTrade: newTrade(100, "TCB"), asOf });
    expect(v.blocks.map((b) => b.cap)).toEqual(["sector"]);
  });
});

describe("binding cap naming", () => {
  it("names the hard cap that refuses, ahead of the share cap", () => {
    const v = evaluateLogCaps({ equityVnd: EQUITY, openTrades: [open("AAA"), open("BBB")], newTrade: newTrade(100, "CCC"), asOf, sectorOf });
    expect(bindingCapName("liquidity", v)).toBe(BINDING_CAP_COPY.sector);
  });

  it("names the share cap, or the risk budget, when nothing refuses", () => {
    expect(bindingCapName("liquidity", { blocks: [] })).toBe("Trần thanh khoản");
    expect(bindingCapName(null, { blocks: [] })).toBe("Ngân sách rủi ro");
  });
});

describe("liquidity cap default", () => {
  it("is 2% of ADV (ADR 0005), not 10%", () => {
    expect(POSITION_SIZING_DEFAULTS.liquidityCapPct).toBe(0.02);
  });
});
