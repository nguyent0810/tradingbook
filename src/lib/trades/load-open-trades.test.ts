import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const findTrades = vi.fn();
vi.mock("@/lib/prisma", () => ({
  prisma: {
    trade: { findMany: (...a: unknown[]) => findTrades(...a) },
    stockSymbol: { findMany: async () => [{ symbol: "HHV", exchange: "HOSE" }] },
  },
}));

import { loadOpenTrades } from "./load-screen-trade-suggestions";
import { openTradeRiskVnd } from "./trade-suggestion";

const asOf = new Date("2026-06-01T00:00:00Z");

describe("loadOpenTrades unit normalisation", () => {
  it("a VND-stored open trade yields the same risk as its kVND twin", async () => {
    findTrades.mockResolvedValueOnce([
      { symbol: "HHV", entryPrice: 25000, stopLoss: 24000, quantity: 100 },
      { symbol: "HHV", entryPrice: 25, stopLoss: 24, quantity: 100 },
    ]);
    const { value } = await loadOpenTrades("u1");
    const [vnd, kvnd] = value!;
    expect(vnd.entryKvnd).toBe(25);
    expect(vnd.stopKvnd).toBe(24);
    expect(kvnd.entryKvnd).toBe(25);
    const rVnd = openTradeRiskVnd(vnd, asOf)!;
    expect(rVnd).toBe(openTradeRiskVnd(kvnd, asOf));
    expect(rVnd).toBeLessThan(1_000_000);
  });

  it("keeps a missing stop as null", async () => {
    findTrades.mockResolvedValueOnce([
      { symbol: "HHV", entryPrice: 25000, stopLoss: null, quantity: 100 },
    ]);
    const { value } = await loadOpenTrades("u1");
    expect(value![0].stopKvnd).toBeNull();
  });
});
